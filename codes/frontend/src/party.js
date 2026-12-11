// 市町村・事業者・寄付者の3画面で共通に使う部品（デザインの design/dashboard/party.js と municipality/app.js の table・section など）。
// 表・節・見出しの形は市町村画面にそろえる。台帳の記録の列（.lg）は src/ledger.js の txCell で、API が返した実際のハッシュを出す。
import { esc, money } from "./format.js";
import { ledgerHead, txCell } from "./ledger.js";

export const round = (v) => Math.round(Number(v ?? 0) * 100) / 100;
export const sum = (values) => round(values.reduce((a, b) => a + Number(b ?? 0), 0));
export const fmt = money;
export const rateText = (rate) => `${rate}倍`;

/** 被害区分（API の small・medium・large）を、デザインの言葉（被害小・中・大）と地図の色のクラスにする */
export const LEVEL = {
  small: { name: "小", cls: "none" },
  medium: { name: "中", cls: "mid" },
  large: { name: "大", cls: "big" },
};
export const LEVEL_ORDER = ["small", "medium", "large"];

/** 台帳のアカウントの名前（デザインの ACC と同じ言葉） */
export const ACC = {
  issuer: "市の発行用",
  city: "市の自主財源用",
  fund: "基金の受け取り用",
  keeper: "キーパー",
  donor: "寄付者の寄付用",
};

/**
 * 表。columns：見出し、rows：行（HTML 文字列の配列）、numeric：右寄せの列、lg：行ごとの台帳の記録（txs の配列）、layout：table のクラス
 * 台帳の列を足す表では、短い値（12文字まで）を折り返さない（デザインの table と同じ）
 */
export function table(columns, rows, numeric = [], lg = null, layout = "") {
  const th = (v, i) => `<th scope="col"${numeric.includes(i) ? ' class="n"' : ""}>${v}</th>`;
  const short = (v) => lg && String(v).replace(/<[^>]*>/g, "").length <= 12;
  const td = (v, i) => {
    const c = [numeric.includes(i) ? "n" : "", short(v) ? "nw" : ""].filter(Boolean).join(" ");
    return `<td${c ? ` class="${c}"` : ""}>${v}</td>`;
  };
  const lgHead = lg ? `<th scope="col" class="lg">${ledgerHead}</th>` : "";
  const lgCell = (r) => (lg ? `<td class="lg">${txCell(lg[r])}</td>` : "");
  return (
    `<div class="table-wrap"><table class="${layout}"><thead><tr>${columns.map(th).join("")}${lgHead}</tr></thead><tbody>` +
    rows.map((row, r) => `<tr>${row.map(td).join("")}${lgCell(r)}</tr>`).join("") +
    "</tbody></table></div>"
  );
}

export const section = (title, body, sub = "") =>
  `<section class="section"><div class="section-head"><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ""}</div><div class="section-body">${body}</div></section>`;

/** hidden：見出しを画面には出さず、読み上げとフォーカスの行き先には残す */
export const header = (title, sub = "", hidden = false) =>
  `<header class="page-head${hidden ? " visually-hidden" : ""}"><div><h1 tabindex="-1">${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div></header>`;

export const note = (text) => `<p class="note">${text}</p>`;

/** 上の数字のカード。items：[ラベル, 値, 単位, 補足?] */
export const facts = (items, extraClass = "") =>
  `<dl class="summary facts ${extraClass}">` +
  items
    .map(
      ([label, value, unit, detail = ""]) =>
        `<div class="card stat"><dt>${label}</dt><dd>${detail ? '<span class="grant-total">' : ""}<span class="num">${value}</span><small>${unit}</small>${detail ? "</span>" : ""}${detail}</dd></div>`,
    )
    .join("") +
  "</dl>";

/** 台帳のアドレスを短く（rMtp…KzKY） */
export const shortAddr = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "—");

/** 取引の {hash, url} を txCell 用の1件にする */
export const tx = (t, from, to, by, transaction) => ({ t, from, to, by, tx: transaction });

/**
 * ボタンの操作：押している間は押せなくし、API を呼んで、終わったら描き直す。失敗は API の error を alert で出す
 */
export async function run(button, fn) {
  if (button) button.disabled = true;
  try {
    return await fn();
  } catch (e) {
    alert(window.demoI18n?.t(e.message) ?? e.message);
  } finally {
    if (button) button.disabled = false;
  }
}

/** 被害スコアの履歴（GET /scores の districts）から、その時点の地区のスコアを求める（API の scoreAt と同じ：from が時刻以前の最後の行） */
export function scoreAt(districts, district, at) {
  const rows = (districts?.[district] ?? []).filter((r) => Date.parse(r.from) <= Date.parse(at)).sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
  return rows.length ? rows[rows.length - 1].score : undefined;
}
/** スコアから被害区分（03：小 0〜29・中 30〜69・大 70以上） */
export const classOf = (score) => (score >= 70 ? "large" : score >= 30 ? "medium" : "small");

export { esc };
