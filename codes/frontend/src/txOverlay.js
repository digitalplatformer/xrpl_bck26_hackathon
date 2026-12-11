// 台帳に取引を送る API を呼んでいるあいだに出す画面（ローディング）。
// 呼ぶ前に「どんな取引を送るか」を並べ、終わったら API が返した実際の取引（ハッシュ）を出す。
// 台帳に書かない API（申告・配布の記録など）では出さない。api.js から使う。
import { esc } from "./format.js";
import { shelterName } from "./labels.js";
import { txLink } from "./ledger.js";

/**
 * 操作ごとの取引。path に当てはまる正規表現と、送る取引の一覧（t：種類、route：誰から誰へ、what：中身）、
 * 応答から実際の取引を取り出す done（[{ label, tx: {hash,url} }]）
 */
const PLANS = [
  {
    match: /^POST \/id-bridge\/verifications$/,
    title: "本人確認の証明を出しています",
    txs: [{ t: "CredentialCreate", route: "IDブリッジ → 市民", what: "本人確認の Credential（FLOOD26:ID:VERIFIED）" }],
    done: (r) => [{ label: "本人確認の Credential", tx: r.transaction }],
  },
  {
    match: /^POST \/shelters\/[^/]+\/receptions$/,
    title: "受付の取引を送っています",
    txs: [
      { t: "Payment", route: "避難所 → 市民", what: "委任の手数料の分の XRP（初回だけ）" },
      { t: "DelegateSet", route: "市民 → 避難所", what: "避難所に Payment を委任（初回だけ）" },
      { t: "DelegateSet", route: "市民 → 受付端末", what: "受付端末に CredentialAccept を委任（初回だけ）" },
      { t: "Batch ①", route: "受付端末（市民と署名）", what: "MPTokenAuthorize：市分MPTの保有の準備と許可（初回だけ）" },
      { t: "Batch ②", route: "受付端末（市民と署名）", what: "CredentialCreate・CredentialAccept：所在の証明／EscrowCreate：1日1本の給付エスクロー" },
    ],
    done: (r) => [
      { label: "避難所への Payment の委任", tx: r.transactions?.delegatePayment },
      { label: "受付端末への CredentialAccept の委任", tx: r.transactions?.delegateAccept },
      { label: "Batch ①（保有の準備）", tx: r.transactions?.batch1 },
      { label: "Batch ②（所在と給付エスクロー）", tx: r.transactions?.batch2 },
    ],
  },
  {
    match: /^POST \/shelters\/[^/]+\/orders$/,
    title: "購入（19:00 の発注）の取引を送っています",
    txs: [{ t: "EscrowFinish", route: "給付用 → 市民", what: "購入に含めた人の今日の給付エスクローを完了（避難所が送る）" }],
    done: (r) => (r.escrowFinish ?? []).map((tx) => ({ label: "給付エスクローの完了", tx })),
  },
  {
    match: /^POST \/shelters\/[^/]+\/deliveries\/[^/]+\/receive$/,
    title: "受け取りの取引を送っています",
    txs: [
      { t: "Payment", route: "市民 → 避難所", what: "届いた分の代金（市分MPT）を集める（避難所が委任で送る）" },
      { t: "Batch", route: "避難所・事業者（両方が署名）", what: "交換：市分MPT・基金分MPT（避難所 → 事業者）と納品の記録 1 drop XRP（事業者 → 避難所）" },
    ],
    done: (r) => [...(r.collect ?? []).map((tx) => ({ label: "届いた分の集金", tx })), { label: "交換の Batch", tx: r.exchange }],
  },
  {
    match: /^POST \/municipality\/allocations$/,
    title: "子ども基金の配分を送っています",
    txs: [{ t: "Payment", route: "基金の受け取り用 → 避難所", what: "基金分MPT（在所者数に比例。Memo に元の寄付）" }],
    done: (r) => (r.allocations ?? []).filter((a) => a.transaction).map((a) => ({ label: `${shelterName(a.shelterId)} への配分`, tx: a.transaction })),
  },
  {
    match: /^POST \/municipality\/clawbacks/,
    title: "回収の取引を送っています",
    txs: [
      { t: "Clawback", route: "発行用 ← 避難所", what: "避難所に残った基金分MPT・市分MPTを回収" },
      { t: "Payment", route: "基金の受け取り用 → 発行用", what: "配分しなかった基金分MPTを返す" },
    ],
    done: (r) => [...(r.transactions ?? []).map((tx) => ({ label: "Clawback", tx })), { label: "未配分の基金分の返却", tx: r.fundReturned?.transaction }],
  },
  {
    match: /^POST \/suppliers\/[^/]+\/redemptions$/,
    title: "換金の取引を送っています",
    txs: [
      {
        t: "Batch",
        route: "事業者・市（両方が署名）",
        what: "Payment：市分MPT・基金分MPTの返却（事業者 → 発行用）／Payment：RLUSD ＝ MPT × 倍率（自主財源用・基金の受け取り用 → 事業者。Memo にスコアと倍率）",
      },
    ],
    done: (r) => [{ label: "換金の Batch", tx: r.transaction }],
  },
  {
    match: /^POST \/keeper\/cancellations$/,
    title: "期限切れの給付を戻しています",
    txs: [{ t: "EscrowCancel", route: "キーパー → 給付用", what: "期限を過ぎた給付エスクローを給付用に戻す" }],
    done: (r) => (r.transactions ?? []).map((tx) => ({ label: "給付エスクローの取り消し", tx })),
  },
];

