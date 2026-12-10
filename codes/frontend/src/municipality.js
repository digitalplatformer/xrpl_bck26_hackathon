// 市町村（A市 災害支援担当）の画面。デザイン design/dashboard/municipality/ の構成と見た目を、API のいまの状態で描く。
// 読むもの：GET /municipality/overview・/world・/rates・/scores。数秒ごとに読み直す。
// 操作：基金分の配分（POST /municipality/allocations）、期限切れの給付を戻す（POST /keeper/cancellations）、
//       回収（POST /municipality/clawbacks?force=1）、被害スコアを足す（POST /scores）、事業者の換金（POST /suppliers/:wid/redemptions）。
// デザインの「表示日」と場面（12月3日〜9日）は作らない。いまの状態だけを出す。
import { api, getWorld, poll } from "./api.js";
import { dateTime, timeSec, itemsText } from "./format.js";
import { citizenName, districtName, itemName, shelterName, supplierName } from "./labels.js";
import { ledgerBox } from "./ledger.js";
import { ACC, LEVEL, LEVEL_ORDER, classOf, esc, facts, fmt, header, note, rateText, round, run, scoreAt, section, shortAddr, sum, table, tx } from "./party.js";

const views = { overview: "支援状況トップ", cash: "事業者の換金", expiry: "給付と期限・回収", partners: "避難所・事業者の登録" };
const content = document.querySelector("#content");
const menu = document.querySelector("#menu");
const link = (route, label) => `<a href="#${route}">${label}</a>`;

let world, ov, rates, scores;
// 直前の操作の結果（台帳の記録に出す）。{ key, text, groups }
let last = null;

// ---------- 換金の記録から、財源・避難所・事業者ごとの支払いを数える ----------
// 換金の plan.city / plan.fund の lines：[避難所ID, 地区, スコア, 倍率, MPT]
function redeemLines() {
  return ov.redemptions.flatMap((r) =>
    ["city", "fund"].flatMap((src) =>
      (r.plan?.[src]?.lines ?? []).map(([sid, district, score, rate, amount]) => ({
        redemption: r.id, supplierId: r.supplierId, src, sid, district, score, rate, mpt: Number(amount), paid: round(Number(amount) * rate),
      })),
    ),
  );
}
const paidOf = (src) => sum(ov.redemptions.map((r) => r.plan?.[src]?.rlusd ?? 0));
const mptOf = (src) => sum(ov.redemptions.map((r) => r.plan?.[src]?.mpt ?? 0));

// ---------- 支援状況トップ ----------
function overview() {
  return (
    header(views.overview, "", true) +
    fundsStatus() +
    section("財源から事業者への支払い", paymentFlow() + `<p class="map-credit">${esc(dateTime(ov.now))} 時点の累計。台帳の換金の取引から数えています。</p>`) +
    shelterStatus() +
    allocations() +
    rateBreakdown() +
    rateMap() +
    scoreHistory()
  );
}

// 財源と給付の状況：財源（RLUSD）がいくらあり、どれだけ払ったか。市分MPT（給付）がどこにあるか（給付用・エスクロー・本人）
function fundsStatus() {
  const now = Date.parse(ov.now);
  // 財源（RLUSD）：当初は setup が送った額。残高は台帳の残高。支払済みは当初 − 残高（換金で事業者に払った分）
  const src = [
    ["市の自主財源", world.demo.ownFundsRlusd, ov.ownFundsRlusd],
    ["子ども基金", sum(world.donations.map((d) => d.rlusd)), ov.fundReceiver.rlusd],
  ];
  const budget = sum(src.map((x) => x[1])), balance = sum(src.map((x) => x[2]));
  // 市分MPT（給付）：給付用への補充 ＝ 給付用の残高 ＋ エスクロー中 ＋ 本人に渡した（失効した分は給付用に戻っている）
  const escrows = ov.citizens.flatMap((c) => c.escrows);
  const amt = (f) => round(sum(escrows.filter(f).map((e) => e.amount)));
  const holding = amt((e) => e.state === "pending" && Date.parse(e.cancelAfter) > now);
  const expired = amt((e) => e.state === "pending" && Date.parse(e.cancelAfter) <= now);
  const finished = amt((e) => e.state === "finished");
  const cancelled = amt((e) => e.state === "cancelled");
  const benefit = round(sum(ov.shelters.map((s) => s.benefitBalance)));
  const refill = world.demo.refillUsd ? round(sum(Object.values(world.demo.refillUsd))) : round(benefit + holding + expired + finished);
  const inHand = round(sum(ov.citizens.map((c) => c.cityBalance ?? 0)));
  // 基金分MPT：寄付で発行した分のうち、まだ配分していない分と避難所の枠
  const fundIssued = sum(world.donations.map((d) => d.fundMpt));
  const shelterFund = round(sum(ov.shelters.map((s) => s.fundBalance)));
  return section(
    "財源と給付の状況",
    facts([
      ["財源の残高", fmt(balance), `RLUSD ／ ${fmt(budget)}`],
      ["事業者に支払済み", fmt(round(budget - balance)), "RLUSD"],
      ["本人に渡した給付", fmt(finished), "MPT"],
      ["エスクロー中（まだ引き出されていない）", fmt(holding), "MPT"],
    ]) +
      table(
        ["財源", "当初（RLUSD）", "事業者に支払済み（RLUSD）", "残高（RLUSD）"],
        [...src.map(([name, b, bal]) => [name, fmt(b), fmt(round(b - bal)), fmt(bal)]), ["合計", fmt(budget), fmt(round(budget - balance)), fmt(balance)]],
        [1, 2, 3],
      ) +
      table(
        ["市分MPT（給付）", "額（MPT）", "説明"],
        [
          ["給付用に補充した", fmt(refill), "setup が発行用から避難所ごとの給付用に送った額"],
          ["給付用に残っている", fmt(benefit), "まだ給付エスクローに入れていない額（失効して戻った分を含む）"],
          ["エスクロー中", fmt(holding), "受付で作った給付のうち、まだ引き出されていない額（これからの日・今日の分）"],
          ["失効（戻し待ち）", fmt(expired), "期限を過ぎたが、まだキーパーが戻していない額"],
          ["本人に渡した", fmt(finished), `19:00 の発注で完了した額。うち本人の手元に残っている額 ${fmt(inHand)}`],
          ["失効して給付用に戻った", fmt(cancelled), "伝えなかった日の分（給付用に残っている額に含む）"],
        ],
        [1],
      ) +
      table(
        ["基金分MPT（子ども基金）", "額（MPT）", "説明"],
        [
          ["寄付で発行した", fmt(fundIssued), "寄付の Batch で基金の受け取り用に入った額"],
          ["まだ配分していない", fmt(ov.fundReceiver.fundMpt), "基金の受け取り用に残っている額"],
          ["避難所の枠に残っている", fmt(shelterFund), "配分したうち、まだおむつの割引に使っていない額"],
        ],
        [1],
      ) +
      note("1 MPT ＝ 1 USD。財源の残高は台帳の残高（自主財源用・基金の受け取り用）。事業者への支払いは換金で、MPT × 倍率の RLUSD を払う。"),
  );
}

