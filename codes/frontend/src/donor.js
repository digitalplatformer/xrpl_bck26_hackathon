// 寄付者（子ども基金）の画面（デザイン design/dashboard/donor/）。「寄付の行き先」の1ページで、基金全体がどう使われたか（寄付 → 配分 → 事業者への支払い）を追う。
// 読むもの：GET /world の donations と、GET /municipality/overview の allocations・deliveries・redemptions（基金分）。
// 寄付の Batch は setup が送る（API に寄付の操作はない）ので、寄付の入力の欄は置かない。
// 行き先は台帳から読める範囲で追う：寄付 → 配分（Memo に元の寄付ID）→ 避難所での基金分の支払い → 換金（倍率込みの RLUSD）。
import { api, getWorld, poll } from "./api.js";
import { dateTime, timeSec } from "./format.js";
import { itemName, shelterName, supplierName } from "./labels.js";
import { ACC, esc, facts, fmt, header, note, rateText, round, section, sum, table, tx } from "./party.js";

const TITLE = "寄付の行き先";
const content = document.getElementById("content");
const menu = document.getElementById("menu");
let world, ov, shown = "";

const donationTxs = (d) => [
  tx("Payment", ACC.donor, ACC.fund, `寄付の Batch ${d.id}（寄付者と A市が署名）。${fmt(d.rlusd)} RLUSD`, { hash: d.innerHashes?.rlusd, url: `https://testnet.xrpl.org/transactions/${d.innerHashes?.rlusd}` }),
  tx("Payment", ACC.issuer, ACC.fund, `同じ Batch で基金分MPT ${fmt(d.fundMpt)} を発行`, { hash: d.innerHashes?.fundMpt, url: `https://testnet.xrpl.org/transactions/${d.innerHashes?.fundMpt}` }),
];

// ---------- 基金の行き先（基金全体：寄付 → 配分 → 事業者への支払い） ----------
function trace() {
  const total = sum(world.donations.map((x) => x.rlusd));
  const fundMpt = sum(world.donations.map((x) => x.fundMpt));
  const fundPaid = sum(ov.redemptions.map((r) => r.plan?.fund?.rlusd ?? 0));
  const allocated = sum(ov.allocations.map((a) => a.amount));

  // 1. 寄付：寄付の Batch で RLUSD が基金に入り、基金分MPT が発行された（全件の合計。取引は寄付ごと）
  const step1 = table(
    ["寄付", "寄付（RLUSD）", "基金分MPT"],
    [[`${world.donations.length}件`, fmt(total), fmt(fundMpt)]],
    [1, 2],
    [world.donations.flatMap(donationTxs)],
  );
  // 2. 配分：基金の受け取り用 → 避難所
  const step2 = ov.allocations.length
    ? table(
        ["時刻", "避難所", "配分ID", "基金分MPT"],
        ov.allocations.map((a) => [dateTime(a.createdAt), esc(shelterName(a.shelterId)), a.id, fmt(a.amount)]),
        [3],
        ov.allocations.map((a) => [tx("Payment", ACC.fund, shelterName(a.shelterId), `配分 ${a.id}。Memo に元の寄付 ${a.donations.join("・")}`, a.transaction)]),
      ) + note(`まだ配分されていない基金分MPT：${fmt(round(fundMpt - allocated))}（基金の受け取り用で待機し、枠が減った避難所への補充に使われます）`)
    : note("まだ配分されていません。A市が避難所の在所者数に応じて配分し、枠が減った避難所に補充します。");
  // 3. おむつの購入と事業者への支払い：基金分で払った交換と、その換金
  const uses = ov.deliveries.filter((x) => x.settlement?.fund > 0);
  const redemptionOf = (x) => ov.redemptions.find((r) => r.id === x.redemptionId);
  const rateOf = (x) => redemptionOf(x)?.plan?.fund?.lines?.find((l) => l[0] === x.shelterId)?.[3];
  const step3 = uses.length
    ? table(
        ["交換の時刻", "避難所・事業者", "品目", "基金分MPT", "換金倍率", "事業者への支払い（RLUSD）"],
        uses.map((x) => {
          const rate = rateOf(x);
          return [
            timeSec(x.closedAt), `${esc(shelterName(x.shelterId))}<br><small>${esc(supplierName(x.supplierId))}</small>`,
            x.settlement.fundLines.map(([i]) => `${itemName(i)} × ${x.settlement.received[i]}`).join("・"),
            fmt(x.settlement.fund), rate ? rateText(rate) : "換金前", rate ? fmt(round(x.settlement.fund * rate)) : "—",
          ];
        }),
        [3, 4, 5],
        uses.map((x) => {
          const r = redemptionOf(x);
          return [
            tx("Batch", shelterName(x.shelterId), supplierName(x.supplierId), `交換の Batch（Memo に ${x.id}・避難所ID）`, x.exchange),
            ...(r ? [tx("Batch", supplierName(x.supplierId), ACC.fund, `換金 ${r.id}。基金分 × 倍率（Memo に被害スコアと倍率）`, r.transaction)] : []),
          ];
        }),
        "cash-table",
      ) +
      `<p class="sum-line trace-sum">事業者への支払いの累計<b class="num">${fmt(fundPaid)} RLUSD</b></p>` +
      note("倍率は納品先の避難所の被害の大きさで決まります。")
    : note("まだ使われていません。避難所が発注したおむつが届くと、代金の半分を基金分MPT で払い、事業者が換金します。");
  const steps = [
    ["寄付", "寄付者と A市が署名した寄付の Batch で、RLUSD が基金に入り、同じ額を裏付けにした基金分MPT が発行されました。", step1],
    ["避難所への配分", "A市が基金分MPT を避難所に配りました。配分の取引の Memo に、元になった寄付のIDが残ります。", step2],
    ["おむつの購入と事業者への支払い", "避難所がおむつを買うと、代金の半分が基金分MPT で事業者に払われ、事業者は倍率を掛けた RLUSD に換金します。", step3],
  ];
  return (
    header(TITLE, `${dateTime(ov.now)} 時点`) +
    facts([["寄付の合計", fmt(total), "RLUSD"], ["事業者に支払われた額", fmt(fundPaid), "RLUSD"], ["基金に残っている額", fmt(ov.fundReceiver.rlusd), "RLUSD"]]) +
    '<ol class="trace">' +
    steps.map(([title, lead, b], i) => `<li><span class="trace-no num" aria-hidden="true">${i + 1}</span><div class="trace-body"><h3>${title}</h3><p class="trace-lead">${lead}</p>${b}</div></li>`).join("") +
    "</ol>"
  );
}

function render(force = false) {
  if (!ov) return;
  menu.innerHTML = `<li><button type="button" aria-current="page"><span class="ms" aria-hidden="true">route</span>${TITLE}</button></li>`;
  const html = trace();
  if (!force && html === shown) return;
  shown = html;
  content.innerHTML = html;
}

async function load() {
  world ??= await getWorld();
  ov = await api.get("/municipality/overview");
  render();
}
poll(load, 5000);
