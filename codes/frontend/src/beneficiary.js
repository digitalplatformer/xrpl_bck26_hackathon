// 受益者アプリ（スマホ）。デザインは design/beneficiary-app/（DESIGN.md・index.html・app.js・style.css）。
// 市民は URL の ?cid=C01（既定 C01）で選ぶ。状態は GET /citizens/:cid/view を数秒ごとに読んで決める。
// 本人には額を見せない（05「本人に見せるもの」）。伝えられる量は割合のゲージだけで見せる。
import "/src/appbar.js";
import qrcode from "qrcode-generator";
import { api, getWorld, poll } from "/src/api.js";
import { CITIZENS, ITEMS, citizenName, shelterName } from "/src/labels.js";
import { esc, num, timeSec, time, remain } from "/src/format.js";
import { ledgerBox } from "/src/ledger.js";

const $ = (id) => document.getElementById(id);
const show = (el, on) => (el.hidden = !on);
const setDisabled = (el, off) => (off ? el.setAttribute("aria-disabled", "true") : el.removeAttribute("aria-disabled"));
const isOff = (el) => el.getAttribute("aria-disabled") === "true";

const CID = new URLSearchParams(location.search).get("cid") ?? "C01";
// 名前は描くたびに引く（受付でその場で作った人の名前は、API から読み直した後に分かる。api.js の poll）
const me = () => citizenName(CID);
const MAX = 9; // 1品目あたりに伝えられる数の上限（API も 9 まで）
const NEAR_MS = 30 * 1000; // デモの1日は2分なので、締め切り30秒前から注意を出す
const KEYS = Object.keys(ITEMS);

const S = {
  world: null,
  view: null, // GET /citizens/:cid/view
  shelter: null, // GET /shelters/:sid/overview（発注と配達を見るため）
  tab: new URLSearchParams(location.search).get("tab") === "log" ? "log" : "need", // ?tab=log で記録を開く（確認用）
  cart: emptyCart(),
  editing: false, // 伝えた内容を変えているあいだ
  day: null, // いまの給付の日（変わったら選んだ数を空にする）
  registered: null,
  localEvents: [], // 取り消しは API に残らないので、この画面で覚えておく
  busy: false,
};

function emptyCart() {
  return Object.fromEntries(KEYS.map((k) => [k, 0]));
}
const count = (c) => KEYS.reduce((s, k) => s + (c[k] ?? 0), 0);
const kinds = (c) => KEYS.filter((k) => c[k] > 0).length;
const text = (c) =>
  KEYS.filter((k) => c[k] > 0)
    .map((k) => `${ITEMS[k].name} ×${c[k]}`)
    .join("、");
const nums = (s) => esc(s).replace(/(\d+)/g, '<span class="num">$1</span>');
const round = (v) => Math.round(v * 100) / 100;

// ---------- 本人負担（額は見せず、ゲージの割合にだけ使う） ----------
// おむつは割引が効く前提で数える（割引の受付の終わりまで。API の submitRequest と同じ考え）
function unitCost(k) {
  const w = S.world;
  const price = w.prices[k];
  const discount = w.discount && w.discount.item === k && Date.now() < Date.parse(w.deadlines.discountEnd);
  return discount ? round(price * (1 - w.discount.rate / 100)) : price;
}
const cost = (c) => round(KEYS.reduce((s, k) => s + unitCost(k) * (c[k] ?? 0), 0));
const limit = () => S.view?.available ?? 0;
function canAdd(k) {
  if (S.cart[k] >= MAX) return false;
  const c = { ...S.cart, [k]: S.cart[k] + 1 };
  return cost(c) <= limit() + 1e-9;
}

// ---------- 状態の読み取り ----------
const graceMs = () => S.world.settings.graceSeconds * 1000;
const dayEnd = (e) => Date.parse(e.cancelAfter) - graceMs(); // その日の終わり＝伝える締め切り
// いまの日：その日の始まり〜終わり（締め切り）に今がある給付エスクロー。
// todayEscrow は締め切り後の猶予（30秒）のあいだ前の日を指すので、開いているかはこちらで決める
const today = () => {
  const now = Date.now();
  return (S.view?.escrows ?? []).find((e) => Date.parse(e.finishAfter) <= now && now < dayEnd(e)) ?? null;
};
const deadline = () => (today() ? dayEnd(today()) : null);
// 伝えられるのは、今日の給付がまだ完了も取り消しもされていないあいだ（API の todayEscrow があるとき）
const isOpen = () => !!today() && today().state === "pending" && !!S.view.todayEscrow;
const isRegistered = () => !!(S.view?.shelterId && S.view.active);
const requests = () => S.view?.requests ?? [];
const pending = () => requests().find((r) => r.state === "requested") ?? null;
const lastDone = () => [...requests()].reverse().find((r) => r.state !== "requested") ?? null;