// 被害に応じた支払い：財源（子ども基金・市の自主財源）→ A市の支払総額 → 事業者。倍率で増えた分は斜線（デザインの paymentFlow と同じ形）
function paymentFlow() {
  const fundPaid = paidOf("fund"), cityPaid = paidOf("city");
  const fundBudget = sum(world.donations.map((d) => d.rlusd));
  const cityBudget = world.demo.ownFundsRlusd;
  const sources = [
    { src: "fund", name: "子ども基金", budget: fundBudget, balance: ov.fundReceiver.rlusd, paid: fundPaid },
    { src: "city", name: "市の自主財源", budget: cityBudget, balance: ov.ownFundsRlusd, paid: cityPaid },
  ];
  // 残額は台帳の残高（基金の受け取り用・自主財源用）。予算 − 支払済み と同じになる（検算）
  const sourceBudget = (o) =>
    `<span class="flow-name">${o.name}</span><strong>${fmt(o.paid)} RLUSD</strong><small>支払済み</small>` +
    `<span class="balance-track" aria-hidden="true"><i style="inline-size:${(o.balance / o.budget) * 100}%"></i></span>` +
    `<small>残額 ${fmt(o.balance)} ／ ${fmt(o.budget)}</small>`;
  const bodyH = 176, GAP = 80, Y0 = 116, H = Y0 + bodyH + 88;
  const X = { src: 23, boxL: 39, boxR: 61, dst: 77 };
  const at = (y, cls, html) => `<div class="${cls}" style="--y:${y}px">${html}</div>`;
  const body = (inner) =>
    `<div class="flow-body" style="--h:${H}px;--paid-height:${bodyH}px;--x-src:${X.src}%;--x-box-l:${X.boxL}%;--x-box-r:${X.boxR}%;--x-dst:${X.dst}%">${inner}</div>`;
  const payerBox = (total) => at(Y0 + bodyH / 2, "flow-payer-box", `<header class="flow-city-total"><h3>A市の支払総額</h3><strong>${fmt(total)} <small>RLUSD</small></strong></header>`);
  const figure = '<figure class="payment-flow card">';
  if (!fundPaid && !cityPaid) return figure + body(payerBox(0) + sources.map((o, i) => at(Y0 + bodyH / 2 + (i - 0.5) * 168, `flow-source ${o.src}`, sourceBudget(o))).join("")) + "</figure>";

  const lines = redeemLines();
  const total = round(fundPaid + cityPaid);
  // 納品先の避難所ごと（交換の Memo の避難所ID）。物資代＝換金した MPT、増えた分＝支払額 − 物資代
  const nodes = world.shelters
    .map((s) => {
      const r = lines.filter((l) => l.sid === s.id);
      const paid = sum(r.map((l) => l.paid)), goods = sum(r.map((l) => l.mpt));
      return { id: s.id, name: shelterName(s.id), r, paid, goods, extra: round(paid - goods) };
    })
    .filter((n) => n.paid);
  const sellers = world.suppliers
    .map((w) => {
      const rs = ov.redemptions.filter((r) => r.supplierId === w.id);
      const paid = sum(rs.map((r) => (r.plan.city?.rlusd ?? 0) + (r.plan.fund?.rlusd ?? 0)));
      const goods = sum(rs.map((r) => (r.plan.city?.mpt ?? 0) + (r.plan.fund?.mpt ?? 0)));
      return { id: w.id, name: supplierName(w.id), paid, goods, extra: round(paid - goods) };
    })
    .filter((o) => o.paid);
  const scale = bodyH / total;
  const band = (x1, y1, x2, y2, h, cls) => {
    if (h <= 0) return "";
    const m = (x1 + x2) / 2;
    return `<path class="${cls}" d="M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}V${y2 + h}C${m} ${y2 + h} ${m} ${y1 + h} ${x1} ${y1 + h}Z"/>`;
  };
  const bar = (x, y, h, cls) => (h > 0 ? `<rect class="${cls}" x="${x - 0.6}" y="${y}" width="1.2" height="${h}"/>` : "");
  const stack = (list) => {
    let y = Y0 + bodyH / 2 - (total * scale + GAP * (list.length - 1)) / 2;
    return list.map((o) => { const t = y; y += o.paid * scale + GAP; return t; });
  };
  const paths = [], bars = [];
  const srcTop = stack(sources);
  let inY = Y0;
  sources.forEach((o, i) => { const h = o.paid * scale; bars.push(bar(X.src, srcTop[i], h, o.src)); paths.push(band(X.src, srcTop[i], X.boxL, inY, h, o.src)); inY += h; });
  const dstTop = stack(sellers);
  let outY = Y0;
  sellers.forEach((o, j) => {
    let y = dstTop[j];
    [["goods", "pay"], ["extra", "pay-extra"]].forEach(([k, cls]) => { const h = Math.max(0, o[k]) * scale; paths.push(band(X.boxR, outY, X.dst, y, h, cls)); outY += h; y += h; });
    bars.push(bar(X.dst, dstTop[j], o.paid * scale, "payer"));
  });
  const svg =
    `<svg class="flow-ribbons" viewBox="0 0 100 ${H}" preserveAspectRatio="none" aria-hidden="true">` +
    '<defs><pattern id="flow-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="hatch-ground" width="6" height="6"/><rect class="hatch-line" width="2.5" height="6"/></pattern></defs>' +
    paths.join("") + bars.join("") + "</svg>";
  const srcLabels = sources.map((o, i) => at(srcTop[i] + (o.paid * scale) / 2, `flow-source ${o.src}`, sourceBudget(o)));
  const maxPaid = Math.max(...nodes.map((n) => n.paid));
  // 避難所の行：名前と支払額／物資代と増えた分の横棒／被害区分ごとの換金の回数（デザインは日数。デモの1日は2分なので回数で数える）
  const items = nodes.map((n) => {
    const groups = new Map();
    for (const l of n.r) {
      const c = classOf(l.score);
      if (!groups.has(c)) groups.set(c, { rate: l.rate, times: new Set() });
      groups.get(c).times.add(l.redemption);
    }
    const levels = LEVEL_ORDER.filter((c) => groups.has(c))
      .map((c) => `<span class="flow-level"><i class="d-${LEVEL[c].cls}"></i><span>被害${LEVEL[c].name}</span><b>${rateText(groups.get(c).rate)}</b><span>${groups.get(c).times.size}回</span></span>`)
      .join("");
    return (
      `<li><span>${esc(n.name)}</span>` +
      `<strong class="flow-location-total">${fmt(n.paid)} <small>RLUSD</small></strong>` +
      `<span class="flow-measure" style="--goods-share:${(n.goods / maxPaid) * 100}%;--extra-share:${(n.extra / maxPaid) * 100}%">` +
      '<span class="flow-bar" aria-hidden="true"><i></i><i class="extra"></i></span>' +
      `<small class="flow-part-values"><span><span class="visually-hidden">物資代</span>${fmt(n.goods)}</span>` +
      `<span${n.extra ? "" : ' class="visually-hidden"'}><span class="visually-hidden">倍率で増えた分</span>+${fmt(n.extra)}</span></small></span>` +
      `<span class="flow-levels">${levels}</span></li>`
    );
  });
  const detail = `<div class="flow-city-detail"><header class="flow-detail-heading"><h4>納品先別の内訳</h4><small class="flow-parts"><span>物資代</span><span>倍率で増えた分</span></small></header><ul class="flow-shelters">${items.join("")}</ul></div>`;
  const dstLabels = sellers.map((o, j) =>
    at(dstTop[j] + (o.paid * scale) / 2, "flow-vendor", link("cash", esc(o.name)) + `<strong>${fmt(o.paid)} RLUSD</strong>` + (o.extra ? `<small>うち増えた分 ${fmt(o.extra)}</small>` : "")),
  );
  return figure + body(svg + payerBox(total) + srcLabels.join("") + dstLabels.join("")) + detail + "</figure>";
}

