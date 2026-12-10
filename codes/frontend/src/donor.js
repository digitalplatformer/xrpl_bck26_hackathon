// 寄付者（子ども基金）の画面（デザイン design/dashboard/donor/）。寄付する・寄付の行き先 の2つ。
// 読むもの：GET /world の donations と、GET /municipality/overview の allocations・deliveries・redemptions（基金分）。
// 寄付の Batch は setup が送る（API に寄付の操作はない）ので、「寄付する」は条件と済んだ寄付だけを出し、入力の欄は置かない。
// 行き先は台帳から読める範囲で追う：寄付 → 配分（Memo に元の寄付ID）→ その避難所での基金分の支払い → 換金（倍率込みの RLUSD）。
import { api, getWorld, poll } from "./api.js";
import { dateTime, timeSec } from "./format.js";
import { itemName, shelterName, supplierName } from "./labels.js";
import { ACC, esc, facts, fmt, header, note, rateText, round, section, sum, table, tx } from "./party.js";

const views = { give: "寄付する", trace: "寄付の行き先" };
const content = document.getElementById("content");
const menu = document.getElementById("menu");
let world, ov, shown = "";

const donationTxs = (d) => [
  tx("Payment", ACC.donor, ACC.fund, `寄付の Batch ${d.id}（寄付者と A市が署名）。${fmt(d.rlusd)} RLUSD`, { hash: d.innerHashes?.rlusd, url: `https://testnet.xrpl.org/transactions/${d.innerHashes?.rlusd}` }),
  tx("Payment", ACC.issuer, ACC.fund, `同じ Batch で基金分MPT ${fmt(d.fundMpt)} を発行`, { hash: d.innerHashes?.fundMpt, url: `https://testnet.xrpl.org/transactions/${d.innerHashes?.fundMpt}` }),
];

// 配分を寄付ごとに分ける：基金の受け取り用の基金分MPTを古い寄付から順に使ったとみなす（API の allocateFund と同じ約束）
function allocationShares() {
  const queue = world.donations.map((d) => ({ id: d.id, left: d.fundMpt }));
  const out = [];
  for (const a of [...ov.allocations].sort((x, y) => x.createdAt.localeCompare(y.createdAt))) {
    let rest = a.amount;
    for (const q of queue) {
      if (rest <= 0) break;
      const t = round(Math.min(q.left, rest));
      if (t <= 0) continue;
      q.left = round(q.left - t);
      rest = round(rest - t);
      out.push({ ...a, donation: q.id, share: t });
    }
  }
  return out;
}

// ---------- 寄付する ----------
function give() {
  const kv = (items) => '<dl class="kv">' + items.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("") + "</dl>";
  const terms = kv([
    ["寄付先", "A市 子ども基金"],
    ["使い道", `おむつ（<code translate="no">${esc(world.discount.item)}</code>）の代金の ${world.discount.rate}%`],
    ["寄付の受付", `${dateTime(world.deadlines.discountEnd)} まで`],
    ["使われなかった分", "寄付者には戻らず、基金に残ります"],
  ]);
  const body =
    terms +
    '<p class="give-closed"><span class="ms" aria-hidden="true">info</span>このデモの寄付（2件）は、準備（setup）のときに寄付者と A市が署名した寄付の Batch で済ませています。この画面からは寄付を送りません。</p>' +
    table(["寄付ID", "寄付（RLUSD）", "基金分MPT"], world.donations.map((d) => [`<a href="#trace/${d.id}">${d.id}</a>`, fmt(d.rlusd), fmt(d.fundMpt)]), [1, 2], world.donations.map(donationTxs)) +
    note(`基金分MPT は、寄付を最大の倍率 ${Math.max(...Object.values(world.multipliers))} で割った額だけ発行します（換金のときに倍率を掛けても、寄付の額を超えて払わないため）。`);
  return (
    header(views.give, "A市の子ども基金への寄付は、避難所でのおむつの代金の半分の補助に使われます") +
    `<div class="give-grid"><div class="card give-card">${body}</div>` +
    `<div class="give-side">${facts([["これまでの寄付", String(world.donations.length), "件"], ["寄付の合計", fmt(sum(world.donations.map((d) => d.rlusd))), "RLUSD"]])}<a href="#trace">寄付の行き先を見る</a></div></div>`
  );
}