/** 申告を含んだ発注（申告より後で、自分が含まれる最初の発注）と、その配達 */
function orderOf(r) {
  const orders = S.shelter?.orders ?? [];
  const after = orders.filter((o) => o.createdAt >= r.createdAt);
  const order = r.state === "ordered" ? after.find((o) => (o.plan?.included ?? []).some((x) => x.citizenId === CID)) : after[0];
  const deliveries = order ? (S.shelter?.deliveries ?? []).filter((d) => d.orderId === order.id) : [];
  return { order, deliveries };
}
/** 段階：0 伝えた、1 避難所が購入した、2 避難所に届いた（配達がすべて受け取り済み） */
function stageOf(r) {
  if (r.state === "requested") return 0;
  const { deliveries } = orderOf(r);
  return deliveries.length && deliveries.every((d) => d.state === "received") ? 2 : 1;
}

async function refresh() {
  S.world ??= await getWorld();
  S.view = await api.get(`/citizens/${CID}/view`);
  S.shelter = S.view.shelterId ? await api.get(`/shelters/${S.view.shelterId}/overview`) : null;
  // 受付が済んだら自動で次へ
  const reg = isRegistered();
  if (S.registered === false && reg) {
    S.tab = "need";
    setTimeout(() => toast("受付が済みました"), 0);
  }
  S.registered = reg;
  // 日が変わったら、選んだ数を空にする
  const d = today()?.day ?? null;
  if (d !== S.day) {
    if (S.day !== null) S.cart = emptyCart();
    S.day = d;
    S.editing = false;
  }
  if (!pending()) S.editing = false;
  render(true);
}

// ---------- QR（中身は bck2026:citizen:<cid>。避難所の画面のカメラで読む） ----------
function drawQr() {
  const qr = qrcode(0, "M");
  qr.addData(`bck2026:citizen:${CID}`);
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  const svg = $("qr");
  svg.setAttribute("viewBox", `-4 -4 ${n + 8} ${n + 8}`);
  svg.innerHTML = `<rect x="-4" y="-4" width="${n + 8}" height="${n + 8}" fill="#fff"/><path fill="currentColor" d="${d}"/>`;
}

// ---------- 描画 ----------
function renderCatalog() {
  $("items").innerHTML =
    '<div class="group"><ul class="card">' +
    KEYS.map((k) => {
      const it = ITEMS[k];
      return (
        `<li class="item"><span class="item-name"><b>${esc(it.name)}</b><span>${esc(it.unit)}</span></span>` +
        '<span class="stepper">' +
        `<button type="button" data-step="-1" data-key="${k}" aria-label="${it.name}を1つ減らす"${S.cart[k] ? "" : ' aria-disabled="true"'}><span class="ms" aria-hidden="true">remove</span></button>` +
        `<output class="num" aria-live="polite">${S.cart[k]}</output>` +
        `<button type="button" data-step="1" data-key="${k}" aria-label="${it.name}を1つ増やす"${canAdd(k) ? "" : ' aria-disabled="true"'}><span class="ms" aria-hidden="true">add</span></button></span></li>`
      );
    }).join("") +
    "</ul></div>";
}

function renderSteppers() {
  $("items").querySelectorAll(".stepper").forEach((row) => {
    const minus = row.querySelector('[data-step="-1"]');
    const plus = row.querySelector('[data-step="1"]');
    const k = plus.dataset.key;
    row.querySelector("output").textContent = String(S.cart[k]);
    setDisabled(minus, S.cart[k] === 0);
    setDisabled(plus, !canAdd(k));
  });
}

function renderClock() {
  const now = Date.now();
  $("sb-time").textContent = time(now);
  const dl = deadline();
  if (dl && now < dl) {
    $("deadline").classList.toggle("is-near", dl - now <= NEAR_MS);
    $("deadline-text").innerHTML = `伝える締め切り <b>${num(timeSec(dl))}</b><span class="left ja-tail">${nums(remain(new Date(dl).toISOString()) ?? "")}</span>`;
  }
  const near = !$("order-action").hidden && S.editingView && dl && dl - now <= NEAR_MS;
  show($("warn"), !!near);
  if (near) $("warn-text").textContent = pending() ? "締め切りが近づいています。押さないと前の内容のままです" : "締め切りが近づいています。押さないと伝わりません";
}