// 避難所別の給付状況：在所者・給付エスクロー（本）・給付用の残高・基金分の枠
function shelterStatus() {
  const rows = ov.shelters.map((s) => {
    const r = rates.find((x) => x.shelterId === s.shelterId);
    const e = (k) => s.escrows?.[k]?.count ?? 0;
    return [
      `<span class="nw">${esc(shelterName(s.shelterId))}</span>`,
      String(s.residents),
      `<span class="nw">被害${LEVEL[r.damageClass].name} ${rateText(r.multiplier)}</span>`,
      `${e("pending")}／${e("finished")}／${e("cancelled")}`,
      fmt(s.benefitBalance), fmt(s.fundBalance),
    ];
  });
  return section(
    "避難所別の給付状況",
    table(["避難所", "在所者（人）", "被害区分・倍率", "給付エスクロー（未完了／完了／失効・本）", "給付用の残高（MPT）", "基金分の枠（MPT）"], rows, [1, 3, 4, 5], null, "cash-table") +
      note("給付エスクローは1人1日1本（市分MPT 1.00）。19:00 の発注に含まれた日は完了、含まれなかった日は期限の後にキーパーが給付用に戻す（失効）。"),
  );
}

// 子ども基金の配分：基金の受け取り用 → 避難所（在所者1人あたり 2 まで、減った分を補充）
function allocations() {
  const rows = ov.allocations.map((a) => [a.id, esc(shelterName(a.shelterId)), fmt(a.amount), a.donations.join("・"), dateTime(a.createdAt)]);
  const lg = ov.allocations.map((a) => [tx("Payment", ACC.fund, shelterName(a.shelterId), `Memo に元の寄付 ${a.donations.join("・")}`, a.transaction)]);
  return section(
    "子ども基金の配分",
    facts([["基金の受け取り用に残っている基金分MPT", fmt(ov.fundReceiver.fundMpt), "MPT"], ["配分した基金分MPT（累計）", fmt(sum(ov.allocations.map((a) => a.amount))), "MPT"]]) +
      (rows.length ? table(["配分ID", "避難所", "基金分MPT", "元の寄付", "時刻"], rows, [2], lg) : note("まだ配分していません。")) +
      `<p class="cash-action"><button type="button" class="pill" data-action="allocate">基金分を配分する</button></p>` +
      note(`在所者1人あたり ${fmt(world.settings.fundPerPerson)} まで、枠が減った避難所に減った分を基金の受け取り用から送る（初回の配分と補充を兼ねる）。`) +
      result("allocate"),
  );
}

