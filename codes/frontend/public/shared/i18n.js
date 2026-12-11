// デモ用の言語切り替え（日本語 / English）。審査員向けの英語プレゼン用。
// 各アプリの文言はそのまま日本語で書き、表示している文字だけを辞書（shared/i18n-en.js）で置き換える。
// - 数字は {0} {1} … に置き換えて引く（「12月5日」→ キー「{0}月{1}日」）。
// - アプリが描き直した文字も MutationObserver で拾って置き換える。日本語に戻すときは元の文字に戻す。
// - 選んだ言語は見る人のブラウザに覚えさせる（localStorage。使えなくても動く）。
// - 辞書にない文字は日本語のまま残し、window.demoI18n.missing に集める（辞書の追加用）。
(function () {
  var DICT = window.demoI18nDict || {};
  var RULES = window.demoI18nRules || [];
  var KEY = 'demo-lang';
  var JA = /[　-ヿ㐀-鿿＀-￯]/;
  var NUM = /\d+(?:[.,]\d+)*/g;
  var ATTRS = ['aria-label', 'placeholder', 'title', 'alt', 'aria-valuetext'];
  var lang = 'ja';
  try { lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'ja'; } catch (e) {}
  var orig = new WeakMap(), mine = new WeakMap();          // 文字ノード：元の日本語、自分が書いた値
  var origAttr = new WeakMap(), mineAttr = new WeakMap();  // 要素：属性ごとの元の日本語、自分が書いた値
  var missing = new Set();
  var titleJa = document.title;

  function tr(s) {
    var t = s.trim();
    if (!t || !JA.test(t)) return s;
    var nums = [];
    var key = t.replace(NUM, function (m) { nums.push(m); return '{' + (nums.length - 1) + '}'; });
    var en = DICT[key];
    if (en == null) {   // 入力した名前など、辞書に載せられない文は決まった形で置き換える
      for (var i = 0; i < RULES.length; i++) if (RULES[i][0].test(t)) return s.match(/^\s*/)[0] + t.replace(RULES[i][0], function () {
        var g = arguments, tpl = RULES[i][1];
        return tpl.replace(/\$(\d)/g, function (_, n) { return DICT[g[n]] != null ? DICT[g[n]] : JA.test(g[n]) ? tr(g[n]).trim() : g[n]; });   // 名前が辞書にあれば英語にする（なければ同じ訳し方で訳す）
      }) + s.match(/\s*$/)[0];
      // 「水 2・食料 2・おむつ 1」のような並びは、「・」で区切って1つずつ引き、全部引けたら「, 」でつなぐ
      if (t.indexOf('・') > 0) {
        var parts = t.split('・').map(function (p) { return tr(p).trim(); });
        if (!parts.some(function (p) { return JA.test(p); })) return s.match(/^\s*/)[0] + parts.join(', ') + s.match(/\s*$/)[0];
      }
      missing.add(key); return s;
    }
    var out = en.replace(/\{(\d+)\}/g, function (_, i) { return nums[i] == null ? '' : nums[i]; });
    return s.match(/^\s*/)[0] + out + s.match(/\s*$/)[0];
  }
  function skip(el) { return !el || !!el.closest('script,style,[translate="no"]'); }

  function text(n) {
    if (skip(n.parentElement)) return;
    if (!orig.has(n) || mine.get(n) !== n.nodeValue) orig.set(n, n.nodeValue);   // アプリが書き換えた値を元の日本語にする
    var v = lang === 'en' ? tr(orig.get(n)) : orig.get(n);
    if (n.nodeValue !== v) n.nodeValue = v;
    mine.set(n, v);
  }
  function attrs(el) {
    if (skip(el)) return;
    var o = origAttr.get(el) || {}, m = mineAttr.get(el) || {};
    ATTRS.forEach(function (a) {
      if (!el.hasAttribute(a)) return;
      var cur = el.getAttribute(a);
      if (!(a in o) || m[a] !== cur) o[a] = cur;
      var v = lang === 'en' ? tr(o[a]) : o[a];
      if (cur !== v) el.setAttribute(a, v);
      m[a] = v;
    });
    origAttr.set(el, o); mineAttr.set(el, m);
  }
  function walk(root) {
    if (root.nodeType === 3) { text(root); return; }
    if (root.nodeType !== 1) return;
    attrs(root);
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (var n = w.nextNode(); n; n = w.nextNode()) { if (n.nodeType === 3) text(n); else attrs(n); }
  }
  function apply() {
    document.documentElement.lang = lang;
    document.title = lang === 'en' ? tr(titleJa) : titleJa;
    walk(document.body);
    document.querySelectorAll('[data-lang]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.lang === lang)); });
  }

  new MutationObserver(function (records) {
    records.forEach(function (r) {
      if (r.type === 'characterData') { if (mine.get(r.target) !== r.target.nodeValue) text(r.target); }
      else if (r.type === 'attributes') { var m = mineAttr.get(r.target); if (!m || m[r.attributeName] !== r.target.getAttribute(r.attributeName)) attrs(r.target); }
      else r.addedNodes.forEach(walk);
    });
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-lang]');
    if (!b) return;
    lang = b.dataset.lang;
    try { localStorage.setItem(KEY, lang); } catch (err) {}
    apply();
  });

  // t：画面の文字ではない文言（confirm・alert のダイアログ）を、いまの言語にして返す
  window.demoI18n = { missing: missing, get lang() { return lang; }, t: function (s) { return lang === 'en' ? tr(s) : s; } };
  apply();
})();
