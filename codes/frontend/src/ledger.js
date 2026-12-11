// 台帳の記録（帯の「台帳の記録を表示する」をチェックしたときだけ見える .ledger と .lg の列）。
// API の応答の transaction（{hash, url}）をそのまま出す。デザインの shared/ledger.js の見た目を使い、仮の値ではなく実際のハッシュを出す。
import { esc } from "./format.js";

const ICON =
  '<svg class="tx-ext" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M9 2h5v5M14 2 7.5 8.5M12 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const short = (hash) => (hash ? `${hash.slice(0, 4)}…${hash.slice(-4)}` : "");
export const ledgerHead = "台帳の記録";

/** ハッシュのリンク。tx は API の {hash, url} */
export function txLink(tx, cls = "tx-id") {
  if (!tx?.hash) return '<small class="' + cls + '">—</small>';
  return `<a class="${cls}" href="${esc(tx.url)}" target="_blank" rel="noopener" aria-label="取引をエクスプローラーで開く（新しいタブ）"><span translate="no">${short(tx.hash)}</span>${ICON}</a>`;
}

/**
 * 台帳の記録の囲み。groups：[{ label, txs: [{ t: 種類, from, to, what, by, tx: {hash, url} }] }]
 * from・to は名前（アカウントの役割）、address を付けると下に小さく出す
 */
export function ledgerBox(title, groups) {
  const acct = (name, address) => (name ? `<span class="tx-acct">${esc(name)}${address ? `<small translate="no">${esc(short(address))}</small>` : ""}</span>` : "");
  return (
    `<div class="ledger"><p class="ledger-title">台帳の記録<span>${esc(title)}</span></p>` +
    groups
      .map(
        (g) =>
          (g.label ? `<p class="tx-group">${esc(g.label)}</p>` : "") +
          '<ol class="tx-list">' +
          g.txs
            .map(
              (x) =>
                `<li><code translate="no">${esc(x.t)}</code><span class="tx-route">${acct(x.from, x.fromAddress)}${x.to ? '<span class="tx-arrow" aria-label="から">→</span>' + acct(x.to, x.toAddress) : ""}</span>` +
                `<span class="tx-what">${esc(x.what ?? "")}${x.by ? `<small>${esc(x.by)}</small>` : ""}</span>${txLink(x.tx)}</li>`,
            )
            .join("") +
          "</ol>",
      )
      .join("") +
    "</div>"
  );
}

/** 表の1セル分（.lg の列）。txs：[{ t, from, to, by, tx }] */
export function txCell(txs) {
  if (!txs?.length) return "—";
  return (
    '<ul class="tx-cell">' +
    txs
      .map(
        (x) =>
          `<li><span class="tx-cell-head"><code translate="no">${esc(x.t)}</code>${txLink(x.tx, "tx-hash")}</span>` +
          (x.from ? `<span class="tx-cell-route"><span>${esc(x.from)}</span>${x.to ? `<span class="tx-arrow" aria-label="から">→</span><span>${esc(x.to)}</span>` : ""}</span>` : "") +
          (x.by ? `<small>${esc(x.by)}</small>` : "") +
          "</li>",
      )
      .join("") +
    "</ul>"
  );
}