// 倍率別の支払額：換金で払った額を、適用した倍率ごと × 財源ごとに分ける
function rateBreakdown() {
  const lines = redeemLines();
  if (!lines.length) return "";
  const byRate = (rate, src) => sum(lines.filter((l) => l.rate === rate && l.src === src).map((l) => l.paid));
  const body = LEVEL_ORDER.map((c) => {
    const rate = world.multipliers[c], city = byRate(rate, "city"), fund = byRate(rate, "fund");
    return [`被害${LEVEL[c].name}の避難所の分（${rateText(rate)}）`, fmt(city), fmt(fund), fmt(round(city + fund))];
  });
  const city = sum(lines.filter((l) => l.src === "city").map((l) => l.paid)), fund = sum(lines.filter((l) => l.src === "fund").map((l) => l.paid));
  return section(
    "倍率別の支払額（累計）",
    table(["適用した倍率", "市の自主財源（RLUSD）", "子ども基金（RLUSD）", "合計（RLUSD）"], [...body, ["合計", fmt(city), fmt(fund), fmt(round(city + fund))]], [1, 2, 3], null, "shelter-balances"),
  );
}

// ---------- 地区の被害の地図（デザインの rateMap と同じ地図。色は API の /rates） ----------
// 地区の形はデモ用の架空のもの（デザインの AREAS）。被害スコアがあるのは避難所のある3地区だけなので、ほかの5地区は色を付けない
const AREAS = [
  { name: "北西地区", area: [[35.65348, 139.53602], [35.6548, 139.54684], [35.65568, 139.55659], [35.64469, 139.55442], [35.64689, 139.54468], [35.64645, 139.53602]] },
  { name: "北部地区", area: [[35.65568, 139.55659], [35.65612, 139.56633], [35.65542, 139.57716], [35.64117, 139.57824], [35.64381, 139.56633], [35.64469, 139.55442]] },
  { name: "中央地区", area: [[35.65542, 139.57716], [35.65524, 139.5869], [35.65454, 139.59664], [35.63677, 139.59448], [35.63809, 139.58582], [35.64117, 139.57824]] },
  { name: "東部地区", area: [[35.65454, 139.59664], [35.65392, 139.60638], [35.6526, 139.61613], [35.63149, 139.61613], [35.63545, 139.60638], [35.63677, 139.59448]] },
  { name: "西部地区", area: [[35.64645, 139.53602], [35.64689, 139.54468], [35.64469, 139.55442], [35.6387, 139.55226], [35.64073, 139.5436], [35.64205, 139.53602]] },
  { name: "川西地区", area: [[35.64469, 139.55442], [35.64381, 139.56633], [35.64117, 139.57824], [35.62753, 139.57066], [35.62973, 139.5685], [35.63413, 139.56416], [35.6387, 139.55226]] },
  { name: "南部地区", area: [[35.64117, 139.57824], [35.63809, 139.58582], [35.63677, 139.59448], [35.62075, 139.59231], [35.62313, 139.58149], [35.62753, 139.57066]] },
  { name: "川東地区", area: [[35.63677, 139.59448], [35.63545, 139.60638], [35.63149, 139.61613], [35.61477, 139.61613], [35.61873, 139.60314], [35.62075, 139.59231]] },
];
const centerOf = (a) => [0, 1].map((k) => a.reduce((t, p) => t + p[k], 0) / a.length);
const MAP_Z = 15, MAP_W = 2200, MAP_H = 1232, MAP_CENTER = [35.6354, 139.5765];
const TILE = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/";
const worldPx = ([lat, lng]) => { const n = 256 * 2 ** MAP_Z, r = (lat * Math.PI) / 180; return [((lng + 180) / 360) * n, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n]; };
const MAP_O = (([x, y]) => [x - MAP_W / 2, y - MAP_H / 2])(worldPx(MAP_CENTER));
const toMap = (ll) => { const [x, y] = worldPx(ll); return [x - MAP_O[0], y - MAP_O[1]]; };
// タイルは1枚の canvas に並べてから、全体をぼかして描く（地図の中の地名を読めなくする。デザインと同じ）
const MAP_BLUR = 2, mapImgs = new Map(), mapBuf = document.createElement("canvas");
mapBuf.width = MAP_W; mapBuf.height = MAP_H;
function drawMap() {
  if (!content.querySelector("canvas.map-tiles")) return;
  const b = mapBuf.getContext("2d");
  const paint = () => { const out = content.querySelector("canvas.map-tiles"); if (!out) return; const c = out.getContext("2d"); c.clearRect(0, 0, MAP_W, MAP_H); c.filter = `blur(${MAP_BLUR}px)`; c.drawImage(mapBuf, 0, 0); };
  for (let ty = Math.floor(MAP_O[1] / 256); ty * 256 < MAP_O[1] + MAP_H; ty++)
    for (let tx = Math.floor(MAP_O[0] / 256); tx * 256 < MAP_O[0] + MAP_W; tx++) {
      const key = `${ty}/${tx}`, pos = [tx * 256 - MAP_O[0], ty * 256 - MAP_O[1]];
      let img = mapImgs.get(key);
      if (!img) { img = new Image(); img.src = `${TILE}${MAP_Z}/${key}`; mapImgs.set(key, img); img.onload = () => { b.drawImage(img, ...pos); paint(); }; }
      else if (img.complete && img.naturalWidth) b.drawImage(img, ...pos);
    }
  paint();
}
function rateMap() {
  const pct = (v, w) => `${((v / w) * 100).toFixed(3)}%`;
  const pos = (ll) => { const [x, y] = toMap(ll); return `--x:${pct(x, MAP_W)};--y:${pct(y, MAP_H)}`; };
  // 避難所のある地区：API の地区ID（Z01…）を地図の地区名（labels.js）に当てる
  const info = AREAS.map((a) => {
    const r = rates.find((x) => districtName(x.district) === a.name);
    const c = centerOf(a.area);
    return { ...a, rate: r, label: r ? [c[0] + 0.0022, c[1]] : c, pin: r ? [c[0] - 0.0024, c[1] - 0.0065] : null };
  });
  // 東部・川東地区の文字は、隣の避難所の名前と重ならないよう東に寄せる（デザインと同じ）
  [[3, [0, 0.007]], [7, [-0.0015, 0.004]]].forEach(([i, [dy, dx]]) => { if (!info[i].rate) { const [lat, lng] = centerOf(info[i].area); info[i].label = [lat + dy, lng + dx]; } });
  const svg =
    `<svg viewBox="0 0 ${MAP_W} ${MAP_H}" aria-hidden="true">` +
    info.map((a) => `<polygon class="district ${a.rate ? `d-${LEVEL[a.rate.damageClass].cls}` : "d-unknown"}" points="${a.area.map((ll) => toMap(ll).map((v) => v.toFixed(1)).join(",")).join(" ")}"/>`).join("") +
    "</svg>";
  const labels = info
    .map((a) => `<span class="area-label" style="${pos(a.label)}"><span>${a.name}</span>${a.rate ? `<b>被害${LEVEL[a.rate.damageClass].name}<span class="num">${rateText(a.rate.multiplier)}</span></b>` : ""}</span>`)
    .join("");
  const pins = info.filter((a) => a.rate).map((a) => `<span class="map-pin" style="${pos(a.pin)}">${esc(shelterName(a.rate.shelterId))}</span>`).join("");
  return section(
    `地区の被害と換金倍率 <time class="map-as-of">${esc(timeSec(ov.now))} 時点</time>`,
    `<figure class="rate-map"><div class="map-canvas"><canvas class="map-tiles" width="${MAP_W}" height="${MAP_H}" aria-hidden="true"></canvas>${svg}${labels}${pins}</div>` +
      '<figcaption class="map-credit" translate="no">Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors</figcaption></figure>' +
      note("色を付けた地区は、被害オラクルがスコアを書いている避難所のある地区。ほかの地区はデモではスコアがない。"),
  );
}

