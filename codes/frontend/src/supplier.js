// 事業者の画面（デザイン design/dashboard/supplier/）。?wid=W01（既定）。事業者の切り替えはデザインではデモ帯の中だが、ここでは左の欄に置く。
// 読むもの：GET /suppliers/:wid/deliveries・/suppliers/:wid/redemptions・/rates・/world。操作：換金する（POST /suppliers/:wid/redemptions）。
// 在庫は事業者の手元の記録（台帳には載せない）なので、デザインの仮の初めの在庫から、届けた数を引いて出す。
import { api, getWorld, poll } from "./api.js";
import { dateTime, itemsText } from "./format.js";
import { ITEMS, itemName, shelterName, supplierName } from "./labels.js";
import { ledgerBox } from "./ledger.js";
import { esc, fmt, header, note, round, run, section, shortAddr, sum, table, tx } from "./party.js";

// 初めの在庫（デザインの仮の値。品目は3つ）
const INITIAL_STOCK = { W01: { water: 120, food: 80, diaper: 40 }, W02: { water: 100, food: 100, diaper: 30 } };
const params = new URLSearchParams(location.search);
let wid = params.get("wid") ?? "W01";
const content = document.getElementById("content");
const sw = document.getElementById("vendor-switch");
let world, deliveries, redemptions, rates, last = null, shown = "";

function drawSwitch() {
  sw.innerHTML = world.suppliers.map((w) => `<button type="button" data-wid="${w.id}" aria-pressed="${w.id === wid}">${esc(supplierName(w.id))}</button>`).join("");
}
sw.onclick = (e) => {
  const b = e.target.closest("[data-wid]");
  if (!b) return;
  wid = b.dataset.wid;
  history.replaceState(null, "", `?wid=${wid}`);
  last = null;
  drawSwitch();
  load();
};

const stateText = (d) => (d.state === "ordered" ? "届ける前" : !d.redemptionId ? "換金前" : d.redemptionId.endsWith(":rejected") ? "照合で外れた" : `換金済み ${d.redemptionId}`);

