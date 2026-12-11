// 避難所の画面。デザイン design/dashboard/shelter/（index.html・app.js）の見た目と言葉で、API（/shelters/:sid/overview 中心）につなぐ。
// 避難所は URL の ?sid=S01（既定 S01）で選ぶ。状態は API から読み、数秒ごとに読み直す（poll）。
// デザインとの違い：場面の切り替え（日付の行）・在所の延長・過ごす場所（在宅避難）・身分証なし・購入する数の調整は API にないので作らない。
import { api, getWorld, poll, refreshPeople } from "./api.js";
import { CITIZENS, ITEMS, citizenName, shelterName, supplierName } from "./labels.js";
import { esc, money, remain, timeSec, time } from "./format.js";
import { ledgerBox, txCell } from "./ledger.js";

const SID = new URLSearchParams(location.search).get("sid") || "S01";
const STAFF_ID = "ST-01"; // この端末を使う代表者（行政職員）の ID。代理入力に付ける
const MAX = 9; // 1品目あたりの上限（API と同じ）
const ITEM_ORDER = ["water", "food", "diaper"];
const PLACE = shelterName(SID);
const ACC = { idBridge: "IDブリッジ", issuer: "市の発行用", grant: `${PLACE}の給付用`, shelter: PLACE, terminal: `${PLACE}の受付端末` };

const $ = (id) => document.getElementById(id);
let world = null;
let ov = null; // GET /shelters/:sid/overview
const S = {
  view: "today",
  selected: null, // 開いている在所者（citizenId）
  editing: false, // 代理入力の途中
  draft: {}, // 代理入力の数（人ごと）
  diff: {}, // 受け取る前に直した届いた数（配達ごと）
  reg: null, // 受付の手順 1〜3
  regCid: null, // 受付する市民
  regVerify: null, // 本人確認の応答
  regScanned: false, // 本人のスマホの QR を読んだ
  regResult: null, // 受付の応答
  busy: false,
};

// ---------- API に残る記録から引くもの（配布の印・発注の EscrowFinish） ----------
/** 配布の印：`${発注ID}:${市民ID}` → true */
const givenMap = () => Object.fromEntries((ov.distributions ?? []).map((x) => [`${x.orderId}:${x.citizenId}`, true]));
/** 発注で完了した給付エスクロー：発注の時刻を含む日の分 */
function finishOf(cid, order) {
  const at = Date.parse(order.createdAt);
  const e = resident(cid)?.escrows?.find((x) => x.finishTransaction && Date.parse(x.finishAfter) <= at && at < Date.parse(x.cancelAfter));
  return e?.finishTransaction;
}