// 被害スコアの履歴（GET /scores）と、スコアを足す操作（POST /scores）
function scoreHistory() {
  const rows = [], lg = [];
  for (const [district, list] of Object.entries(scores.districts)) {
    const sh = world.shelters.find((s) => s.district === district);
    for (const r of list) {
      const c = classOf(r.score);
      rows.push([esc(districtName(district)), esc(sh ? shelterName(sh.id) : "—"), `${dateTime(r.from)}:${new Date(r.from).getSeconds().toString().padStart(2, "0")} から`, Number(r.score).toFixed(1), `被害${LEVEL[c].name}`, rateText(world.multipliers[c])]);
    }
  }
  const options = world.shelters.map((s) => `<option value="${s.district}">${esc(districtName(s.district))}（${esc(shelterName(s.id))}）</option>`).join("");
  const form =
    '<form class="grant-form" data-score>' +
    `<label class="field">地区<select name="district">${options}</select></label>` +
    '<label class="field">被害スコア（0〜100）<input type="number" name="score" min="0" max="100" step="0.1" value="74" required></label>' +
    '<button class="pill">被害スコアを足す</button></form>';
  return section(
    "被害スコアの履歴（避難所のある地区）",
    table(["地区", "避難所", "いつから", "被害スコア（0〜100）", "被害区分", "換金倍率"], rows, [3, 5], null, "score-columns cash-table") +
      note(`被害スコアは台帳に書かず、市が履歴を公開する（履歴の版 <code translate="no">${esc(scores.version.slice(0, 8))}…</code>）。換金で払う取引の Memo に、使ったスコア・倍率・履歴の版を残す。足した行は過去の行を変えず、その時刻より後の交換の換金に効く。`) +
      form + result("score"),
  );
}