function render(keepCatalog = false) {
  if (!S.view || !S.world) return;
  const reg = isRegistered();
  const subName = `${me()} さん`;

  // 受付の画面（受付が済むまでは、希望用品・記録・タブを出さない）
  show($("v-reg"), !reg);
  show($("tabbar"), reg);
  show($("v-need"), reg && S.tab === "need");
  show($("v-log"), reg && S.tab === "log");
  $("reg-sub").textContent = subName;
  $("need-sub").textContent = reg ? `${subName}（${shelterName(S.view.shelterId)}）` : subName;
  $("log-sub").textContent = subName;
  document.querySelectorAll(".tabbar button").forEach((b) => {
    const cur = b.dataset.tab === S.tab;
    if (cur) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
    b.querySelector(".ms").classList.toggle("fill", cur);
  });
  renderWho();
  if (!reg) {
    renderClock();
    return;
  }

  const open = isOpen();
  const p = pending();
  const picking = open && (!p || S.editing);
  S.editingView = picking;

  // 締め切り
  show($("deadline-card"), open);

  // 伝えた物：締め切り前の申告、なければ最後に集計された申告（除外されたものは案内で出す）
  const done = lastDone();
  const o = p && !S.editing ? p : !p && done && done.state !== "excluded" ? done : null;
  show($("reported"), !!o);
  if (o) {
    const st = stageOf(o);
    const old = today() && o.createdAt < today().finishAfter;
    $("o-label").textContent = old ? "前に伝えた物" : "伝えた物";
    $("o-items").innerHTML = nums(text(o.items));
    $("o-msg").innerHTML = [
      '締め切りまでは内容の変更・取り消しが<span class="ja-tail">できます。</span>',
      '避難所に届いたら、ここに<span class="ja-tail">表示します。</span>',
      '避難所の受付で<span class="ja-tail">受け取ってください。</span>',
    ][st];
    document.querySelectorAll("#o-steps li").forEach((li, i) => {
      const isDone = i < st;
      li.className = isDone ? "done" : i === st ? "now" : "";
      li.querySelector(".dot").innerHTML = isDone ? '<span class="ms" aria-hidden="true">check</span>' : String(i + 1);
      if (i === st) li.setAttribute("aria-current", "step");
      else li.removeAttribute("aria-current");
    });
    show($("cancel-wrap"), st === 0 && open);
    // 台帳の記録：希望用品は台帳に書かない。購入のときに今日の給付エスクローが完了する
    $("ledger-report").innerHTML =
      st === 0 ? ledgerBox("希望用品は台帳に書かない（避難所の API に送る）", []) : ledgerBox("購入のときに、その日の給付エスクローを避難所が完了する（EscrowFinish）", []);
  }

  // 消えない案内
  let notice = null;
  if (done && done.state === "excluded" && !p) notice = ["伝えた物は購入されませんでした", "今日伝えられる量を超えていたため、集計に入りませんでした。"];
  else if (today() && today().state === "finished") notice = null; // 今日の分は購入済み（伝えた物のカードで見せる）
  else if (!open) {
    const next = (S.view.escrows ?? []).find((e) => e.state === "pending" && Date.parse(e.finishAfter) > Date.now());
    notice = next
      ? ["今は伝えられません", `次の受け付けは ${num(timeSec(next.finishAfter))} から始まります。`]
      : ["受け付けの期間が終わりました", "わからないときは、受付にお声がけください。"];
  }
  show($("notice"), !!notice);
  if (notice) {
    $("notice-title").textContent = notice[0];
    $("notice-text").innerHTML = notice[1];
    show($("notice-text"), !!notice[1]);
  }

  // 品目：今日は希望数を選ぶ
  show($("catalog"), picking);
  if (picking) {
    if (keepCatalog && $("items").querySelector(".stepper")) renderSteppers();
    else renderCatalog();
    const share = limit() > 0 ? Math.min(1, cost(S.cart) / limit()) : 1;
    const full = share >= 1;
    const meter = $("allowance-meter");
    meter.setAttribute("aria-valuenow", Math.round(share * 100));
    meter.setAttribute("aria-valuetext", full ? "いっぱいです" : `${Math.round(share * 10)}割`);
    $("allowance-fill").style.width = `${share * 100}%`;
    $("allowance-state").textContent = full ? "いっぱいです" : "";
  }
  show($("current-order"), picking && !!p);
  if (picking && p) $("current-order").innerHTML = `前に伝えた内容：${nums(text(p.items))}。「この内容で伝え直す」を押すまで、<span class="ja-tail">このままです。</span>`;
  const prev = lastDone();
  show($("repeat"), picking && !p && !!prev && count(S.cart) === 0);

  // 画面下の操作
  const n = count(S.cart);
  const primary = $("primary");
  show($("order-action"), open && (picking || !!p));
  if (picking) {
    show($("summary"), true);
    $("summary").innerHTML = n ? `${num(kinds(S.cart))}品目 · ${num(n)}個` : "希望用品の数を選んでください";
    primary.className = "pill";
    primary.textContent = p ? "この内容で伝え直す" : "避難所に伝える";
    setDisabled(primary, n === 0 || S.busy);
    show($("secondary"), !!p);
  } else if (p) {
    show($("summary"), false);
    primary.className = "pill outline";
    primary.textContent = "内容を変える"; // 入口と確定（この内容で伝え直す）の動詞を分ける（H04）
    setDisabled(primary, false);
    show($("secondary"), false);
  }

  renderClock();
  renderLog();
}

