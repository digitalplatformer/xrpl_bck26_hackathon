// 画面の上の帯（デザインの shared/demo-bar.js の1行目）。見る画面の切り替えと「台帳の記録を表示する」。
// デザインの2行目（場面と日付のボタン）は、本物の時刻と API の状態で動くので置かない。
// 言語の切り替え（日本語 / English）は、デザインの仕組み（public/shared/i18n.js）で表示中の文字を辞書で置き換える。
// 使い方：<aside class="demo" id="demo-bar" data-app="shelter"></aside> を置いて、このファイルを読む

const APPS = [
  ["donor", "寄付者", "/donor/"],
  ["municipality", "市町村", "/municipality/"],
  ["shelter", "避難所", "/shelter/"],
  ["beneficiary", "受益者アプリ", "/beneficiary/"],
  ["supplier", "事業者", "/supplier/"],
];

export function mountAppBar() {
  const bar = document.getElementById("demo-bar");
  if (!bar) return;
  const here = bar.dataset.app;
  const links = APPS.map(([id, label, href]) => `<a href="${href}"${id === here ? ' aria-current="page"' : ""}>${label}</a>`).join("");
  bar.setAttribute("aria-labelledby", "demo-title");
  bar.innerHTML =
    '<div class="demo-top"><b class="demo-name" id="demo-title">デモ用の操作</b>' +
    `<nav class="demo-apps" aria-label="見る画面">${links}</nav>` +
    '<div class="demo-sub">' +
    // ボタンの名前はどちらの言語でもそのまま読めるよう訳さない（translate="no"）
    '<div class="demo-lang" role="group" aria-label="言語 Language" translate="no"><button type="button" data-lang="ja" aria-pressed="true">日本語</button><button type="button" data-lang="en" aria-pressed="false">English</button></div>' +
    '<label class="switch"><input type="checkbox" id="show-ledger">台帳の記録を表示する</label></div></div>';

  // 台帳の記録：チェックすると .ledger と .lg を出す。画面をまたいで覚える
  const box = document.getElementById("show-ledger");
  const set = (on) => {
    box.checked = on;
    document.body.classList.toggle("show-ledger", on);
    localStorage.setItem("demo-ledger", on ? "on" : "off");
  };
  box.addEventListener("change", () => set(box.checked));
  set(localStorage.getItem("demo-ledger") === "on");

  // 言語の切り替え：デザインの辞書 → この画面で足した辞書 → 切り替えの仕組み の順に読む
  const load = (src) => new Promise((resolve) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = el.onerror = resolve;
    document.body.appendChild(el);
  });
  load("/shared/i18n-en.js").then(() => load("/shared/i18n-en-app.js")).then(() => load("/shared/i18n.js"));
}

mountAppBar();