// ---------- 事業者の換金 ----------
// 交換の時点の倍率：交換の取引の時刻（closedAt）の、納品先の避難所がある地区のスコアで決まる（API の planRedeem と同じ）
function rateAtExchange(d) {
  const district = world.shelters.find((s) => s.id === d.shelterId).district;
  const score = scoreAt(scores.districts, district, d.closedAt) ?? 0;
  return { score, rate: world.multipliers[classOf(score)] };
}
const deliveryItems = (d) => itemsText(d.settlement?.received ?? d.items, itemName).replaceAll(" ", " × ");
function cashView() {
  const pending = ov.deliveries.filter((d) => d.state === "received" && !d.redemptionId && d.exchange?.hash);
  const balances = facts([["自主財源用の残高", fmt(ov.ownFundsRlusd), "RLUSD"], ["基金の受け取り用の残高", fmt(ov.fundReceiver.rlusd), "RLUSD"]]);
  const cols = ["配達ID・品目", "納品先の避難所", "市分（MPT）", "基金分（MPT）", "換金倍率", "支払額（RLUSD）"];
  const requests = world.suppliers
    .map((w) => {
      const rows = pending.filter((d) => d.supplierId === w.id);
      if (!rows.length) return "";
      const calc = rows.map((d) => { const { score, rate } = rateAtExchange(d); return { d, score, rate, paid: round((d.settlement.city + d.settlement.fund) * rate) }; });
      const city = sum(rows.map((d) => d.settlement.city)), fund = sum(rows.map((d) => d.settlement.fund)), paid = sum(calc.map((c) => c.paid));
      const body = calc.map(({ d, score, rate, paid }) => [
        `<span class="nw-id">${esc(d.id)}</span><br><small>${esc(deliveryItems(d))}</small>`, esc(shelterName(d.shelterId)), fmt(d.settlement.city), fmt(d.settlement.fund),
        `${rateText(rate)}<br><small>被害スコア ${Number(score).toFixed(1)}</small>`, fmt(paid),
      ]);
      const lg = rows.map((d) => [tx("Batch", shelterName(d.shelterId), supplierName(w.id), "交換の Batch（Memo に避難所ID）", d.exchange)]);
      // 照合（API の planRedeem と同じ）：品目が品目の一覧にある・基金分はおむつの行だけ
      const bad = rows.filter((d) => Object.keys(d.settlement.received).some((i) => d.settlement.received[i] && !world.items.includes(i)) || d.settlement.fundLines.some(([i]) => i !== world.discount.item));
      return section(
        `${esc(supplierName(w.id))}からの換金の申請（${rows.length}件）`,
        table(cols, [...body, ["合計", "", fmt(city), fmt(fund), "", fmt(paid)]], [2, 3, 4, 5], [...lg, []], "cash-table") +
          `<p class="cash-checks">照合：品目が品目の一覧にある・基金分はおむつの行だけ・納品先は交換の Memo の避難所ID　<b>${bad.length ? `${bad.length}件が通らない` : "すべて済み"}</b></p>` +
          `<p class="cash-action"><button type="button" class="pill" data-action="redeem" data-wid="${w.id}">換金する：MPT ${fmt(round(city + fund))} → ${fmt(paid)} RLUSD</button></p>`,
      );
    })
    .join("");
  const waiting = ov.deliveries.filter((d) => d.state === "ordered").length;
  const history = ov.redemptions.length
    ? table(
        ["換金ID", "事業者", "時刻", "市分（MPT）", "基金分（MPT）", "支払額（RLUSD）"],
        ov.redemptions.map((r) => [r.id, link("cash", esc(supplierName(r.supplierId))), dateTime(r.createdAt), fmt(r.plan.city?.mpt), fmt(r.plan.fund?.mpt), fmt(round((r.plan.city?.rlusd ?? 0) + (r.plan.fund?.rlusd ?? 0)))]),
        [3, 4, 5],
        ov.redemptions.map((r) => [tx("Batch", supplierName(r.supplierId), "A市", "換金の Batch（MPT の返却と RLUSD の支払い）", r.transaction)]),
      )
    : note("換金の記録なし");
  return (
    header(views.cash, "事業者が受け取ったMPTを市に戻し、納品先の避難所の倍率を掛けたRLUSDを受け取る") +
    balances +
    (requests || section("換金の申請", note("いま換金を待っている交換はありません。"))) +
    (last?.key?.startsWith("redeem-") ? result(last.key) : "") +
    (waiting ? note(`まだ届いていない配達が ${waiting} 件あります（避難所が受け取ると、交換の Batch が台帳に入り、換金できるようになる）。`) : "") +
    note("支払額 ＝ MPT × 納品先の避難所の倍率（交換の時点の被害スコア）。市分は自主財源用から、基金分は基金の受け取り用から払う。品目の一覧にない品目と、おむつ以外に使われた基金分は換金しない。") +
    section("換金の履歴", history)
  );
}