// ---------- 寄付の行き先 ----------
function trace(id) {
  const list = world.donations;
  const d = list.find((x) => x.id === id) || list[0];
  const shares = allocationShares();
  const fundPaid = sum(ov.redemptions.map((r) => r.plan?.fund?.rlusd ?? 0));
  const total = sum(list.map((x) => x.rlusd));
  const allocatedOf = (x) => sum(shares.filter((s) => s.donation === x.id).map((s) => s.share));
  const donationRows = list.map((x) => [x.id === d.id ? `<b>${x.id}</b>` : `<a href="#trace/${x.id}">${x.id}</a>`, dateTime(world.createdAt), fmt(x.rlusd), fmt(x.fundMpt), fmt(allocatedOf(x))]);

  // 1. 寄付
  const step1 = table(["日付", "寄付（RLUSD）", "基金分MPT", "使い道"], [[dateTime(world.createdAt), fmt(d.rlusd), fmt(d.fundMpt), `おむつの代金の ${world.discount.rate}%`]], [1, 2], [donationTxs(d)]);
  // 2. 配分：Memo に元の寄付としてこの寄付のIDが書かれた配分
  const mine = shares.filter((s) => s.donation === d.id);
  const left = round(d.fundMpt - sum(mine.map((m) => m.share)));
  const step2 = mine.length
    ? table(
        ["時刻", "避難所", "配分ID", "基金分MPT"],
        mine.map((m) => [dateTime(m.createdAt), esc(shelterName(m.shelterId)), m.id, fmt(m.share)]),
        [3],
        mine.map((m) => [tx("Payment", ACC.fund, shelterName(m.shelterId), `配分 ${m.id}。Memo に元の寄付 ${m.donations.join("・")}`, m.transaction)]),
      ) + note(`まだ配分されていない基金分MPT：${fmt(left)}（基金の受け取り用で待機し、枠が減った避難所への補充に使われます）`)
    : note("まだ配分されていません。A市が避難所の在所者数に応じて配分し、枠が減った避難所に補充します。");
  // 3. 使い道：この寄付が配分された避難所での、基金分の支払い（累計）
  const shelters = [...new Set(mine.map((m) => m.shelterId))];
  const uses = ov.deliveries.filter((x) => x.settlement?.fund > 0 && shelters.includes(x.shelterId));
  // 換金の倍率：その配達を換金した取引の、基金分の行（避難所ごと）から読む
  const rateOf = (x) => {
    const r = ov.redemptions.find((r) => r.id === x.redemptionId);
    return r?.plan?.fund?.lines?.find((l) => l[0] === x.shelterId)?.[3];
  };
  const usedPaid = sum(uses.map((x) => (rateOf(x) ? x.settlement.fund * rateOf(x) : 0)));
  const step3 = !mine.length
    ? note("配分された後に、避難所でのおむつの購入に使われます。")
    : uses.length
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
            const r = ov.redemptions.find((r) => r.id === x.redemptionId);
            return [
              tx("Batch", shelterName(x.shelterId), supplierName(x.supplierId), `交換の Batch（Memo に ${x.id}・避難所ID）`, x.exchange),
              ...(r ? [tx("Batch", supplierName(x.supplierId), ACC.fund, `換金 ${r.id}。基金分 × 倍率（Memo に被害スコアと倍率）`, r.transaction)] : []),
            ];
          }),
          "cash-table",
        ) +
        `<p class="sum-line trace-sum">これらの避難所での支払いの累計<b class="num">${fmt(usedPaid)} RLUSD</b></p>` +
        note(`避難所の基金分の枠は、複数の寄付から配分された分を合わせて使います。ここには、この寄付が配分された避難所（${shelters.map((s) => esc(shelterName(s))).join("・")}）での使い道の累計を出しています。倍率は納品先の避難所の被害の大きさで決まります。`)
      : note("まだ使われていません。避難所が19:00に発注した物資が届くと、事業者が基金分を換金します。");
  const steps = [
    ["寄付", "寄付者と A市が署名した寄付の Batch で、RLUSD が基金に入り、同じ額を裏付けにした基金分MPT が発行されました。", step1],
    ["避難所への配分", "A市が基金分MPT を避難所に配りました。配分の取引の Memo に、元になった寄付のIDが残ります。", step2],
    ["おむつの購入と事業者への支払い", "避難所がおむつを買うと、代金の半分が基金分MPT で事業者に払われ、事業者は倍率を掛けた RLUSD に換金します。", step3],
  ];
  const traceList =
    '<ol class="trace">' +
    steps.map(([title, lead, body], i) => `<li><span class="trace-no num" aria-hidden="true">${i + 1}</span><div class="trace-body"><h3>${title}</h3><p class="trace-lead">${lead}</p>${body}</div></li>`).join("") +
    "</ol>";
  return (
    header(views.trace, `${dateTime(ov.now)} 時点`) +
    facts([["寄付の合計", fmt(total), "RLUSD"], ["事業者に支払われた額", fmt(fundPaid), "RLUSD"], ["基金に残っている額", fmt(ov.fundReceiver.rlusd), "RLUSD"]]) +
    section("寄付の一覧", table(["寄付ID", "日付", "寄付（RLUSD）", "基金分MPT", "配分された基金分MPT"], donationRows, [2, 3, 4]), "寄付IDを選ぶと、その寄付の行き先を下に出します") +
    section(`${d.id} の行き先`, traceList)
  );
}

function render(force = false) {
  if (!ov) return;
  const [route, id] = location.hash.slice(1).split("/");
  const page = views[route] ? route : "give";
  menu.innerHTML = Object.entries(views)
    .map(([key, label]) => `<li><button type="button" data-page="${key}"${key === page ? ' aria-current="page"' : ""}><span class="ms" aria-hidden="true">${key === "give" ? "volunteer_activism" : "route"}</span>${label}</button></li>`)
    .join("");
  const html = page === "give" ? give() : trace(id);
  if (!force && html === shown) return;
  shown = html;
  content.innerHTML = html;
}

async function load() {
  world ??= await getWorld();
  ov = await api.get("/municipality/overview");
  render();
}
menu.onclick = (e) => { const b = e.target.closest("[data-page]"); if (b) location.hash = b.dataset.page; };
window.addEventListener("hashchange", () => { render(true); content.querySelector("h1")?.focus(); });
poll(load, 5000);