// ---------- 記録（escrows と requests から、日ごとの出来事。額は出さない） ----------
function renderLog() {
  const v = S.view;
  const escrows = v.escrows ?? [];
  const evs = [];
  const add = (at, title, sub) => {
    const t = typeof at === "number" ? at : Date.parse(at);
    if (t <= Date.now()) evs.push({ at: t, title, sub }); // まだ来ていない日の始まりなどは出さない
  };
  if (escrows.length) add(Date.parse(escrows[0].finishAfter) - 1, `${shelterName(v.shelterId)}で受付しました`, "希望用品は、毎日の締め切りまでに伝えられます");
  for (const e of escrows) {
    add(e.finishAfter, "今日の受け付けが始まりました", `締め切りは ${timeSec(dayEnd(e))} です`);
    if (e.state === "cancelled") add(dayEnd(e), "今日は伝えませんでした", "この日の分は市に戻りました");
  }
  for (const r of requests()) {
    add(r.createdAt, "希望用品を伝えました", text(r.items));
    if (r.state === "requested") continue;
    const { order, deliveries } = orderOf(r);
    if (!order) continue;
    if (r.state === "excluded") add(order.createdAt, "伝えた物は購入されませんでした", "今日伝えられる量を超えていました");
    else add(order.createdAt, "避難所がみんなの分をまとめて購入しました", `${text(r.items)}を含みます`);
    const got = deliveries.filter((d) => d.state === "received" && d.closedAt);
    if (r.state === "ordered" && got.length && got.length === deliveries.length)
      add(Math.max(...got.map((d) => Date.parse(d.closedAt))), "避難所に届きました", "受付で受け取れます");
  }
  for (const e of S.localEvents) add(e.at, e.title, e.sub);

  // 日に分ける：その日の始まり〜終わり（締め切りの後の猶予も含める）
  const dayOf = (t) => {
    const inDay = escrows.find((e) => Date.parse(e.finishAfter) <= t && t < dayEnd(e));
    if (inDay) return inDay.day;
    const inGrace = escrows.find((e) => dayEnd(e) <= t && t < Date.parse(e.cancelAfter));
    if (inGrace) return inGrace.day;
    if (!escrows.length || t < Date.parse(escrows[0].finishAfter)) return escrows[0]?.day ?? 0;
    return escrows[escrows.length - 1].day;
  };
  const days = {};
  for (const e of evs) (days[dayOf(e.at)] ??= []).push(e);
  $("log-list").innerHTML =
    Object.keys(days)
      .sort((a, b) => b - a)
      .map((d) => {
        const e = escrows.find((x) => String(x.day) === d);
        const span = e ? `${num(time(e.finishAfter))}〜${num(time(dayEnd(e)))}` : "";
        const list = days[d].sort((a, b) => b.at - a.at);
        const ledger = e?.transaction?.hash
          ? ledgerBox("この日の給付（受付のときに作った給付エスクロー）", [
              { txs: [{ t: "EscrowCreate", from: `${shelterName(v.shelterId)}の給付用`, to: me(), what: `${d}日目の分（${{ pending: "まだ", finished: "完了", cancelled: "取り消し" }[e.state] ?? e.state}）`, tx: e.transaction }] },
            ])
          : "";
        return (
          `<div class="day"><p class="meta">${num(d)}日目<span>${span}</span></p><ol class="card">` +
          list.map((x) => `<li class="ev"><p>${esc(x.title)}${x.sub ? `<span class="sub">${nums(x.sub)}</span>` : ""}</p><time class="num">${timeSec(x.at)}</time></li>`).join("") +
          `</ol>${ledger}</div>`
        );
      })
      .join("") || '<p class="note">まだ記録はありません。</p>';
}