// ---------- 給付と期限・回収 ----------
function expiry() {
  const now = Date.parse(ov.now);
  const all = ov.citizens.flatMap((c) => c.escrows.map((e) => ({ ...e, c })));
  const cancelled = all.filter((e) => e.state === "cancelled");
  const expired = all.filter((e) => e.state === "pending" && Date.parse(e.cancelAfter) < now);
  const summary = facts(
    [
      ["給付額", fmt(sum(all.map((e) => e.amount))), "MPT", `<small class="fact-note">給付エスクロー ${all.length}本</small>`],
      ["返却額", fmt(sum(cancelled.map((e) => e.amount))), "MPT", `<small class="fact-note">期限を過ぎて給付用に戻った ${cancelled.length}本</small>`],
    ],
    "expiry-top",
  );
  // 期限切れの給付を戻す（キーパー）
  const keeper = section(
    "期限切れの給付を戻す",
    (expired.length
      ? table(["避難者", "避難所", "対象", "給付額（MPT）", "期限"], expired.map((e) => [esc(citizenName(e.c.citizenId)) + "さん", esc(shelterName(e.c.shelterId)), `${e.day}日目`, fmt(e.amount), timeSec(e.cancelAfter)]), [3])
      : note("いま期限を過ぎて残っている給付エスクローはありません。")) +
      `<p class="cash-action"><button type="button" class="pill" data-action="cancel"${expired.length ? "" : " disabled"}>期限切れの給付を戻す（${expired.length}本）</button></p>` +
      note("19:00 の発注に含まれなかった日の給付は、期限（その日の終わり＋猶予）を過ぎると誰が送っても給付用に戻る。送るのは権限のないキーパー。") +
      result("cancel"),
  );
  // 給付が失効した人
  const people = ov.citizens.map((c) => ({ c, lost: c.escrows.filter((e) => e.state === "cancelled") })).filter((x) => x.lost.length);
  const lostTable = people.length
    ? section(
        "給付が失効した人",
        table(
          ["避難者", "避難所", "失効した給付（本）", "給付用に戻った額（MPT）"],
          people.map(({ c, lost }) => [esc(citizenName(c.citizenId)) + "さん", esc(shelterName(c.shelterId)), String(lost.length), fmt(sum(lost.map((e) => e.amount)))]),
          [2, 3],
          // 取り消しの取引（API の escrows の cancelTransaction。8件ずつの Batch なので同じハッシュはまとめる）
          people.map(({ c, lost }) => [...new Map(lost.map((e) => [e.cancelTransaction?.hash, e.cancelTransaction])).values()].map((t) => tx("EscrowCancel", "期限切れの給付エスクロー", `${shelterName(c.shelterId)}の給付用`, `${ACC.keeper}が送る（権限のない別アカウント）`, t ?? null))),
        ),
      )
    : "";
  // 避難所ごとの給付用：補充した額は world の値（setup が送った額）。なければ 残高 ＋ エスクローに入れた額 − 失効で戻った額
  const acc = ov.shelters.map((s) => {
    const mine = all.filter((e) => e.c.shelterId === s.shelterId);
    const escrowed = sum(mine.map((e) => e.amount)), returned = sum(mine.filter((e) => e.state === "cancelled").map((e) => e.amount));
    return { name: shelterName(s.shelterId), refilled: world.demo.refillUsd?.[s.shelterId] ?? round(s.benefitBalance + escrowed - returned), escrowed, returned, balance: s.benefitBalance };
  });
  const accRows = [...acc.map((a) => [esc(a.name), fmt(a.refilled), fmt(a.escrowed), fmt(a.returned), fmt(a.balance)]), ["合計", ...["refilled", "escrowed", "returned", "balance"].map((k) => fmt(sum(acc.map((a) => a[k]))))]];
  const accounts = section("避難所ごとの給付用（市分MPT）", table(["給付用", "補充した額", "給付エスクローに入れた額", "失効で戻った額", "残高"], accRows, [1, 2, 3, 4], null, "shelter-balances") + note("給付用の残高が、その避難所の受付端末が出せる給付の上限になる。"));
  // 期限
  const D = world.deadlines;
  const deadlines = section(
    "期限",
    table(
      ["期限", "日時", "過ぎた後に起きること"],
      [
        ["割引の受付の終わり", dateTime(D.discountEnd), "おむつの代金の50％を基金分から払う割引が終わる"],
        ["基金分の換金の締め切り", dateTime(D.fundRedeemDeadline), "基金分は換金できなくなる。避難所に残った基金分の枠を回収し、未配分の基金分MPTを発行用に返す"],
        ["市分の給付の終わり（T2）", dateTime(D.t2City), "市分の給付エスクローの最後の期限"],
        ["市分の換金の締め切り", dateTime(D.cityRedeemDeadline), "市分は換金できなくなる。避難所に残った市分を回収する。避難者の手元の残高は回収しない"],
      ],
    ),
  );
  // 回収（Clawback）。デモでは締め切りの前でも送る（?force=1）
  const shelterRows = ov.shelters.map((s) => [esc(shelterName(s.shelterId)), fmt(s.fundBalance), fmt(s.cityBalance)]);
  const target = round(sum(ov.shelters.map((s) => s.fundBalance + s.cityBalance)) + ov.fundReceiver.fundMpt);
  const clawback = section(
    "回収",
    table(["回収の対象", "基金分MPT", "市分MPT"], [...shelterRows, ["基金の受け取り用（未配分。発行用に返す）", fmt(ov.fundReceiver.fundMpt), "—"]], [1, 2], null, "shelter-balances") +
      `<p class="cash-action"><button type="button" class="pill" data-action="clawback"${target > 0 ? "" : " disabled"}>回収する（合計 ${fmt(target)} MPT）</button></p>` +
      note("避難所に残った基金分・市分を発行用が Clawback で回収し、基金の受け取り用の未配分の基金分MPTを発行用に返す。市民と事業者の残高は回収しない。デモでは締め切りの前でも回収する（確かめてから送る）。") +
      result("clawback"),
  );
  return header(views.expiry) + summary + keeper + lostTable + accounts + deadlines + clawback;
}

// ---------- 避難所・事業者の登録 ----------
// 登録と委任は setup が済ませている（API には登録・委任の変更がない）。いまの状態を出すだけ
function partnersView() {
  const HOLDS = "市分・基金分";
  return (
    header(views.partners) +
    section(
      `避難所（${world.shelters.length}か所）`,
      table(["避難所名", "地区", "保有を許可したMPT", "受付端末への委任", "台帳のアドレス"], world.shelters.map((s) => [`<span class="nw">${esc(shelterName(s.id))}</span>`, `<span class="nw">${esc(districtName(s.district))}</span>`, HOLDS, "設定済み", `<span class="num" translate="no">${shortAddr(s.accounts.shelter)}</span>`])),
    ) +
    section(
      `事業者（${world.suppliers.length}者）`,
      table(["事業者名", "ID", "保有を許可したMPT", "台帳のアドレス"], world.suppliers.map((w) => [esc(supplierName(w.id)), w.id, HOLDS, `<span class="num" translate="no">${shortAddr(w.address)}</span>`])),
    ) +
    note("デモでは、避難所・事業者の登録と受付端末への委任は setup で済ませている。この画面からは変更しない。")
  );
}

// ---------- 操作の結果（台帳の記録） ----------
function result(key) {
  if (last?.key !== key) return "";
  return `<p class="note action-result" role="status">${esc(last.text)}</p>` + (last.groups?.length ? ledgerBox(last.title, last.groups) : "");
}