function render(force = false) {
  const me = world.suppliers.find((w) => w.id === wid);
  document.getElementById("place-name").textContent = supplierName(wid);
  const received = deliveries.filter((d) => d.state === "received");
  const delivered = (code) => sum(received.map((d) => d.settlement?.received?.[code] ?? 0));
  const idCard =
    '<div class="card id-card">' +
    `<div class="id-main"><span class="id-label">事業所ID</span><strong class="num" translate="no">${esc(wid)}</strong></div>` +
    '<dl class="kv">' +
    `<div><dt>事業所名</dt><dd>${esc(supplierName(wid))}</dd></div>` +
    `<div><dt>台帳のアドレス</dt><dd class="num" translate="no" title="${esc(me.address)}">${shortAddr(me.address)}</dd></div>` +
    '<div><dt>役割の証明</dt><dd><span class="badge"><span class="ms" aria-hidden="true">verified</span><span translate="no">ROLE:SUPPLIER</span></span>A市が発行</dd></div>' +
    "</dl></div>";
  const codes = world.items;
  const stockTable = table(
    ["品目", "分類のコード", "値段（USD）", "在庫（個）", "納品済み（個）"],
    codes.map((c) => [ITEMS[c]?.name ?? c, `<code translate="no">${c}</code>`, fmt(world.prices[c]), `<b class="num">${INITIAL_STOCK[wid][c] - delivered(c)}</b>`, String(delivered(c))]),
    [2, 3, 4],
    codes.map((c) => received.filter((d) => d.settlement?.received?.[c]).map((d) => tx("Payment", supplierName(wid), shelterName(d.shelterId), `交換の Batch の納品の記録（1 drop）。Memo に ${d.id}・${c} × ${d.settlement.received[c]}`, d.exchange))),
  );

  // 納品と換金：配達ごとの状態
  const rateOf = (sid) => rates.find((r) => r.shelterId === sid);
  const delivTable = deliveries.length
    ? table(
        ["配達ID・納品先", "品目", "状態", "市分（MPT）", "基金分（MPT）"],
        deliveries.map((d) => [`<span class="nw-id">${esc(d.id)}</span><br><small>${esc(shelterName(d.shelterId))}</small>`, esc(itemsText(d.settlement?.received ?? d.items, itemName)), esc(stateText(d)), d.settlement ? fmt(d.settlement.city) : "—", d.settlement ? fmt(d.settlement.fund) : "—"]),
        [3, 4],
        deliveries.map((d) => (d.exchange?.hash ? [tx("Batch", shelterName(d.shelterId), supplierName(wid), "交換の Batch（市分・基金分の支払いと納品の記録。両者が署名）", d.exchange)] : [])),
        "cash-table",
      )
    : note("まだ発注を受けていません。避難所が19:00に発注すると、ここに出ます。");
  // 換金の見込み：いまの倍率で数える（実際の倍率は交換の時点の被害スコアで決まる）
  const pending = received.filter((d) => !d.redemptionId && d.exchange?.hash);
  const mpt = sum(pending.map((d) => d.settlement.city + d.settlement.fund));
  const est = sum(pending.map((d) => (d.settlement.city + d.settlement.fund) * rateOf(d.shelterId).multiplier));
  const redeem =
    `<p class="cash-action"><button type="button" class="pill" data-redeem${pending.length ? "" : " disabled"}>換金する${pending.length ? `：MPT ${fmt(mpt)} → 約 ${fmt(est)} RLUSD` : "（換金できる交換はありません）"}</button></p>` +
    note("受け取った市分・基金分の MPT を市に戻し、納品先の避難所の倍率を掛けた RLUSD を受け取る。倍率は交換の時点の被害で決まる（見込みはいまの倍率で数えた額）。") +
    (last ? `<p class="note action-result" role="status">${esc(last.text)}</p>${ledgerBox(last.title, last.groups)}` : "");
  // 明日の納品予定：避難所が発注して、まだ届けていない配達（届けると避難所が受け取り、交換の Batch が送られる）
  const planned = deliveries.filter((d) => d.state === "ordered");
  const plannedTotal = (code) => sum(planned.map((d) => d.items[code] ?? 0));
  const planTable = planned.length
    ? table(
        ["納品先の避難所", "配達ID", "品目"],
        [
          ...planned.map((d) => [esc(shelterName(d.shelterId)), `<span class="nw-id">${esc(d.id)}</span>`, esc(itemsText(d.items, itemName))]),
          ["<b>合計</b>", "", `<b>${esc(itemsText(Object.fromEntries(codes.map((c) => [c, plannedTotal(c)])), itemName))}</b>`],
        ],
        [],
      ) + note("避難所が19:00に発注した物を、翌朝届けます。届けた数で避難所が受け取り、代金が払われます。")
    : note("納品の予定はありません。避難所が19:00に発注すると、ここに出ます。");
  const history = redemptions.length
    ? table(
        ["換金ID", "時刻", "市分（MPT → RLUSD）", "基金分（MPT → RLUSD）", "受け取った額（RLUSD）"],
        redemptions.map((r) => [r.id, dateTime(r.createdAt), `${fmt(r.plan.city?.mpt)} → ${fmt(r.plan.city?.rlusd)}`, `${fmt(r.plan.fund?.mpt)} → ${fmt(r.plan.fund?.rlusd)}`, fmt(round((r.plan.city?.rlusd ?? 0) + (r.plan.fund?.rlusd ?? 0)))]),
        [4],
        redemptions.map((r) => [tx("Batch", supplierName(wid), "A市", "換金の Batch（MPT の返却と RLUSD の支払い）", r.transaction)]),
      )
    : note("換金の記録なし");

  const html =
    header("物資の一覧") +
    section("事業所", idCard) +
    section("持っている物資", stockTable + note("在庫は事業者の手元の記録で、台帳には載せません（物資のトークンは作らない）。納品済みの数は、避難所と署名した交換の Batch の納品の記録の累計です。値段は事業者が提示した一般的な値段（仮の値）。")) +
    section("納品と換金", delivTable + redeem) +
    section("明日の納品予定", planTable) +
    section("換金の履歴", history);
  if (!force && html === shown) return;
  shown = html;
  content.innerHTML = html;
}

async function load() {
  world ??= await getWorld();
  if (!sw.innerHTML) drawSwitch();
  const w = wid;
  const [d, r, rt] = await Promise.all([api.get(`/suppliers/${w}/deliveries`), api.get(`/suppliers/${w}/redemptions`), api.get("/rates")]);
  if (w !== wid) return;
  [deliveries, redemptions, rates] = [d, r, rt];
  render();
}

content.onclick = (e) => {
  const b = e.target.closest("[data-redeem]");
  if (!b) return;
  run(b, async () => {
    const r = await api.post(`/suppliers/${wid}/redemptions`);
    last = {
      title: `換金の Batch（${supplierName(wid)}と市が署名）`,
      text: `${r.redemptionId}：市分 ${fmt(r.city.mpt)} → ${fmt(r.city.rlusd)} RLUSD、基金分 ${fmt(r.fund.mpt)} → ${fmt(r.fund.rlusd)} RLUSD を受け取りました。`,
      groups: [{ txs: [tx("Batch", supplierName(wid), "A市", "MPT の返却2件と RLUSD の支払い2件（Memo にスコア・倍率・履歴の版）", r.transaction)] }],
    };
    await load();
    render(true);
  });
};

poll(load, 4000);