// ---------- 小さな道具 ----------
const num = (v) => `<span class="num">${esc(v)}</span>`;
const san = (cid) => `${citizenName(cid)} さん`;
const count = (o) => Object.values(o ?? {}).reduce((a, b) => a + (b || 0), 0);
const round = (v) => Math.round(v * 100) / 100;
const usd = (v) => `<span class="num">${money(v)}</span> USD`;
const itemName = (k) => ITEMS[k]?.name ?? k;
/** 品目ごとに改行させない（デザインの text()） */
function text(o) {
  const ks = ITEM_ORDER.filter((k) => o?.[k]);
  return ks.map((k, i) => `<span class="ja-tail">${itemName(k)} ×${num(o[k])}${i < ks.length - 1 ? "、" : ""}</span>`).join("");
}
function toast(msg, ms = 2800) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.h);
  toast.h = setTimeout(() => (t.hidden = true), ms);
}
const off = (el) => el.getAttribute("aria-disabled") === "true";
const refocus = (sel) => document.querySelector(sel)?.focus();
const WDAY = "日月火水木金土";
const dateLabel = (d = new Date()) => `${d.getMonth() + 1}月${d.getDate()}日`;
/** 生年月日の8桁（19900510）を 1990年5月10日 にする。実在しない日付は null */
function birthOf(v) {
  const d = String(v ?? "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[^0-9]/g, "");
  if (d.length !== 8) return null;
  const y = +d.slice(0, 4), m = +d.slice(4, 6), dd = +d.slice(6, 8), dt = new Date(y, m - 1, dd);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== dd || y < 1900 || dt > new Date()) return null;
  return `${y}年${m}月${dd}日`;
}
const birth8 = (v) => String(v ?? "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[^0-9]/g, "");
const howOf = (cid) => CITIZENS[cid]?.how ?? "phone";
const howLabel = (cid) =>
  howOf(cid) === "phone"
    ? '<span class="tag"><span class="ms" aria-hidden="true">smartphone</span>本人のスマホ</span>'
    : '<span class="tag"><span class="ms" aria-hidden="true">badge</span>受付用のカード</span>';
const recordBy = (r) => (r.staffId ? `職員が聞き取って入力（代表者ID ${r.staffId}）` : "本人がスマホで伝えた");

// ---------- API の値から作る ----------
const residents = () => ov?.residents ?? [];
const resident = (cid) => residents().find((r) => r.citizenId === cid);
const pendingReqs = () => (ov?.requests ?? []).filter((r) => r.state === "requested");
const reqOf = (cid) => pendingReqs().find((r) => r.citizenId === cid);
const lastOrder = () => ov?.orders?.at(-1) ?? null;
const daySec = () => world?.settings?.daySeconds ?? 120;
const graceSec = () => world?.settings?.graceSeconds ?? 30;
/** 購入した後：まだ伝えた人がおらず、最後の購入から1日（デモの2分）たっていない */
function isClosed() {
  const o = lastOrder();
  return !!o && !pendingReqs().length && Date.now() - Date.parse(o.createdAt) < daySec() * 1000;
}
/** 締め切り：在所者の今日の給付の終わり（CancelAfter − 猶予）のうち、いちばん早いもの */
function deadline() {
  const ends = residents()
    .filter((r) => r.todayEscrow)
    .map((r) => Date.parse(r.todayEscrow.cancelAfter) - graceSec() * 1000)
    .filter((t) => t > Date.now());
  return ends.length ? new Date(Math.min(...ends)).toISOString() : null;
}
/** 期限の表示（14:32:05（あと1分20秒）） */
const untilText = (iso) => {
  if (!iso) return "—";
  const r = remain(iso);
  return r ? `${num(timeSec(iso))}<small class="muted">（${r}）</small>` : `<b>${num(timeSec(iso))}（期限切れ）</b>`;
};

/**
 * 19:00 の発注の規則（API の rules.ts planOrder と同じ）：受付順に、割引（おむつ・枠の分まで）を当て、
 * 本人が使える市分で払える人だけを含める。払えない人の申告はまるごと含めない
 */
function planOrder(reqs) {
  let fundLeft = ov?.fundBalance ?? 0;
  const disc = ov?.discount ?? null;
  const prices = world?.prices ?? {};
  const included = [], excluded = [], qty = {};
  for (const r of reqs) {
    let cost = 0, fund = 0;
    for (const item of ITEM_ORDER) {
      for (let i = 0; i < (r.items[item] ?? 0); i++) {
        const price = prices[item];
        const f = disc && disc.item === item ? round(Math.max(0, Math.min(price * disc.rate, fundLeft - fund))) : 0;
        cost = round(cost + price);
        fund = round(fund + f);
      }
    }
    const own = round(cost - fund);
    if (cost === 0) continue;
    if (own > r.available + 1e-9) {
      excluded.push({ ...r, own });
      continue;
    }
    fundLeft = round(fundLeft - fund);
    included.push({ ...r, own, fund });
    for (const [k, n] of Object.entries(r.items)) qty[k] = (qty[k] ?? 0) + n;
  }
  return { included, excluded, qty };
}
const currentPlan = () => planOrder(pendingReqs().map((r) => ({ citizenId: r.citizenId, items: r.items, available: resident(r.citizenId)?.available ?? 0 })));

/** 最後の購入の配達と、人ごとの配る物（受け取った配達から。届かなかった分は受付順の後ろから外れる：API の settleDelivery と同じ） */
function handout() {
  const o = lastOrder();
  if (!o) return null;
  const dels = (ov.deliveries ?? []).filter((d) => d.orderId === o.id);
  const res = {};
  for (const p of o.plan.included ?? []) res[p.citizenId] = { got: {}, lost: {}, wait: new Set(), short: {} };
  for (const pd of o.plan.deliveries ?? []) {
    const d = dels.find((x) => x.supplierId === pd.supplierId);
    if (!d) continue;
    for (const line of pd.lines) {
      const n = d.state === "received" ? (d.settlement?.received?.[line.item] ?? line.units.length) : 0;
      line.units.forEach((u, i) => {
        const r = res[u.citizenId];
        if (!r) return;
        if (d.state !== "received") r.wait.add(supplierName(d.supplierId));
        else if (i < n) r.got[line.item] = (r.got[line.item] ?? 0) + 1;
        else r.lost[line.item] = (r.lost[line.item] ?? 0) + 1;
      });
    }
  }
  // 払えなかった人：申告した物を「買えなかった分」として出す
  for (const cid of o.plan.excluded ?? []) {
    const rq = (ov.requests ?? []).filter((r) => r.citizenId === cid && r.state === "excluded").at(-1);
    res[cid] = { got: {}, lost: {}, wait: new Set(), short: rq?.items ?? {}, excluded: true };
  }
  for (const r of Object.values(res)) r.ready = !r.excluded && r.wait.size === 0;
  return { order: o, deliveries: dels, people: res };
}

// ---------- 描画 ----------
function render() {
  if (!ov) return;
  ["today", "people", "orders", "deliveries"].forEach((v) => ($(`v-${v}`).hidden = S.view !== v));
  document.querySelectorAll(".nav [data-view]").forEach((b) => (b.dataset.view === S.view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  $("menu-toggle").textContent = "メニュー・" + { today: "ホーム", people: "在所者", orders: "希望用品", deliveries: "受け取り・配布" }[S.view];
  const now = new Date();
  $("side-date").hidden = S.view === "today";
  $("side-date").innerHTML = ` ・ ${num(dateLabel(now))}（${WDAY[now.getDay()]}）`;
  $("nav-people").textContent = residents().filter((r) => r.active).length;
  syncUrl();
  renderToday();
  renderPeople();
  renderOrders();
  renderDeliveries();
}

function renderToday() {
  const now = new Date();
  $("today-title").innerHTML = `${num(dateLabel(now))}<small class="wday">（${WDAY[now.getDay()]}）</small>`;
  const active = residents().filter((r) => r.active);
  const closed = isClosed();
  const told = active.filter((r) => reqOf(r.citizenId));
  const notYet = active.filter((r) => !reqOf(r.citizenId));
  const dl = deadline();
  $("h-told").innerHTML = `<span class="num">${told.length}</span><span class="of">/ ${active.length}人</span>`;
  $("h-told-meter").firstChild.style.width = `${active.length ? (told.length / active.length) * 100 : 0}%`;
  $("h-told-sub").textContent = closed ? "購入しました" : notYet.length ? `まだの人 ${notYet.length}人` : active.length ? "全員が伝えました" : "在所者がいません";
  const o = lastOrder();
  $("h-deadline-label").textContent = closed ? "購入した時刻" : "締め切りまで";
  $("h-deadline").innerHTML = closed ? `<span class="num">${time(o.createdAt)}</span>` : dl ? `<span class="num">${esc(remain(dl) ?? "0秒")}</span>` : "—";
  $("h-deadline-sub").textContent = closed ? "まとめて購入しました" : dl ? `${timeSec(dl)} に購入します` : "今日の支援金が始まると出ます";
  const ho = handout();
  const dels = ho?.deliveries ?? [];
  const recvN = dels.filter((d) => d.state === "received").length;
  const waitV = dels.filter((d) => d.state !== "received").map((d) => supplierName(d.supplierId));
  $("h-deliv").innerHTML = dels.length ? `<span class="num">${recvN}</span><span class="of">/ ${dels.length}社</span>` : "—";
  $("h-deliv-sub").textContent = !dels.length ? "購入すると届きます" : waitV.length ? `まだ：${waitV.join("・")}（${time(ho.order.createdAt)} の購入分）` : `すべて受け取りました（${time(ho.order.createdAt)} の購入分）`;

  // 次にやること（状態から作る）
  const todos = [];
  if (dels.length) {
    const batch = `${time(ho.order.createdAt)} の購入分`;
    todos.push({ done: !waitV.length, title: waitV.length ? `${batch}を確かめて受け取る` : `${batch}を受け取りました`, go: ["deliveries"], btn: "受け取りへ" });
    const given = givenMap();
    const ready = Object.entries(ho.people).filter(([cid, r]) => r.ready && !given[`${ho.order.id}:${cid}`]);
    if (recvN) todos.push({ done: !ready.length, title: ready.length ? `物がそろった人に配る（${ready.length}人）` : "配れる人には配りました", go: ["deliveries"], btn: "配布へ" });
  }
  if (!closed) {
    const cards = active.filter((r) => howOf(r.citizenId) === "card" && !reqOf(r.citizenId) && r.todayEscrow);
    todos.push({
      done: !cards.length,
      title: cards.length ? "スマホのない人に、希望用品を聞いて入力する" : "スマホのない人の分は入力済みです",
      sub: cards.length ? `${cards.map((r) => san(r.citizenId)).join("、")}（${cards.length}人）` : "",
      go: cards.length ? ["people", cards[0].citizenId, "edit"] : null,
      btn: "希望用品を入力",
    });
  }
  todos.push({
    done: closed,
    title: closed ? `${time(o.createdAt)} に、まとめて購入しました` : "購入する数を確かめて、締め切りに購入する",
    sub: !closed && dl ? `締め切り ${timeSec(dl)}（${remain(dl)}）` : "",
    go: ["orders"],
    btn: "希望用品を見る",
  });
  $("todo").innerHTML = todos
    .map(
      (t, i) =>
        `<li class="${t.done ? "is-done" : ""}">${t.done ? '<span class="ms done-icon" aria-label="済み">check_circle</span>' : ""}` +
        `<span class="what"><b>${esc(t.title)}</b>${t.sub ? `<span>${esc(t.sub)}</span>` : ""}</span>` +
        (t.go && !t.done ? `<button type="button" class="pill outline small" data-todo="${i}">${t.btn}</button>` : "") +
        "</li>",
    )
    .join("");
  renderToday.todos = todos;
}

const MARK = { task: "error", wait: "schedule", done: "check_circle", missed: "remove_circle" };
function rosterGroup(title, rows, showAction, kind, note) {
  if (!rows.length) return "";
  return (
    `<section class="section roster-group is-${kind}"><div class="section-head"><h2><span class="ms group-mark" aria-hidden="true">${MARK[kind]}</span>${title} <small>${rows.length}人</small></h2>${note ? `<p>${note}</p>` : ""}</div>` +
    `<div class="table-wrap"><table class="roster" aria-label="${title}"><colgroup><col class="c-name"><col class="c-until"><col>${showAction ? '<col class="c-act">' : ""}<col class="c-lg"></colgroup>` +
    `<thead><tr><th scope="col">名前</th><th scope="col">在所の期限</th><th scope="col">今日の希望用品</th>${showAction ? '<th scope="col" class="act">職員がすること</th>' : ""}<th scope="col" class="lg">台帳の記録</th></tr></thead><tbody>${rows.join("")}</tbody></table></div></section>`
  );
}

function renderPeople() {
  const closed = isClosed();
  const all = residents();
  const pl = currentPlan();
  const task = [], wait = [], done = [], expired = [];
  for (const r of all) {
    const cid = r.citizenId;
    const rq = reqOf(cid);
    const card = howOf(cid) === "card";
    const intake = !closed && r.active && card && !rq && r.todayEscrow;
    let record = card ? (count(S.draft[cid]) ? "職員が聞き取りの途中" : "職員がまだ聞き取っていない") : "本人がまだ伝えていない";
    if (rq) record = `${text(rq.items)}<small class="muted record-by">${recordBy(rq)}</small>`;
    else if (r.active && !r.todayEscrow) record = '<span class="muted">今日の支援金が始まるのを待っています</span>';
    // 台帳の列：今日の給付エスクロー（購入に含めると避難所が EscrowFinish を送る）
    const lg = rq && pl.included.some((p) => p.citizenId === cid) ? [{ t: "EscrowFinish", from: ACC.grant, to: citizenName(cid), by: "購入のときに避難所が送る" }] : [];
    const row =
      `<tr data-person="${cid}"><td><button type="button" class="person-name" aria-controls="person">${esc(san(cid))}</button></td>` +
      `<td>${untilText(r.locationExpiresAt)}</td><td>${record}</td>` +
      (intake ? `<td class="act"><div class="roster-actions"><button type="button" class="pill outline intake-button" data-intake="${cid}">希望用品を入力</button></div></td>` : "") +
      `<td class="lg">${txCell(lg)}</td></tr>`;
    if (!r.active) expired.push(row);
    else if (intake) task.push(row);
    else if (rq) done.push(row);
    else wait.push(row);
  }
  $("people-list").innerHTML =
    rosterGroup("聞き取りが必要", task, true, "task") +
    rosterGroup(closed ? "締め切りまでに希望用品を伝えなかった人" : "希望用品をまだ伝えていない人", wait, false, closed ? "missed" : "wait", closed ? "この人たちの分は購入していません" : "") +
    rosterGroup("希望用品を伝えた人", done, false, "done") +
    rosterGroup("在所の期限が切れた人", expired, false, "missed", "支援金は届きません") +
    (all.length ? "" : '<p class="card muted">まだ受け付けた人がいません。左の「受付する」から受け付けます。</p>');
  $("people-count").innerHTML = `<span class="num">${all.filter((r) => r.active).length}</span>人`;

  const p = resident(S.selected);
  $("people-list").hidden = !!p;
  $("person").hidden = !p;
  $("back-people").hidden = !p;
  $("people-head").hidden = !!p;
  if (p) $("person").innerHTML = personHtml(p);
}

function personHtml(p) {
  const cid = p.citizenId;
  const closed = isClosed();
  const rq = reqOf(cid);
  const card = howOf(cid) === "card";
  let html =
    `<header class="person-head"><h1 id="person-title" tabindex="-1">${esc(san(cid))}</h1>` +
    `<dl class="person-facts"><div><dt>生年月日</dt><dd>${esc(birthOf(CITIZENS[cid]?.birth) ?? "—")}</dd></div><div><dt>受け取り方</dt><dd>${howLabel(cid)}</dd></div>` +
    `<div><dt>在所の期限</dt><dd>${untilText(p.locationExpiresAt)}</dd></div></dl></header>`;
  if (!p.active) {
    html += '<section class="section"><div class="section-head"><h2>在所の期限が切れています</h2></div><div class="card person-card"><p>期限が切れたため、支援金が届きません（在所の延長はこのデモでは扱いません）。</p></div></section>';
  }
  // 今日の希望用品（スマホのない人は、職員がここで代わりに入力する）
  const canEnter = card && !closed && p.active && p.todayEscrow;
  const entering = canEnter && S.editing;
  html +=
    `<section class="section" aria-labelledby="want-title"><div class="section-head"><h2 id="want-title">${entering ? "希望用品を入力" : "今日の希望用品"}</h2>` +
    (canEnter && !entering ? `<button type="button" class="pill outline small intake-button" data-intake="${cid}">希望用品を入力</button>` : "") +
    '</div><div class="card person-card">';
  if (entering) html += intakeForm(p);
  else if (rq) html += `<p class="want">${text(rq.items)}</p><p class="muted record-by">${recordBy(rq)}</p>`;
  else if (p.active && !p.todayEscrow) html += '<p class="muted">今日の支援金が始まるのを待っています（受付の直後は10秒ほどかかります）。</p>';
  else html += `<p class="muted">${card ? "職員がまだ聞き取っていません。" : "本人がまだスマホで伝えていません。"}</p>`;
  html += "</div></section>";

  // 支援金（給付エスクロー）の日ごとの状態
  const now = Date.now();
  const rows = (p.escrows ?? []).map((e) => {
    const start = Date.parse(e.finishAfter), end = Date.parse(e.cancelAfter) - graceSec() * 1000;
    const st =
      e.state === "finished" ? "届いた（購入に含めた）"
      : e.state === "cancelled" ? "失効して給付用に戻った"
      : now < start ? "これから"
      : now < Date.parse(e.cancelAfter) ? "<b>今日</b>（購入に含めると届く）"
      : "失効（取り消し待ち）";
    const txs = [{ t: "EscrowCreate", from: ACC.grant, to: citizenName(cid), by: "受付端末が委任で送った（受付②）", tx: e.transaction }];
    const fin = e.finishTransaction;
    if (fin) txs.push({ t: "EscrowFinish", from: ACC.grant, to: citizenName(cid), by: "購入のときに避難所が送った", tx: fin });
    return `<tr><td>${num(e.day)}日目</td><td>${num(timeSec(e.finishAfter))}〜${num(timeSec(new Date(end).toISOString()))}</td><td class="n">${usd(e.amount)}</td><td>${st}</td><td class="lg">${txCell(txs)}</td></tr>`;
  });
  html +=
    '<section class="section" aria-labelledby="escrow-title"><div class="section-head"><h2 id="escrow-title">支援金（日ごと）</h2>' +
    `<p>今使える支援金 ${usd(p.available)}（手元 ${usd(p.cityBalance ?? 0)}）</p></div>` +
    `<div class="table-wrap"><table class="escrows"><thead><tr><th scope="col">日</th><th scope="col">期間</th><th scope="col" class="n">額</th><th scope="col">状態</th><th scope="col" class="lg">台帳の記録</th></tr></thead><tbody>${rows.join("") || '<tr><td colspan="4" class="muted">まだありません</td></tr>'}</tbody></table></div></section>`;

  // 申告の記録（伝えた希望用品の履歴）
  const STATE = { requested: "購入を待っている", ordered: "購入に含めた", excluded: "支援金で払えず含めなかった" };
  const reqs = (p.requests ?? []).slice().reverse();
  html +=
    '<section class="section" aria-labelledby="req-title"><div class="section-head"><h2 id="req-title">希望用品の記録</h2></div>' +
    `<div class="table-wrap"><table class="req-hist"><thead><tr><th scope="col">伝えた時刻</th><th scope="col">希望用品</th><th scope="col">状態</th></tr></thead><tbody>` +
    (reqs.map((r) => `<tr><td>${num(timeSec(r.createdAt))}</td><td>${text(r.items)}</td><td>${STATE[r.state] ?? esc(r.state)}</td></tr>`).join("") || '<tr><td colspan="3" class="muted">まだありません</td></tr>') +
    "</tbody></table></div></section>";
  return html;
}

/** 代理入力のフォーム（デザインの intakeForm。今日伝えられる量＝本人が今使える市分で払える分まで） */
function loadOf(p, items) {
  const pl = planOrder([{ citizenId: p.citizenId, items, available: Infinity }]);
  return pl.included[0]?.own ?? 0;
}
function canAdd(p, d, k) {
  const c = { ...d, [k]: (d[k] ?? 0) + 1 };
  return (d[k] ?? 0) < MAX && loadOf(p, c) <= p.available + 1e-9;
}
function intakeForm(p) {
  const cid = p.citizenId;
  const d = (S.draft[cid] ??= { ...(reqOf(cid)?.items ?? {}) });
  const load = loadOf(p, d), cap = p.available || 0;
  const pct = cap ? Math.min(100, (load / cap) * 100) : 100;
  return (
    `<div class="intake-form" data-who="${cid}"><ul class="steps-list">` +
    ITEM_ORDER.map((k) => {
      const n = d[k] ?? 0;
      return (
        `<li><span class="name">${itemName(k)}<span>${num(money(world.prices[k]))} USD</span></span><span class="stepper">` +
        `<button type="button" data-step="-1" data-key="${k}" aria-label="${itemName(k)}を1つ減らす"${n ? "" : ' aria-disabled="true"'}><span class="ms" aria-hidden="true">remove</span></button>` +
        `<output class="num">${n}</output>` +
        `<button type="button" data-step="1" data-key="${k}" aria-label="${itemName(k)}を1つ増やす"${canAdd(p, d, k) ? "" : ' aria-disabled="true"'}><span class="ms" aria-hidden="true">add</span></button></span></li>`
      );
    }).join("") +
    "</ul>" +
    `<div class="allowance"><p class="allowance-head"><span id="allowance-${cid}">今日伝えられる量</span><span class="state">${load >= cap ? "いっぱいです" : ""}</span></p>` +
    `<div class="allowance-bar" role="meter" aria-labelledby="allowance-${cid}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${pct}%"></i></div></div>` +
    `<div class="entry-actions"><span class="sum-line">合計 <b class="num">${count(d)}</b> 個</span>` +
    `<button type="button" class="cancel-entry" data-cancel-edit="${cid}"><span aria-hidden="true">×</span> ${reqOf(cid) ? "変更を取り消す" : "入力をやめる"}</button>` +
    `<button type="button" class="pill small" id="save-draft" data-save="${cid}"${count(d) ? "" : ' aria-disabled="true"'}>入力内容を保存</button></div>` +
    `<p class="ledger">台帳には書きません（避難所の端末に、本人の希望用品として代表者ID ${STAFF_ID} を付けて記録）。</p></div>`
  );
}

function renderOrders() {
  const closed = isClosed();
  const o = lastOrder();
  const dl = deadline();
  // 払えない人（申告をまるごと含めない）
  const pl = currentPlan();
  $("orders-cannot").hidden = closed || !pl.excluded.length;
  $("cannot-people").innerHTML = pl.excluded
    .map(
      (x) =>
        `<li data-person="${x.citizenId}"><button type="button" class="person-name who">${esc(san(x.citizenId))}</button>` +
        `<span class="how">${text(x.items)}<small>本人の負担 ${usd(x.own)} ／ 使える支援金 ${usd(x.available)}</small></span></li>`,
    )
    .join("");

  let told = {}, buy = {};
  if (closed) {
    // 購入した後：最後の購入の申告と、配達に入れた数
    for (const r of (ov.requests ?? []).filter((r) => r.state !== "requested" && Date.parse(r.createdAt) <= Date.parse(o.createdAt))) {
      if (!o.plan.included.some((p) => p.citizenId === r.citizenId) && !o.plan.excluded.includes(r.citizenId)) continue;
      for (const [k, n] of Object.entries(r.items)) told[k] = (told[k] ?? 0) + n;
    }
    for (const d of o.plan.deliveries ?? []) for (const l of d.lines) buy[l.item] = (buy[l.item] ?? 0) + l.units.length;
  } else {
    for (const r of pendingReqs()) for (const [k, n] of Object.entries(r.items)) told[k] = (told[k] ?? 0) + n;
    buy = pl.qty;
  }
  $("purchase-title").textContent = closed ? `${time(o.createdAt)} に購入した物` : dl ? `締め切り（${timeSec(dl)}）に購入する物` : "締め切りに購入する物";
  $("purchase-sub").textContent = closed ? "" : dl ? `締め切りまで ${remain(dl)}` : "";
  $("buy-column").textContent = closed ? "購入した数" : "購入する数";
  const keys = ITEM_ORDER.filter((k) => told[k]);
  $("item-rows").innerHTML =
    keys
      .map((k) => {
        const b = buy[k] ?? 0, cannotN = told[k] - b;
        return (
          `<tr><th scope="row">${itemName(k)}<small class="order-detail">${num(money(world.prices[k]))} USD</small></th><td class="n num">${told[k]}</td>` +
          `<td class="n"><span class="num">${b}</span>${cannotN > 0 ? `<small class="order-detail">払えない人の ${cannotN}個は含めない</small>` : ""}</td></tr>`
        );
      })
      .join("") || '<tr><td colspan="3" class="muted">まだ誰も希望用品を伝えていません</td></tr>';
  // 購入のボタン（デザインでは 19:00 に自動。API では職員がこのボタンで POST /shelters/:sid/orders を送る）
  $("purchase-actions").innerHTML = closed
    ? `<span class="purchase-state"><span class="ms" aria-hidden="true">check_circle</span>${time(o.createdAt)} に購入しました</span>`
    : `<button type="button" class="pill small" data-order${count(pl.qty) && !S.busy ? "" : ' aria-disabled="true"'}>${S.busy ? "購入しています…" : "この数で購入する"}</button>`;
  // 台帳の記録：購入に含めた人の今日の給付エスクローを完了させる
  if (closed) {
    const fin = o.plan.included.map((p) => ({ cid: p.citizenId, tx: finishOf(p.citizenId, o) })).filter((f) => f.tx);
    $("order-ledger").innerHTML = ledgerBox(`${time(o.createdAt)} の購入で送った（発注ID ${o.id}）`, [
      { label: "給付エスクローの完了（購入に含めた人の今日の支援金）", txs: fin.length ? fin.map((f) => ({ t: "EscrowFinish", from: ACC.grant, to: citizenName(f.cid), by: "避難所が送った", tx: f.tx })) : o.plan.included.map((p) => ({ t: "EscrowFinish", from: ACC.grant, to: citizenName(p.citizenId), by: "避難所が送った" })) },
    ]);
  } else {
    $("order-ledger").innerHTML = pl.included.length
      ? ledgerBox("購入すると送る", [{ label: "給付エスクローの完了（購入に含める人の今日の支援金）", txs: pl.included.map((p) => ({ t: "EscrowFinish", from: ACC.grant, to: citizenName(p.citizenId), what: `${money(resident(p.citizenId)?.todayEscrow?.amount ?? 0)} 市分MPT`, by: "避難所が送る" })) }])
      : "";
  }
}

/** 配達の集金（本人ごと）：届いた数で、受付順の前から（API の settleDelivery と同じ） */
function collectOf(order, d, got) {
  const pd = order.plan.deliveries.find((x) => x.supplierId === d.supplierId);
  const res = {};
  let fund = 0;
  for (const line of pd?.lines ?? []) {
    const n = got[line.item] ?? line.units.length;
    for (const u of line.units.slice(0, n)) {
      res[u.citizenId] = round((res[u.citizenId] ?? 0) + world.prices[line.item] - u.fund);
      fund = round(fund + u.fund);
    }
  }
  return { collect: res, city: round(Object.values(res).reduce((a, b) => a + b, 0)), fund };
}
const gotQty = (d, k) => (S.diff[d.id] && k in S.diff[d.id] ? S.diff[d.id][k] : d.items[k]);
function receiveLedger(order, d, done) {
  const sup = supplierName(d.supplierId);
  if (done) {
    const s = d.settlement;
    const saved = d.collect ?? [];
    const collect = Object.entries(s.collect).filter(([, v]) => v > 0).map(([cid, v], i) => ({ t: "Payment", from: citizenName(cid), to: ACC.shelter, what: `${money(v)} 市分MPT`, by: `避難所が委任で送った。Memo：配達ID ${d.id}`, tx: saved[Math.floor(i / 8)] }));
    const swap = [{ t: "Batch", from: ACC.shelter, to: sup, what: `市分MPT ${money(s.city)}${s.fund ? `・基金分MPT ${money(s.fund)}` : ""}・納品の記録 1 drop XRP`, by: "避難所と事業者の両方が署名", tx: d.exchange }];
    return { collect, swap };
  }
  const got = Object.fromEntries(Object.keys(d.items).map((k) => [k, gotQty(d, k)]));
  const c = collectOf(order, d, got);
  const collect = Object.entries(c.collect).filter(([, v]) => v > 0).map(([cid, v]) => ({ t: "Payment", from: citizenName(cid), to: ACC.shelter, what: `${money(v)} 市分MPT`, by: `避難所が委任で送る。Memo：配達ID ${d.id}` }));
  const swap = [{ t: "Payment", from: ACC.shelter, to: sup, what: `${money(c.city)} 市分MPT`, by: "在所者から集めた分" }];
  if (c.fund) swap.push({ t: "Payment", from: ACC.shelter, to: sup, what: `${money(c.fund)} 基金分MPT`, by: "おむつの割引の分" });
  swap.push({ t: "Payment", from: sup, to: ACC.shelter, what: "1 drop XRP", by: `納品の記録。Memo：配達ID ${d.id}、避難所ID ${SID}` });
  return { collect, swap };
}

function renderDeliveries() {
  const ho = handout();
  const dels = ho?.deliveries ?? [];
  const pending = dels.filter((d) => d.state !== "received");
  $("recv-section").hidden = !dels.length;
  $("dist-section").hidden = !ho;
  $("deliv-batch").hidden = !ho;
  if (ho) $("deliv-batch").textContent = `${time(ho.order.createdAt)} の購入分`;
  $("recv-count").innerHTML = dels.length ? `受け取った <span class="num">${dels.length - pending.length}</span> / ${dels.length}件` : "";
  $("deliveries").innerHTML = dels
    .map((d) => {
      const head = `<div class="delivery-head"><div><b>${esc(supplierName(d.supplierId))}</b><span>配達ID ${esc(d.id)}</span></div>`;
      if (d.state === "received") {
        const got = d.settlement?.received ?? {};
        const lost = {};
        for (const k of Object.keys(d.items)) if (d.items[k] - (got[k] ?? 0)) lost[k] = d.items[k] - (got[k] ?? 0);
        const lg = receiveLedger(ho.order, d, true);
        return (
          `<div class="card delivery is-received">${head}<span class="done-mark"><span class="ms" aria-hidden="true">check_circle</span>受け取りました ${d.closedAt ? time(d.closedAt) : ""}</span></div>` +
          `<p class="recv-sum">${text(got)}</p>${count(lost) ? `<p class="recv-lost">届かなかった分：${text(lost)}</p>` : ""}` +
          ledgerBox(`受け取りで送った（配達ID ${d.id}）`, [{ label: "集金（届いた分の代金を在所者から）", txs: lg.collect }, { label: "交換の Batch：避難所と事業者の両方が署名", txs: lg.swap }]) +
          "</div>"
        );
      }
      const anyDiff = Object.keys(S.diff[d.id] ?? {}).length;
      const lg = receiveLedger(ho.order, d, false);
      return (
        `<div class="card delivery">${head}</div><div class="check-head" aria-hidden="true"><span>品目</span><span>届いた数</span></div><ul class="check-items">` +
        ITEM_ORDER.filter((k) => d.items[k])
          .map((k) => {
            const n = gotQty(d, k), gap = d.items[k] - n, nm = itemName(k);
            return (
              `<li${gap ? ' class="is-diff"' : ""}><span class="item">${nm}${gap ? `<small>届く予定 ${num(d.items[k])}・<b>${num(gap)}個足りない</b></small>` : ""}</span><span class="stepper">` +
              `<button type="button" data-got="${d.id}:${k}:-1" aria-label="${nm}の届いた数を1つ減らす"${n ? "" : ' aria-disabled="true"'}><span class="ms" aria-hidden="true">remove</span></button>` +
              `<output class="num" aria-label="${nm}の届いた数">${n}</output>` +
              `<button type="button" data-got="${d.id}:${k}:1" aria-label="${nm}の届いた数を1つ増やす"${gap ? "" : ' aria-disabled="true"'}><span class="ms" aria-hidden="true">add</span></button></span></li>`
            );
          })
          .join("") +
        `</ul><div class="delivery-foot"><button type="button" class="pill small" data-receive="${d.id}">${anyDiff ? "届いた数で受け取る" : "この数で受け取る"}</button></div>` +
        ledgerBox(`受け取ると送る（配達ID ${d.id}）`, [{ label: "集金（届いた分の代金を在所者から）", txs: lg.collect }, { label: "交換の Batch：避難所と事業者の両方が署名", txs: lg.swap }]) +
        "</div>"
      );
    })
    .join("");

  // 配る：渡せる人 → まだ渡せない人 → 渡した人
  if (ho) {
    const given = givenMap();
    const key = (cid) => `${ho.order.id}:${cid}`;
    const people = Object.entries(ho.people);
    const rank = ([cid, r]) => (given[key(cid)] ? 2 : r.ready ? 0 : 1);
    $("dist-count").innerHTML = `渡した <span class="num">${people.filter(([cid]) => given[key(cid)]).length}</span> / ${people.filter(([, r]) => !r.excluded).length}人`;
    $("dist-rows").innerHTML = people
      .sort((a, b) => rank(a) - rank(b))
      .map(([cid, r]) => {
        const what =
          (count(r.got) ? text(r.got) : '<span class="muted">なし</span>') +
          (count(r.short) ? `<small class="muted sub-line">買えなかった分：${text(r.short)}</small>` : "") +
          (count(r.lost) ? `<small class="muted sub-line">届かなかった分：${text(r.lost)}</small>` : "");
        const g = given[key(cid)];
        const give = r.excluded
          ? '<span class="muted wait">支援金で払えず購入していません</span>'
          : g || r.ready
            ? `<label class="give"><input type="checkbox" class="check" data-give="${cid}"${g ? " checked" : ""}><span class="sr-only">${esc(san(cid))}に渡した</span></label>`
            : `<span class="muted wait">受け取り待ち<small>${[...r.wait].join("・")}</small></span>`;
        return `<tr data-person="${cid}"${g ? ' class="is-given"' : ""}><td><button type="button" class="person-name">${esc(san(cid))}</button></td><td>${what}</td><td>${give}</td></tr>`;
      })
      .join("");
  }

  // 受け取りの履歴（受け取った配達を新しい順に）
  const hist = (ov.deliveries ?? []).filter((d) => d.state === "received").sort((a, b) => String(b.closedAt).localeCompare(String(a.closedAt)));
  $("hist-section").hidden = !hist.length;
  $("hist-list").innerHTML = hist
    .map((d) => {
      const order = ov.orders.find((o) => o.id === d.orderId);
      const lg = receiveLedger(order, d, true);
      const at = d.closedAt ? new Date(d.closedAt) : null;
      return (
        `<li class="card hist-item"><div class="hist-head"><b>${at ? `${num(dateLabel(at))} ${num(time(d.closedAt))}` : "—"}</b><span>${esc(supplierName(d.supplierId))}・配達ID ${esc(d.id)}</span></div><p class="hist-items">${text(d.settlement?.received ?? {})}</p>` +
        `<div class="hist-tx"><p class="hist-tx-label">集金（配達ID ${esc(d.id)}・${lg.collect.length}件）</p>${txCell(lg.collect)}<p class="hist-tx-label">交換の Batch（避難所と事業者の両方が署名）</p>${txCell(lg.swap)}</div></li>`
      );
    })
    .join("");
}

// ---------- 受付 ----------
function renderReg() {
  const r = S.reg;
  $("reg").hidden = !r;
  document.body.classList.toggle("is-reg", !!r);
  if (!r) return qr.leave();
  document.querySelectorAll("[data-reg]").forEach((el) => (el.hidden = Number(el.dataset.reg) !== r));
  document.querySelectorAll("#reg-steps li").forEach((li, i) => {
    const n = i + 1;
    li.className = n < r || (n === 3 && S.regResult) ? "done" : n === r ? "now" : "";
    li.querySelector(".no").innerHTML = n < r || (n === 3 && S.regResult) ? '<span class="ms" aria-hidden="true">check</span>' : String(n);
    n === r ? li.setAttribute("aria-current", "step") : li.removeAttribute("aria-current");
  });
  const phone = document.querySelector('input[name="r-how"]:checked').value === "phone";
  if (r === 2 && phone && !S.regScanned) qr.enter();
  else qr.leave();
  $("reg-next").toggleAttribute("aria-disabled", false);
  if (r === 2 && phone && !S.regScanned) $("reg-next").setAttribute("aria-disabled", "true");
  $("r-scan").hidden = !phone;
  $("r-card").hidden = phone;
  $("r-sig").hidden = !(phone && S.regScanned);
  $("qr-demo").hidden = !!S.regScanned;
  const bd = birthOf($("r-birth").value);
  $("r-birth-preview").hidden = !bd;
  if (bd) $("r-birth-preview").textContent = bd;
  $("reg-back").style.visibility = r === 1 || S.regResult ? "hidden" : "visible";
  $("reg-next").innerHTML = S.busy
    ? "送っています…"
    : (S.regResult ? "受付を終える" : r === 3 ? "この内容で受付する" : r === 2 ? (phone ? "確認へ" : "カードを渡した") : "次へ") +
      `<span class="ms" aria-hidden="true">${r === 3 ? "check" : "arrow_forward"}</span>`;
  const cid = S.regCid;
  if (r >= 2 && cid) {
    const idv = document.querySelector('input[name="r-id"]:checked').value;
    $("r-id-result").innerHTML = `<span class="ms" aria-hidden="true">check_circle</span><div><b>IDブリッジで本人を確認しました</b><span>${esc(idv)}・${esc(san(cid))}${S.regVerify?.already ? "（前に確認済み）" : ""}</span></div>`;
    // その場でアカウントを作った人は、アカウントの作成（XRP の Payment）も出す
    const idTxs = [
      ...(S.regVerify?.account ? [{ t: "Payment", from: "ローカルフォーセット", to: citizenName(cid), what: "アカウントの作成（2 XRP）", by: "登録のない人なので、その場で作った", tx: S.regVerify.account }] : []),
      ...(S.regVerify?.transaction ? [{ t: "CredentialCreate", from: ACC.idBridge, to: citizenName(cid), what: "本人確認 FLOOD26:ID:VERIFIED", by: "IDブリッジが単独で送る", tx: S.regVerify.transaction }] : []),
    ];
    $("r-id-ledger").innerHTML = idTxs.length ? ledgerBox(S.regVerify?.account ? "アカウントの作成と本人確認の Credential" : "本人確認の Credential", [{ txs: idTxs }]) : "";
    $("r-sig-text").textContent = `${citizenName(cid)} さんの受益者アプリの受付用QR（bck2026:citizen:${cid}）を読み取りました`;
  }
  if (r === 3 && cid) {
    const days = world.settings.maxDays;
    $("r-dup-result").innerHTML =
      '<span class="ms" aria-hidden="true">check_circle</span><div><b>二重受給の確認：問題ありません</b><span>このアドレスは本人確認の Credential を持ち、有効な所在の Credential を持っていません（台帳で確認）</span></div>';
    $("r-summary").innerHTML =
      `<div><dt>名前</dt><dd>${esc(san(cid))}</dd></div><div><dt>生年月日</dt><dd>${esc(bd ?? "")}</dd></div>` +
      `<div><dt>本人確認</dt><dd>${esc(document.querySelector('input[name="r-id"]:checked').value)}</dd></div>` +
      `<div><dt>受け取り方</dt><dd>${phone ? "本人のスマホ" : "受付用のカード"}</dd></div>` +
      `<div><dt>支援金</dt><dd>1日 ${usd(world.demo.dailyBenefitUsd)} × ${days}日分（デモの1日は${daySec()}秒）</dd></div>`;
    const res = S.regResult;
    $("r-done").hidden = !res;
    if (res) {
      $("r-done").innerHTML =
        `<span class="ms" aria-hidden="true">check_circle</span><div><b>${esc(san(cid))}を受け付けました</b>` +
        `<span>受付にかかった時間 <b class="num">${(res.elapsedMs / 1000).toFixed(1)}</b>秒（受付から台帳で確定するまで）</span>` +
        `<span>在所の期限 ${num(timeSec(res.locationExpiresAt))}・支援金 ${res.days}日分</span></div>`;
      const t = res.transactions ?? {};
      const groups = [];
      if (t.delegatePayment) groups.push({ label: "委任（初回だけ。本人が送る）", txs: [
        { t: "DelegateSet", from: citizenName(cid), to: ACC.shelter, what: "Payment を委任（受け取りの集金）", by: phone ? "本人のスマホで署名" : "受益者アプリが署名", tx: t.delegatePayment },
        { t: "DelegateSet", from: citizenName(cid), to: ACC.terminal, what: "CredentialAccept を委任", by: phone ? "本人のスマホで署名" : "受益者アプリが署名", tx: t.delegateAccept },
      ] });
      if (t.batch1) groups.push({ label: "Batch ① 保有の準備（初回だけ）", txs: [
        { t: "MPTokenAuthorize", from: citizenName(cid), what: "市分MPTの保有の申し込み", by: "Batch の内側", tx: t.batch1 },
        { t: "MPTokenAuthorize", from: ACC.issuer, to: citizenName(cid), what: "市分MPTの保有を許可", by: "受付端末が委任で送る", tx: t.batch1 },
      ] });
      groups.push({ label: "Batch ② 給付", txs: [
        { t: "CredentialCreate", from: ACC.issuer, to: citizenName(cid), what: `所在 FLOOD26:LOC:${SID}`, by: "受付端末が委任で送る", tx: t.batch2 },
        { t: "CredentialAccept", from: citizenName(cid), what: "所在・本人確認", by: "Batch の内側", tx: t.batch2 },
        { t: "EscrowCreate", from: ACC.grant, to: citizenName(cid), what: `${money(res.dailyBenefit)} 市分MPT × ${res.days}本（1〜${res.days}日目）`, by: "受付端末が委任で送る", tx: t.batch2 },
      ] });
      $("r-ledger").innerHTML = ledgerBox("受付で送った（Batch は市町村の名前で受付端末が送る）", groups);
    } else {
      $("r-ledger").innerHTML = "";
    }
  }
}
function resetReg() {
  document.querySelector('input[name="r-id"]').checked = true;
  $("r-name").value = "";
  $("r-birth").value = "";
  ["r-name", "r-birth"].forEach(clearError);
  $("r-find-error").hidden = true;
  document.querySelector('input[name="r-how"][value="phone"]').checked = true;
  Object.assign(S, { regCid: null, regVerify: null, regScanned: false, regResult: null });
}
function clearError(id) {
  $(`${id}-error`).hidden = true;
  $(id).removeAttribute("aria-invalid");
}
function setError(id, msg) {
  if (!msg) return clearError(id);
  $(id).setAttribute("aria-invalid", "true");
  $(`${id}-error`).textContent = msg;
  $(`${id}-error`).hidden = false;
}
function exitReg() {
  S.reg = null;
  renderReg();
  render();
  $("open-reg").focus();
}
$("open-reg").addEventListener("click", () => {
  resetReg();
  S.reg = 1;
  renderReg();
  window.scrollTo(0, 0);
  $("r-name").focus();
});
$("close-reg").addEventListener("click", () => {
  if (S.regResult) return exitReg();
  if ($("r-name").value || $("r-birth").value || S.reg > 1) $("quit-dialog").showModal();
  else exitReg();
});
$("quit-continue").addEventListener("click", () => $("quit-dialog").close());
$("quit-confirm").addEventListener("click", () => {
  $("quit-dialog").close();
  exitReg();
});
$("reg-back").addEventListener("click", () => {
  S.reg--;
  if (S.reg === 1) S.regScanned = false;
  renderReg();
});
$("r-birth").addEventListener("input", function () {
  if (birthOf(this.value)) clearError(this.id);
  renderReg();
});
$("r-name").addEventListener("input", function () {
  if (this.value.trim()) clearError(this.id);
});
document.querySelectorAll('input[name="r-how"]').forEach((el) => el.addEventListener("change", renderReg));

$("reg-next").addEventListener("click", async function () {
  if (S.busy) return;
  if (off(this)) return toast("本人のスマホのQRを読み取ると進めます");
  if (S.regResult) return exitReg();
  try {
    if (S.reg === 1) {
      const name = $("r-name").value.trim(), birth = $("r-birth").value;
      setError("r-name", name ? "" : "名前を入力してください。");
      setError("r-birth", birthOf(birth) ? "" : /^[0-9０-９]{8}$/.test(birth) ? "日付を確認してください。" : "生年月日を数字8桁で入力してください。");
      const invalid = $("reg").querySelector('[aria-invalid="true"]');
      if (invalid) return invalid.focus();
      // IDブリッジに照会する：名前と生年月日の人を探し、いなければその場でアカウントを作って、本人確認の Credential を出す
      $("r-find-error").hidden = true;
      S.busy = true;
      renderReg();
      try {
        S.regVerify = await api.post("/id-bridge/people", { name, birth: birth8(birth) });
      } catch (e) {
        $("r-find-error").hidden = false;
        $("r-find-error").textContent = e.message;
        $("r-find-error").scrollIntoView({ block: "center" });
        S.busy = false;
        renderReg();
        return;
      } finally {
        S.busy = false;
      }
      const cid = S.regVerify.citizenId;
      await refreshPeople();
      S.regCid = cid;
      S.regScanned = false;
      document.querySelector(`input[name="r-how"][value="${howOf(cid)}"]`).checked = true;
      S.reg = 2;
    } else if (S.reg === 2) {
      // 二重受給の確認：有効な所在があれば止める（台帳を読むだけ）
      S.busy = true;
      renderReg();
      const v = await api.get(`/citizens/${S.regCid}/view`);
      if (v.active) {
        S.busy = false;
        renderReg();
        return openDup(v);
      }
      S.reg = 3;
    } else if (S.reg === 3) {
      S.busy = true;
      renderReg();
      try {
        S.regResult = await api.post(`/shelters/${SID}/receptions`, { citizenId: S.regCid, how: document.querySelector('input[name="r-how"]:checked')?.value });
        toast(`${san(S.regCid)}を受け付けました`);
        await reload();
      } catch (e) {
        if (/二重受給/.test(e.message)) {
          S.busy = false;
          renderReg();
          return openDup(await api.get(`/citizens/${S.regCid}/view`));
        }
        throw e;
      }
    }
  } catch (e) {
    toast(e.message, 5000);
  } finally {
    S.busy = false;
  }
  renderReg();
});

// 二重受給で止めるダイアログ
let dupCid = null;
function openDup(v) {
  const here = v.shelterId === SID;
  dupCid = here ? v.citizenId : null;
  $("dup-title").textContent = "すでに受け付けている人です";
  $("dup-text").textContent = `この人には有効な所在の Credential があります（${san(v.citizenId)} ／ ${shelterName(v.shelterId)} ／ 在所の期限 ${timeSec(v.locationExpiresAt)}）。同じ人に二重に支援金を出さないため、受付を止めます。`;
  $("dup-open").hidden = !here;
  $("dup-dialog").showModal();
  (here ? $("dup-open") : $("dup-fix")).focus();
}
$("dup-dialog").addEventListener("cancel", (e) => {
  e.preventDefault();
  $("dup-dialog").close();
});
$("dup-fix").addEventListener("click", () => {
  $("dup-dialog").close();
  S.reg = 1;
  S.regScanned = false;
  renderReg();
  $("r-name").focus();
});
$("dup-open").addEventListener("click", () => {
  const id = dupCid;
  $("dup-dialog").close();
  S.reg = null;
  renderReg();
  openPerson(id, false);
});

// 本人のスマホの受付用QR（受益者アプリが出す bck2026:citizen:<cid>）を読む。映像は端末の中だけで扱う
const qr = (() => {
  const video = $("qr-video"), status = $("qr-status"), retry = $("qr-retry");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let active = false, gen = 0, timer;
  function release() {
    gen++;
    clearTimeout(timer);
    video.srcObject?.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    video.hidden = true;
  }
  function done(msg) {
    release();
    active = false;
    S.regScanned = true;
    status.textContent = msg;
    retry.hidden = true;
    renderReg();
    $("reg-next").focus();
  }
  async function start() {
    release();
    const token = gen;
    retry.hidden = true;
    status.textContent = "カメラの使用を許可してください。";
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("この環境ではカメラを使えません。HTTPS か localhost で開いてください。");
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (token !== gen) return stream.getTracks().forEach((t) => t.stop());
      video.srcObject = stream;
      video.hidden = false;
      await video.play();
      status.textContent = "本人のスマホの受付用QRをカメラに映してください。";
      const scan = () => {
        if (token !== gen) return;
        if (video.readyState >= 2 && video.videoWidth && window.jsQR) {
          canvas.width = Math.min(video.videoWidth, 640);
          canvas.height = Math.round((video.videoHeight * canvas.width) / video.videoWidth);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = window.jsQR(px.data, px.width, px.height, { inversionAttempts: "dontInvert" });
          const m = code?.data?.match(/^bck2026:citizen:(C\d+)$/);
          if (m && m[1] === S.regCid) return done("受付用QRを読み取りました。");
          if (m) status.textContent = `別の人（${citizenName(m[1])} さん）のQRです。本人のスマホを映してください。`;
          else if (code) status.textContent = "このQRは受付用ではありません。受益者アプリの受付画面を映してください。";
        }
        timer = setTimeout(scan, 180);
      };
      scan();
    } catch (e) {
      if (token !== gen) return;
      release();
      status.textContent = e.name === "NotAllowedError" ? "カメラの使用が許可されていません。" : e.message || "カメラを起動できません。";
      retry.hidden = false;
    }
  }
  retry.addEventListener("click", start);
  $("qr-demo").addEventListener("click", () => done("デモ用の読み取りを完了しました。"));
  return {
    enter() {
      if (!active) {
        active = true;
        start();
      }
    },
    leave() {
      if (active) {
        active = false;
        release();
      }
    },
  };
})();

// ---------- 受け取りの確認 ----------
let recvId = null;
function openReceive(did) {
  const d = ov.deliveries.find((x) => x.id === did);
  const got = {}, lost = {};
  for (const k of Object.keys(d.items)) {
    const n = gotQty(d, k);
    if (n) got[k] = n;
    if (d.items[k] - n) lost[k] = d.items[k] - n;
  }
  recvId = did;
  $("recv-dialog-title").textContent = `${supplierName(d.supplierId)}から受け取りますか？`;
  $("recv-dialog-items").innerHTML =
    `<div><dt>届いた数</dt><dd>${count(got) ? text(got) : '<span class="muted">なし</span>'}</dd></div>` +
    (count(lost) ? `<div><dt>届かなかった分</dt><dd>${text(lost)}<small class="muted sub-line">代金は集めません</small></dd></div>` : "");
  $("recv-dialog").showModal();
  $("recv-cancel").focus();
}
$("recv-cancel").addEventListener("click", () => $("recv-dialog").close());
$("recv-confirm").addEventListener("click", async () => {
  const did = recvId;
  $("recv-dialog").close();
  const d = ov.deliveries.find((x) => x.id === did);
  const received = Object.fromEntries(Object.keys(d.items).map((k) => [k, gotQty(d, k)]));
  try {
    const res = await api.post(`/shelters/${SID}/deliveries/${did}/receive`, { received });
    delete S.diff[did];
    toast(Object.keys(d.items).some((k) => received[k] < d.items[k]) ? "届いた数で受け取りました。届かなかった分の代金は集めません" : "受け取りました");
    await reload();
  } catch (e) {
    toast(e.message, 5000);
  }
});

function openPerson(cid, editing) {
  S.view = "people";
  S.selected = cid;
  S.editing = !!editing;
  render();
  $("person-title")?.focus();
}

// ---------- 操作 ----------
$("menu-toggle").addEventListener("click", (e) => {
  const t = e.currentTarget;
  t.setAttribute("aria-expanded", String(t.getAttribute("aria-expanded") !== "true"));
});
document.addEventListener("click", async (e) => {
  const t = e.target;
  const nav = t.closest(".nav [data-view]");
  if (nav) {
    S.selected = null;
    S.editing = false;
    S.view = nav.dataset.view;
    return render();
  }
  if (t.closest("#back-people")) {
    const prev = S.selected;
    S.selected = null;
    S.editing = false;
    render();
    return refocus(`[data-person="${prev}"] .person-name`);
  }
  const todo = t.closest("[data-todo]");
  if (todo) {
    const g = renderToday.todos[Number(todo.dataset.todo)].go;
    if (g[0] === "people" && g[1]) return openPerson(g[1], g[2] === "edit");
    S.view = g[0];
    return render();
  }
  const intake = t.closest("[data-intake]");
  if (intake) return openPerson(intake.dataset.intake, true);
  const nameBtn = t.closest(".person-name");
  if (nameBtn) return openPerson(nameBtn.closest("[data-person]").dataset.person, false);

  const step = t.closest(".intake-form [data-step]");
  if (step) {
    const cid = step.closest("[data-who]").dataset.who, k = step.dataset.key, d = S.draft[cid];
    if (off(step)) return toast(step.dataset.step === "1" ? ((d[k] ?? 0) >= MAX ? `1品目あたり ${MAX}個まで入力できます` : "今日伝えられる量を超えます") : "0個より減らせません");
    d[k] = Math.max(0, Math.min(MAX, (d[k] ?? 0) + Number(step.dataset.step)));
    render();
    return refocus(`#person [data-key="${k}"][data-step="${step.dataset.step}"]`);
  }
  const ce = t.closest("[data-cancel-edit]");
  if (ce) {
    delete S.draft[ce.dataset.cancelEdit];
    S.editing = false;
    return render();
  }
  const sv = t.closest("[data-save]");
  if (sv) {
    if (off(sv)) return toast("品目を1つ以上選んでください");
    const cid = sv.dataset.save;
    const items = Object.fromEntries(Object.entries(S.draft[cid]).filter(([, n]) => n > 0));
    try {
      // 代理入力：代表者の ID を付けて送る（台帳には書かない）
      await api.post(`/shelters/${SID}/requests`, { citizenId: cid, items, staffId: STAFF_ID });
      delete S.draft[cid];
      await reload();
      const next = residents().find((r) => r.active && r.todayEscrow && howOf(r.citizenId) === "card" && !reqOf(r.citizenId));
      S.editing = !!next;
      if (next) S.selected = next.citizenId;
      render();
      toast(`${san(cid)}の希望用品を入力しました${next ? `。次は ${san(next.citizenId)}` : ""}`);
    } catch (err) {
      toast(err.message, 5000);
    }
    return;
  }
  const ord = t.closest("[data-order]");
  if (ord) {
    if (off(ord)) return toast(S.busy ? "購入しています" : "希望用品を伝えた人がいません");
    S.busy = true;
    render();
    try {
      // EscrowFinish のハッシュは API の escrows（finishTransaction）に残る
      const res = await api.post(`/shelters/${SID}/orders`);
      toast(`購入しました（${res.included.length}人分${res.excluded.length ? `。払えない ${res.excluded.length}人は含めていません` : ""}）`, 5000);
    } catch (err) {
      toast(err.message, 5000);
    }
    S.busy = false;
    await reload();
    return;
  }
  const rec = t.closest("[data-receive]");
  if (rec) return openReceive(rec.dataset.receive);
  const gq = t.closest("[data-got]");
  if (gq) {
    const [did, k, delta] = gq.dataset.got.split(":");
    if (off(gq)) return toast(Number(delta) > 0 ? "届く予定の数より多くはできません" : "0より少なくはできません");
    const d = ov.deliveries.find((x) => x.id === did);
    const n = gotQty(d, k) + Number(delta);
    S.diff[did] ??= {};
    if (n === d.items[k]) delete S.diff[did][k];
    else S.diff[did][k] = n;
    render();
    return refocus(`[data-got="${gq.dataset.got}"]`);
  }
});
document.addEventListener("change", async (e) => {
  const g = e.target.closest("[data-give]");
  if (g) {
    // 配布の記録は API に残す（どの端末で開いても同じ）
    const o = lastOrder();
    await api.post(`/shelters/${SID}/distributions`, { orderId: o.id, citizenId: g.dataset.give, given: g.checked });
    await reload();
    refocus(`[data-give="${g.dataset.give}"]`);
  }
});

// ---------- URL（?sid= を残し、画面と開いている人を持つ） ----------
function syncUrl() {
  const q = new URLSearchParams(location.search);
  q.set("sid", SID);
  S.view === "today" ? q.delete("view") : q.set("view", S.view);
  S.view === "people" && S.selected ? q.set("person", S.selected) : q.delete("person");
  const next = `${location.pathname}?${q}`;
  if (next !== location.pathname + location.search) history.replaceState(null, "", next);
}

// ---------- 読み込み ----------
async function reload() {
  ov = await api.get(`/shelters/${SID}/overview`);
  // 入力中・受付中は描き直しでフォーカスが飛ばないよう、受付の画面は描き直さない（本体だけ描く）
  render();
}

(async () => {
  document.title = `避難所 ｜ ${PLACE}（デモ）`;
  $("side-name").textContent = PLACE;
  $("reg-place").textContent = PLACE;
  const q = new URLSearchParams(location.search);
  if (["today", "people", "orders", "deliveries"].includes(q.get("view"))) S.view = q.get("view");
  S.selected = q.get("person");
  world = await getWorld();
  poll(reload, 3000);
})();