const actions = {
  async allocate() {
    const r = await api.post("/municipality/allocations");
    const sent = r.allocations.filter((a) => a.amount > 0);
    last = {
      key: "allocate", title: "基金分の配分", text: sent.length ? `${sent.length}か所に配分しました（計 ${fmt(sum(sent.map((a) => a.amount)))} MPT）。` : "配分する額はありませんでした（枠が減っていない）。",
      groups: [{ txs: sent.map((a) => tx("Payment", ACC.fund, shelterName(a.shelterId), `基金分MPT ${fmt(a.amount)}。Memo に元の寄付 ${a.donations.join("・")}`, a.transaction)) }],
    };
  },
  async cancel() {
    const r = await api.post("/keeper/cancellations");
    last = {
      key: "cancel", title: "期限切れの給付エスクローの取り消し", text: `${r.cancelled.length}本の給付を給付用に戻しました（計 ${fmt(sum(r.cancelled.map((c) => c.amount)))} MPT）。`,
      groups: [{ txs: r.cancelled.map((c, i) => tx("EscrowCancel", `${citizenName(c.citizenId)}さんの給付エスクロー`, "給付用", `${ACC.keeper}が送る`, r.transactions[Math.floor(i / 8)])) }],
    };
  },
  async clawback() {
    const target = round(sum(ov.shelters.map((s) => s.fundBalance + s.cityBalance)) + ov.fundReceiver.fundMpt);
    if (!confirm(`避難所に残った基金分・市分と、未配分の基金分MPT（合計 ${fmt(target)} MPT）を回収します。よろしいですか。`)) return;
    const r = await api.post("/municipality/clawbacks?force=1");
    const txs = r.clawbacks.map((c, i) => tx("Clawback", `${shelterName(c.shelterId)}`, ACC.issuer, `${c.kind === "fund" ? "基金分" : "市分"}MPT ${fmt(c.amount)}`, r.transactions[i]));
    if (r.fundReturned) txs.push(tx("Payment", ACC.fund, ACC.issuer, `未配分の基金分MPT ${fmt(r.fundReturned.amount)} を返す`, r.fundReturned.transaction));
    last = { key: "clawback", title: "回収", text: `回収しました（Clawback ${r.clawbacks.length}件${r.fundReturned ? "・未配分の返却 1件" : ""}）。`, groups: [{ txs }] };
  },
  async redeem(button) {
    const wid = button.dataset.wid;
    const r = await api.post(`/suppliers/${wid}/redemptions`);
    last = {
      key: `redeem-${wid}`, title: `換金の Batch（${supplierName(wid)}と市が署名）`,
      text: `${r.redemptionId}：市分 ${fmt(r.city.mpt)} → ${fmt(r.city.rlusd)} RLUSD、基金分 ${fmt(r.fund.mpt)} → ${fmt(r.fund.rlusd)} RLUSD を払いました。`,
      groups: [{ txs: [tx("Batch", supplierName(wid), "A市", "MPT の返却2件と RLUSD の支払い2件（Memo にスコア・倍率・履歴の版）", r.transaction)] }],
    };
  },
};

// ---------- 描画 ----------
const pages = { overview, cash: cashView, expiry, partners: partnersView };
menu.innerHTML = Object.entries(views).map(([key, label]) => `<li><button type="button" data-page="${key}">${label}</button></li>`).join("");
// 流れの図の斜線：SVG は横が％の座標で引き伸ばされるので、模様を幅の逆数で縮める（デザインの fitFlow）
function fitFlow(body) {
  const svg = body.querySelector(".flow-ribbons"), w = svg && svg.clientWidth;
  if (!w) return;
  svg.querySelectorAll("pattern").forEach((p) => p.setAttribute("patternTransform", `scale(${100 / w} 1) rotate(45)`));
}
const flowObserver = new ResizeObserver((entries) => entries.forEach((e) => fitFlow(e.target)));
let shown = "";
function render(force = false) {
  if (!ov) return;
  const page = Object.hasOwn(views, location.hash.slice(1)) ? location.hash.slice(1) : "overview";
  // 入力中のフォームを消さないよう、中身が変わったときだけ描き直す
  const html = pages[page]();
  if (!force && html === shown) return;
  const active = document.activeElement;
  if (!force && active?.closest?.("form") && content.contains(active)) return;
  shown = html;
  content.innerHTML = html;
  flowObserver.disconnect();
  content.querySelectorAll(".flow-body").forEach((b) => { flowObserver.observe(b); fitFlow(b); });
  const toggle = document.querySelector("#menu-toggle");
  toggle.textContent = `メニュー・${views[page]}`;
  document.querySelectorAll("[data-page]").forEach((b) => b.setAttribute("aria-current", b.dataset.page === page ? "page" : "false"));
  document.querySelector("#now").textContent = `${dateTime(ov.now)} 現在`;
  drawMap();
}

async function load() {
  world ??= await getWorld();
  [ov, rates, scores] = await Promise.all([api.get("/municipality/overview"), api.get("/rates"), api.get("/scores")]);
  render();
}

document.querySelector("#menu-toggle").onclick = (e) => e.currentTarget.setAttribute("aria-expanded", String(e.currentTarget.getAttribute("aria-expanded") !== "true"));
menu.onclick = (e) => { const b = e.target.closest("[data-page]"); if (b) location.hash = b.dataset.page; };
window.addEventListener("hashchange", () => { render(true); content.querySelector("h1, h2")?.focus?.(); });
content.onclick = (e) => {
  const b = e.target.closest("button[data-action]");
  if (!b) return;
  run(b, async () => { await actions[b.dataset.action](b); await load(); render(true); });
};
content.onsubmit = (e) => {
  e.preventDefault();
  const form = e.target;
  if (!form.hasAttribute("data-score")) return;
  const data = new FormData(form);
  const body = { district: data.get("district"), score: Number(data.get("score")) };
  run(form.querySelector("button"), async () => {
    const r = await api.post("/scores", body);
    last = { key: "score", title: "", text: `${districtName(body.district)}の被害スコア ${body.score.toFixed(1)} を足しました（履歴の版 ${r.version.slice(0, 8)}…）。台帳には書かない。`, groups: [] };
    form.blur?.();
    document.activeElement?.blur?.();
    await load();
    render(true);
  });
};

poll(load, 4000);