/** 送るまでに最低限見せる時間（偽の台帳では一瞬で終わるため） */
const MIN_MS = 1200;
/** 終わったあとに自動で閉じるまでの時間 */
const CLOSE_MS = 6000;

let root;
function mount() {
  if (root) return root;
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/shared/tx-overlay.css";
  document.head.appendChild(css);
  root = document.createElement("div");
  root.className = "tx-overlay";
  root.hidden = true;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-live", "polite");
  document.body.appendChild(root);
  root.addEventListener("click", (e) => {
    if (e.target === root || e.target.closest("[data-tx-close]")) close();
  });
  return root;
}
let timer;
function close() {
  clearTimeout(timer);
  root.hidden = true;
}

const list = (txs) =>
  '<ol class="txo-list">' +
  txs.map((x) => `<li><code translate="no">${esc(x.t)}</code><span class="txo-route">${esc(x.route)}</span><span class="txo-what">${esc(x.what)}</span></li>`).join("") +
  "</ol>";

function showSending(plan) {
  mount();
  clearTimeout(timer);
  root.innerHTML =
    `<div class="txo-box"><p class="txo-head"><span class="txo-spinner" aria-hidden="true"></span>${esc(plan.title)}</p>` +
    '<p class="txo-sub">XRPL Testnet に送り、検証済みになるのを待っています</p>' +
    list(plan.txs) +
    "</div>";
  root.hidden = false;
}

function showDone(plan, res) {
  const got = plan.done(res).filter((x) => x.tx?.hash);
  root.innerHTML =
    `<div class="txo-box"><p class="txo-head"><span class="ms txo-ok" aria-hidden="true">check_circle</span>台帳に入りました</p>` +
    (got.length
      ? '<ol class="txo-list txo-done">' + got.map((x) => `<li><span class="txo-what">${esc(x.label)}</span>${txLink(x.tx)}</li>`).join("") + "</ol>"
      : '<p class="txo-sub">送る取引はありませんでした</p>') +
    '<p class="txo-foot"><button type="button" class="txo-close" data-tx-close>閉じる</button></p></div>';
  timer = setTimeout(close, CLOSE_MS);
}

function showError(plan, err) {
  root.innerHTML =
    `<div class="txo-box"><p class="txo-head"><span class="ms txo-ng" aria-hidden="true">error</span>台帳に入りませんでした</p>` +
    `<p class="txo-sub">${esc(err.message)}</p>` +
    '<p class="txo-foot"><button type="button" class="txo-close" data-tx-close>閉じる</button></p></div>';
}

/** method と path が台帳に書く操作なら、送るあいだと終わったあとの画面を出して fn を呼ぶ */
export async function withTxOverlay(method, path, fn) {
  const plan = PLANS.find((p) => p.match.test(`${method} ${path}`));
  if (!plan) return fn();
  showSending(plan);
  const started = Date.now();
  try {
    const res = await fn();
    await new Promise((r) => setTimeout(r, Math.max(0, MIN_MS - (Date.now() - started))));
    showDone(plan, res);
    return res;
  } catch (e) {
    showError(plan, e);
    throw e;
  }
}