// ---------- 端末の外：この画面の市民 ----------
function renderWho() {
  $("who-now").textContent = `${me()}（${CID}）`;
  if ($("who-list").childElementCount === Object.keys(CITIZENS).length) return;   // その場で受け付けた人が増えたら描き直す
  $("who-list").innerHTML = Object.entries(CITIZENS)
    .map(
      ([id, c]) =>
        `<li><button type="button" data-cid="${id}"${id === CID ? ' aria-current="step"' : ""}><span>${esc(c.name)}</span><span class="state num">${id}</span></button></li>`,
    )
    .join("");
}

function toast(msg) {
  $("toast-text").textContent = msg;
  show($("toast"), true);
  clearTimeout(toast.h);
  toast.h = setTimeout(() => show($("toast"), false), 2400);
}

// ---------- 操作 ----------
document.addEventListener("click", (e) => {
  const who = e.target.closest("[data-cid]");
  if (who) {
    location.search = `?cid=${who.dataset.cid}`;
    return;
  }
  const tab = e.target.closest("[data-tab]");
  if (tab) {
    S.tab = tab.dataset.tab;
    render();
    return;
  }
  const step = e.target.closest("#items button[data-step]");
  if (step) {
    const k = step.dataset.key;
    if (isOff(step)) {
      if (step.dataset.step === "1") toast(S.cart[k] >= MAX ? `1品目あたり ${MAX}個まで伝えられます` : "今日伝えられる量を超えます");
      return;
    }
    S.cart[k] = Math.max(0, Math.min(MAX, S.cart[k] + Number(step.dataset.step)));
    render(true);
  }
});

$("primary").addEventListener("click", async () => {
  const btn = $("primary");
  const p = pending();
  if (!S.editingView) {
    // 内容を変える
    S.cart = { ...emptyCart(), ...p.items };
    S.editing = true;
    render();
    return;
  }
  if (isOff(btn)) {
    if (!S.busy) toast("希望用品の数を選んでください");
    return;
  }
  S.busy = true;
  render(true);
  try {
    const items = Object.fromEntries(KEYS.filter((k) => S.cart[k] > 0).map((k) => [k, S.cart[k]]));
    await api.post(`/shelters/${S.view.shelterId}/requests`, { citizenId: CID, items });
    S.editing = false;
    S.cart = emptyCart();
    toast(p ? "伝え直しました" : "避難所に伝えました");
    await refresh();
  } catch (err) {
    toast(err.message);
  } finally {
    S.busy = false;
    render(true);
  }
});

// 伝え直しをやめる
$("secondary").addEventListener("click", () => {
  S.editing = false;
  S.cart = emptyCart();
  render();
});

// 取り消す：締め切りまでは伝え直せるので確認は挟まない。選んだ数は残す（デザインと同じ）
$("cancel-order").addEventListener("click", async () => {
  const p = pending();
  if (!p) return;
  try {
    await api.del(`/shelters/${S.view.shelterId}/requests/${CID}`);
    S.localEvents.push({ at: Date.now(), title: "伝えたのを取り消しました", sub: text(p.items) });
    S.cart = { ...emptyCart(), ...p.items };
    S.editing = true;
    toast("取り消しました");
    await refresh();
  } catch (err) {
    toast(err.message);
  }
});

// 前と同じ内容を入れる（今日伝えられる量を超える分は入れない）
$("repeat").addEventListener("click", () => {
  const src = lastDone()?.items ?? {};
  let over = false;
  for (const k of KEYS) for (let i = 0; i < (src[k] ?? 0); i++) if (canAdd(k)) S.cart[k] += 1; else over = true;
  render();
  toast(over ? "今日伝えられる量を超えるので、一部を入れませんでした" : "前と同じ数を入れました");
});

drawQr();
poll(refresh, 2500);
// 締め切りの残りと端末の時計は1秒ごとに進める。締め切りを過ぎたら描き直す
let wasOpen = null;
setInterval(() => {
  if (!S.view || !S.world) return;
  const open = isOpen();
  if (wasOpen !== null && open !== wasOpen) render();
  else renderClock();
  wasOpen = open;
}, 1000);
