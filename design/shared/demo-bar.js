// デモ用の操作（上の帯）。すべてのプロトタイプで同じ1行目を、このファイル1つから差し込む。
// 1行目：「デモ用の操作」・見る画面（市町村・避難所・受益者アプリ）・言語の切り替え・たたむボタン
// 2行目：その画面の場面（各ページの #demo-bar の中に .demo-scenes として書く）＋ 台帳の記録の切り替え（ここで足す）
// 使い方：<aside class="demo" id="demo-bar" data-app="shelter" data-root="../../"> … </aside>
//   data-app：いまの画面（donor / municipality / shelter / beneficiary / supplier）
//   data-root：リポジトリの最上位への相対パス
//   data-tools="none"：台帳の記録の切り替えと言語の切り替えを出さない（台帳の記録も英語の辞書もない「お金の流れ」用）
(function () {
  var bar = document.getElementById('demo-bar');
  if (!bar) return;
  var root = bar.dataset.root || '', here = bar.dataset.app || '';
  // 見る画面。仕組みの上流から順に並べる（寄付者 → 市町村 → 避難所 → 受益者アプリ → 事業者。県は扱わない）
  // 「お金の流れ」（explainer/money-flow）は hackathon/ の外に残したので、ここからはリンクしない
  var tools = bar.dataset.tools !== 'none';
  var apps = [
    ['donor', '寄付者', 'dashboard/donor/index.html'],
    ['municipality', '市町村', 'dashboard/municipality/index.html'],
    ['shelter', '避難所', 'dashboard/shelter/index.html'],
    ['beneficiary', '受益者アプリ', 'beneficiary-app/index.html'],
    ['supplier', '事業者', 'dashboard/supplier/index.html']
  ];
  var links = apps.map(function (a) {
    return '<a href="' + root + a[2] + '"' + (a[0] === here ? ' aria-current="page"' : '') + '>' + a[1] + '</a>';
  }).join('');
  bar.insertAdjacentHTML('afterbegin',
    '<div class="demo-top">' +
      '<b class="demo-name" id="demo-title">デモ用の操作</b>' +
      '<nav class="demo-apps" aria-label="見る画面">' + links + '</nav>' +
      // 言語の切り替え（英語のプレゼン用）。ボタンの名前はどちらの言語でもそのまま読めるよう訳さない
      (tools ? '<div class="demo-lang" role="group" aria-label="言語 Language" translate="no"><button type="button" data-lang="ja" aria-pressed="true">日本語</button><button type="button" data-lang="en" aria-pressed="false">English</button></div>' : '') +
      '<button type="button" class="icon-btn" id="demo-hide" aria-label="デモ用の操作を隠す" aria-controls="demo-bar" aria-expanded="true"><span class="ms" aria-hidden="true">expand_less</span></button>' +
    '</div>');
  if (!bar.getAttribute('aria-labelledby')) bar.setAttribute('aria-labelledby', 'demo-title');
  bar.insertAdjacentHTML('afterend',
    '<button type="button" class="demo-show" id="demo-show" aria-controls="demo-bar" aria-expanded="false" hidden><span class="ms" aria-hidden="true">expand_more</span>デモ用の操作</button>');

  // 2行目の右：台帳の記録の切り替え。どの画面でも同じ位置・同じ順に置く（場面のボタンは各ページの中に書く）
  if (tools) bar.insertAdjacentHTML('beforeend',
    '<div class="demo-sub"><label class="switch"><input type="checkbox" id="show-ledger">台帳の記録を表示する</label></div>');

  if (bar.dataset.controlsLabel) {
    var label = bar.dataset.controlsLabel;
    document.getElementById('demo-title').textContent = label;
    document.getElementById('demo-show').lastChild.textContent = label;
    document.getElementById('demo-hide').setAttribute('aria-label', label + 'を閉じる');
  }

  // 開閉。状態は見る人のブラウザに覚えさせる（見る人ごとの都合なので localStorage。使えなくても動く）
  var hide = document.getElementById('demo-hide'), showBtn = document.getElementById('demo-show'), key = 'demo-bar-open';
  function set(open) {
    bar.hidden = !open; showBtn.hidden = open;
    hide.setAttribute('aria-expanded', String(open)); showBtn.setAttribute('aria-expanded', String(open));
    try { localStorage.setItem(key, open ? 'open' : 'closed'); } catch (e) {}
  }
  hide.addEventListener('click', function () { set(false); showBtn.focus(); });
  showBtn.addEventListener('click', function () { set(true); hide.focus(); });
  try { if (localStorage.getItem(key) === 'closed') set(false); } catch (e) {}

  // 台帳の記録：チェックすると、各画面の .ledger（台帳に送るトランザクション）を出す。3画面で共通に覚える
  if (!tools) return;
  var ledgerBox = document.getElementById('show-ledger'), ledgerKey = 'demo-ledger';
  function setLedger(on) {
    ledgerBox.checked = on; document.body.classList.toggle('show-ledger', on);
    try { localStorage.setItem(ledgerKey, on ? 'on' : 'off'); } catch (e) {}
  }
  ledgerBox.addEventListener('change', function () { setLedger(ledgerBox.checked); });
  var ledgerOn = /[?&]ledger=1/.test(location.search);
  try { ledgerOn = ledgerOn || localStorage.getItem(ledgerKey) === 'on'; } catch (e) {}
  setLedger(ledgerOn);

  // 言語の切り替え：辞書を読んでから切り替えの仕組みを動かす（shared/i18n-en.js → shared/i18n.js）
  var dict = document.createElement('script');
  dict.src = root + 'shared/i18n-en.js?v=29';
  dict.onload = dict.onerror = function () {
    var engine = document.createElement('script');
    engine.src = root + 'shared/i18n.js?v=1';
    document.body.appendChild(engine);
  };
  document.body.appendChild(dict);
})();
