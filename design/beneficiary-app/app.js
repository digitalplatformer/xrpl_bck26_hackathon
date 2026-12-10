// 受益者アプリ（プロトタイプ v8）
// 希望用品の集計と購入は避難所ごと（04）。市分は本人の残高に入り、届いた分だけを避難所が委任で集める。
// 個人は希望用品と数を避難所に伝えるだけ。額は本人に見せない（05「本人に見せるもの」）。
// 2026-12-10 仕様に合わせた：受付の順（本人確認 → QR → 鍵の保有の確認 → 二重受給の確認 → 受付のBatch）、
// 伝えられる量の上限＝残高＋今日の給付（DEMO.available）、一部しか届かなかったとき（04「受け取り」）。
// 台帳とは通信しない静的なプロトタイプ。端末の外の「デモ用の操作」で、鈴木さんがすることの場面を順に切り替える。
(function () {
  var DEADLINE = 19 * 60;    // 伝える締め切り 19:00（仮。避難所が集計して購入する時刻）
  var NEAR = 60;             // 締め切り1時間前から注意を出す
  var MAX = 9;               // 1品目あたりに伝えられる数の上限
  // 1日に伝えられる量：本人が今使える市分（前日までの残り＋今日の給付。DEMO.available）で払える分まで。
  // 額は見せず、割合だけをゲージで見せる（避難所と共通の値段・割引。shelter-demo-data.js）。
  // おむつは割引が効く前提で数える（DEMO.load に基金分の枠を渡さない）。枠が尽きていれば実際は定価になる（04）
  var DEMO = window.shelterDemo;
  var ME = DEMO.initialPeople().filter(function (p) { return p.cid === 'C01'; })[0];   // 鈴木 ひかり（C01、S01）
  var PLACE = DEMO.shelters.filter(function (x) { return x.id === ME.shelter; })[0].name;   // A市立第一小学校

  // 品目（仮の値）。stock：today＝今日の在庫、tomorrow＝明日の見込み（ok | out）
  // 品目は水・食料・おむつの3つ（spec/layers/04-shelter.md）。どちらの事業者も3品目を扱う
  var CATALOG = [
    { group: '', items: [
      { key: 'water', name: '水', unit: '500mL 1本', today: 'ok', tomorrow: 'ok' },
      { key: 'food', name: '食料', unit: '1食', today: 'ok', tomorrow: 'ok' },
      { key: 'diaper', name: 'おむつ', unit: '1パック', today: 'ok', tomorrow: 'ok' } ] }
  ];
  var ITEMS = {}; CATALOG.forEach(function (g) { g.items.forEach(function (it) { ITEMS[it.key] = it; }); });
  var STOCK0 = JSON.stringify(CATALOG.map(function (g) { return g.items.map(function (it) { return [it.today, it.tomorrow]; }); }));
  function CATALOG_RESET() { JSON.parse(STOCK0).forEach(function (g, i) { g.forEach(function (st, j) { CATALOG[i].items[j].today = st[0]; CATALOG[i].items[j].tomorrow = st[1]; }); }); }

  var $ = function (id) { return document.getElementById(id); };
  var S;

  function emptyCart() { var c = {}; Object.keys(ITEMS).forEach(function (k) { c[k] = 0; }); return c; }
  function initial() {
    return {
      scene: 1, reg: 'qr',      // 受付の段階：qr（自分のQR）| sign（鍵の保有の確認）| check（二重受給の確認）| confirm | null（受付済み）
      balance: 0,               // 本人の市分の残高（前日までの残り）。受付した日は 0。19:00 の EscrowFinish で増え、集金で減る
      partial: false,           // デモ用：配達で一部が届かない場合を見せる
      tab: 'need', day: 3, min: 14 * 60 + 20,
      cart: emptyCart(), editing: true, lateEdit: false, lastCart: null,
      report: null,             // 伝えた物 { cart, stage: sent|bought|arrived|received, arrived?: 届いた数（一部しか届かなかったとき） }
      lastMissing: null,        // 前の日に届かなかった物（翌日に伝え直す。04「受け取り」6）
      events: []
    };
  }

  function date(d) { return '12月' + d + '日'; }   // デモは12月3日から（「◯日目」は使わない）
  function hhmm(m) { return Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2); }
  function left(m) { var d = Math.max(0, DEADLINE - m), h = Math.floor(d / 60), mm = d % 60; return (h ? h + '時間' : '') + (mm || !h ? mm + '分' : ''); }
  function count(c) { return Object.keys(c).reduce(function (s, k) { return s + c[k]; }, 0); }
  function kinds(c) { return Object.keys(c).filter(function (k) { return c[k] > 0; }).length; }
  function text(c) { return Object.keys(c).filter(function (k) { return c[k] > 0; }).map(function (k) { return ITEMS[k].name + ' ×' + c[k]; }).join('、'); }
  function limit() { return DEMO.available({ balance: S.balance }); }   // 残高＋今日の給付
  function canAdd(k) { var c = Object.assign({}, S.cart); c[k] += 1; return S.cart[k] < MAX && DEMO.load(c) <= limit(); }
  // 一部しか届かなかったとき：届いた数（o.arrived）と届かなかった数
  function got(o) { return o.arrived || o.cart; }
  function missingOf(o) {
    if (!o || !o.arrived) return null;
    var m = {}, n = 0;
    Object.keys(o.cart).forEach(function (k) { m[k] = Math.max(0, o.cart[k] - (o.arrived[k] || 0)); n += m[k]; });
    return n ? m : null;
  }
  // デモ用：最後の品目を減らす（品目が2つ以上なら半分（切り捨て）、1つだけなら半分（切り上げ）が届く）。1個以上は必ず届く
  function shortOf(cart) {
    var keys = Object.keys(cart).filter(function (k) { return cart[k] > 0; }), k = keys[keys.length - 1], a = Object.assign({}, cart);
    a[k] = keys.length >= 2 ? Math.floor(cart[k] / 2) : Math.ceil(cart[k] / 2);
    return a;
  }
  function isOpen() { return S.min < DEADLINE; }
  function setDisabled(el, off) { if (off) el.setAttribute('aria-disabled', 'true'); else el.removeAttribute('aria-disabled'); }
  function off(el) { return el.getAttribute('aria-disabled') === 'true'; }
  function show(el, on) { el.hidden = !on; }
  function log(e) { S.events.push(e); }
  function num(v) { return '<span class="num">' + v + '</span>'; }
  function nums(s) { return s.replace(/(\d+)/g, '<span class="num">$1</span>'); }

  // ---------- 品目の一覧 ----------
  function renderCatalog(mode) {   // mode: pick（今日・希望数を選ぶ）| tomorrow（明日・表示だけ）
    $('items').innerHTML = CATALOG.map(function (g) {
      return '<div class="group">' + (g.group ? '<p class="meta">' + g.group + '</p>' : '') + '<ul class="card">' + g.items.map(function (it) {
        var stock = mode === 'pick' ? it.today : it.tomorrow;
        var head = '<span class="item-name"><b>' + it.name + '</b><span>' + it.unit + '</span></span>';
        var tail;
        if (stock === 'out') tail = '<span class="stock">' + (mode === 'pick' ? '今日は<br>届けられません' : '明日は<br>届けられない見込み') + '</span>';   // 避難所がまとめて買う流れの言葉にする（UXハーネス H02）
        else if (mode === 'pick') tail = '<span class="stepper">' +
          '<button type="button" data-step="-1" data-key="' + it.key + '" aria-label="' + it.name + 'を1つ減らす"' + (S.cart[it.key] ? '' : ' aria-disabled="true"') + '><span class="ms" aria-hidden="true">remove</span></button>' +
          '<output class="num" aria-live="polite">' + S.cart[it.key] + '</output>' +
          '<button type="button" data-step="1" data-key="' + it.key + '" aria-label="' + it.name + 'を1つ増やす"' + (canAdd(it.key) ? '' : ' aria-disabled="true"') + '><span class="ms" aria-hidden="true">add</span></button></span>';
        else tail = '';
        return '<li class="item' + (stock === 'out' ? ' is-out' : '') + '">' + head + tail + '</li>';
      }).join('') + '</ul></div>';
    }).join('');
  }

  // ---------- 描画 ----------
  function render(keepCatalog) {
    var o = S.report, st = o && o.stage, open = isOpen(), picking = open && S.editing;

    // 受付の画面（受付が済むまでは、希望用品・記録・タブを出さない）
    show($('v-reg'), !!S.reg); show($('tabbar'), !S.reg);
    show($('reg-qr'), S.reg === 'qr'); show($('reg-sign'), S.reg === 'sign'); show($('reg-check'), S.reg === 'check'); show($('reg-confirm'), S.reg === 'confirm');
    show($('reg-action'), S.reg === 'sign' || S.reg === 'confirm');
    show($('sign'), S.reg === 'sign'); show($('accept'), S.reg === 'confirm');
    show($('v-need'), !S.reg && S.tab === 'need'); show($('v-log'), !S.reg && S.tab === 'log');
    document.querySelectorAll('.tabbar button').forEach(function (b) {
      var cur = b.dataset.tab === S.tab;
      if (cur) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      b.querySelector('.ms').classList.toggle('fill', cur);
    });
    $('sb-time').textContent = hhmm(S.min);

    // 締め切り（伝える締め切り＝避難所が集計して購入する時刻）
    show($('deadline-card'), open);
    $('deadline').classList.toggle('is-near', DEADLINE - S.min <= NEAR);
    $('deadline-text').innerHTML = '伝える締め切り <b>' + num(hhmm(DEADLINE)) + '</b><span class="left ja-tail">あと' + nums(left(S.min)) + '</span>';

    // 消えない案内
    var notice = null;
    // 役割を分ける（§7）：案内＝今日どうなったか（状態）。明日いつ伝えられるかは「明日のリスト」の下に1回だけ。
    // 「お声がけください」は画面の下の受付の案内に1回だけ置く
    if (!open && !o) notice = ['今日は伝えませんでした', ''];
    else if (S.lateEdit && st === 'bought') notice = ['伝え直しは間に合いませんでした', '前の内容で集計されました。'];
    show($('notice'), !!notice);
    if (notice) { $('notice-title').textContent = notice[0]; $('notice-text').innerHTML = notice[1]; show($('notice-text'), !!notice[1]); }

    // 伝えた物（締め切り後も消さない）
    show($('reported'), !!o && !S.editing);
    if (o) {
      var idx = ['sent', 'bought', 'arrived', 'received'].indexOf(st);
      // 翌朝に届いた前の日の分は、その日に伝えた物と分かるよう日付を付ける（今日の締め切りと並ぶため）
      $('o-label').textContent = o.day < S.day ? date(o.day) + 'に伝えた物' : '伝えた物';
      // 一部しか届かなかったとき：届いた物と届かなかった物を分けて見せる。受け取るのは届いた物だけ（04「受け取り」）
      var missing = (st === 'arrived' || st === 'received') && missingOf(o);
      $('o-items').innerHTML = missing ? '<span>届いた物：</span>' + nums(text(got(o))) : nums(text(o.cart));   // 見出しを別の文字ノードにする（英語の辞書で品目の並びと別に引くため）
      show($('o-missing'), !!missing);
      if (missing) $('o-missing').innerHTML = '<span>届かなかった物：</span>' + nums(text(missing));
      var again = missing ? '<span>届かなかった物は、今日の希望用品として伝え直して</span><span class="ja-tail">ください。</span>' : '';
      $('o-msg').innerHTML = { sent: '締め切りまでは内容の変更・取り消しが<span class="ja-tail">できます。</span>', bought: '明日の朝に届く予定です。届いたら<span class="ja-tail">お知らせします。</span>',
        arrived: '避難所の受付で<span class="ja-tail">受け取ってください。</span>' + again, received: '受け取りました。' + again }[st];
      document.querySelectorAll('#o-steps li').forEach(function (li, i) {
        var done = i < idx || (i === idx && st === 'received');
        li.className = done ? 'done' : i === idx ? 'now' : '';
        li.querySelector('.dot').innerHTML = done ? '<span class="ms" aria-hidden="true">check</span>' : String(i + 1);
        if (i === idx && !done) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
      });
      show($('cancel-wrap'), st === 'sent' && open);
    }

    // 台帳の記録（デモ用の操作で「台帳の記録を表示する」のときだけ見える。本人の画面には額を出さないが、台帳は公開なので審査員向けに出す）
    if (window.demoLedger) {
      var me = ME.name, mine = 'このスマホで署名', place = PLACE;
      // 鍵の保有の確認：使い捨ての文字列への署名はトランザクションではないので、台帳には何も載らない
      $('ledger-sign').innerHTML = demoLedger('使い捨ての文字列への署名は台帳に書かない（このスマホが鍵を持つことを受付端末が確かめるだけ）', []);
      $('ledger-reg').innerHTML = demoLedger('このスマホが署名する（受付の Batch のうち本人の分）', [{ txs: [
        { t: 'MPTokenAuthorize', from: me, to: '', what: '市分MPTの保有の申し込み', by: mine },
        { t: 'DelegateSet', from: me, to: place, what: 'Payment を委任（受け取りの集金）', by: mine },
        { t: 'DelegateSet', from: me, to: 'A市立第一小学校の受付端末', what: 'CredentialAccept を委任（在所の延長）', by: mine },
        { t: 'CredentialAccept', from: me, to: '', what: '所在', by: mine },
        { t: 'CredentialAccept', from: me, to: '', what: '本人確認', by: mine }] }]);
      var txs = [];
      if (o && st !== 'sent') txs.push({ t: 'EscrowFinish', from: PLACE + 'の給付用', to: me, what: DEMO.fmt(DEMO.daily) + ' 市分MPT（' + date(o.day) + 'の分）', by: '避難所が 19:00 に送る' });
      // 集金は避難所に物資が届いた時点（arrived）で送る（仕様 04「受け取り」手順4。避難所の画面と同じ）。本人が受け取るのを待たない。
      // 集めるのは届いた分の割引後の額だけ。届かなかった分は本人の残高に残る（返金は作らない）
      if (o && (st === 'arrived' || st === 'received')) txs.push({ t: 'Payment', from: me, to: place,
        what: DEMO.fmt(DEMO.load(got(o))) + ' 市分MPT（届いた分' + (o.arrived ? 'だけ' : '') + (got(o).diaper ? '。おむつは割引後' : '') + '。Memo に配達のID）', by: '避難所が委任で送る（本人の署名は要らない）' });
      $('ledger-report').innerHTML = !o ? '' : txs.length ? demoLedger('鈴木さんに関わるトランザクション', [{ txs: txs }]) : demoLedger('希望用品は台帳に書かない（避難所の api/ に送る）', []);
    }

    // 品目：今日は希望数を選ぶ／締め切り後は明日のリスト
    var tomorrow = !open;
    show($('catalog'), picking || tomorrow);
    show($('catalog-title'), tomorrow); show($('catalog-lead'), tomorrow);
    if (tomorrow) {
      $('catalog-title').textContent = '明日（' + date(S.day + 1) + '）のリスト';
      $('catalog-lead').innerHTML = '明日 ' + num('0:00') + ' から ' + num('19:00') + ' まで伝えられます。';
    }
    if (keepCatalog === true && picking) {   // 数を変えたときは一覧を作り直さず、数とボタンだけ更新する
      $('items').querySelectorAll('.stepper').forEach(function (row) {
        var minus = row.querySelector('[data-step="-1"]'), plus = row.querySelector('[data-step="1"]');
        var key = plus.dataset.key, value = String(S.cart[key]), output = row.querySelector('output');
        if (output.textContent !== value) output.textContent = value;
        setDisabled(minus, S.cart[key] === 0);
        setDisabled(plus, !canAdd(key));
      });
    } else if (picking || tomorrow) renderCatalog(tomorrow ? 'tomorrow' : 'pick');
    // 伝え直している間は、前に伝えた内容が生きていることを見せる
    // 今日伝えられる量のゲージ
    show($('allowance'), picking);
    if (picking) {
      var share = Math.min(1, DEMO.load(S.cart) / limit()), full = share >= 1;
      var meter = $('allowance-meter');
      meter.setAttribute('aria-valuenow', Math.round(share * 100));
      meter.setAttribute('aria-valuetext', full ? 'いっぱいです' : Math.round(share * 10) + '割');
      $('allowance-fill').style.width = share * 100 + '%';
      $('allowance-state').textContent = full ? 'いっぱいです' : '';
    }
    show($('current-order'), picking && !!o);
    if (picking && o) $('current-order').innerHTML = '前に伝えた内容：' + nums(text(o.cart)) + '。「この内容で伝え直す」を押すまで、<span class="ja-tail">このままです。</span>';
    show($('repeat'), picking && !o && !!S.lastCart && count(S.cart) === 0);
    $('repeat').textContent = S.lastMissing ? '届かなかった物を入れる' : '昨日と同じ内容を入れる';

    // 画面下の操作
    var n = count(S.cart);
    var primary = $('primary'), secondary = $('secondary'), summary = $('summary');
    show($('order-action'), open && (picking || st === 'sent'));
    if (picking) {
      show(summary, true);
      summary.innerHTML = n ? num(kinds(S.cart)) + '品目 · ' + num(n) + '個' : '希望用品の数を選んでください';
      primary.className = 'pill';
      primary.textContent = o ? 'この内容で伝え直す' : '避難所に伝える';
      setDisabled(primary, n === 0);
      show(secondary, !!o);
    } else if (st === 'sent') {
      show(summary, false);
      primary.className = 'pill outline'; primary.textContent = '内容を変える';   // 入口と確定（この内容で伝え直す）の動詞を分ける（H04）
      setDisabled(primary, false); show(secondary, false);
    }
    var near = picking && DEADLINE - S.min <= NEAR;
    show($('warn'), near);
    if (near) $('warn-text').textContent = o ? '締め切りが近づいています。押さないと前の内容のままです' : '締め切りが近づいています。押さないと伝わりません';

    // 記録
    var days = {};
    S.events.forEach(function (e) { (days[e.day] = days[e.day] || []).push(e); });
    $('log-list').innerHTML = Object.keys(days).sort(function (x, y) { return y - x; }).map(function (d) {
      return '<div class="day"><p class="meta">' + date(d) + '</p><ol class="card">' + days[d].slice().reverse().map(function (e) {
        return '<li class="ev"><p>' + e.title + (e.sub ? '<span class="sub">' + e.sub + '</span>' : '') + '</p><time class="num">' + e.t + '</time></li>';
      }).join('') + '</ol></div>';
    }).join('');

    // デモ用の操作：いまの場面を示す（済み＝チェック、いま＝強調）
    show($('sample-order'), S.scene === 4 && !o && count(S.cart) === 0);
    var deliveryUnavailable = !(o || S.lastCart);
    show($('delivery-help'), deliveryUnavailable);
    // 一部しか届かない場合の切り替え（2個以上伝えたときだけ。1個も届かない形は作らない）
    var basis = o ? o.cart : S.lastCart;
    show($('partial'), !deliveryUnavailable && !!basis && count(basis) >= 2);
    $('partial').setAttribute('aria-pressed', String(S.partial));
    $('partial').textContent = S.partial ? 'すべて届く場合に戻す' : '一部が届かない場合を見る';
    document.querySelectorAll('#scenes li').forEach(function (li, i) {
      var n2 = i + 1, no = li.querySelector('.no');
      li.className = n2 < S.scene ? 'done' : n2 === S.scene ? 'now' : '';
      no.innerHTML = n2 < S.scene ? '<span class="ms" aria-hidden="true">check</span>' : String(n2);
      var b = li.querySelector('button');
      b.disabled = (n2 === 6 || n2 === 7) && deliveryUnavailable;
      if (n2 === 6 || n2 === 7) { if (deliveryUnavailable) b.setAttribute('aria-describedby', 'delivery-help'); else b.removeAttribute('aria-describedby'); }
      if (n2 === S.scene) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
  }

  function toast(msg) {
    $('toast-text').textContent = msg; show($('toast'), true);
    clearTimeout(toast.h); toast.h = setTimeout(function () { show($('toast'), false); }, 2400);
  }

  // ---------- アプリ内の操作 ----------
  document.addEventListener('click', function (e) {
    var tab = e.target.closest('[data-tab]');
    if (tab) { S.tab = tab.dataset.tab; render(); return; }
    var step = e.target.closest('#items button[data-step]');
    if (step) {
      if (off(step)) { if (step.dataset.step === '1') toast(S.cart[step.dataset.key] >= MAX ? '1品目あたり ' + MAX + '個まで伝えられます' : '今日伝えられる量を超えます'); return; }
      var k = step.dataset.key;
      S.cart[k] = Math.max(0, Math.min(MAX, S.cart[k] + Number(step.dataset.step)));
      render(true); return;
    }
    var sc = e.target.closest('[data-scene]');
    if (sc) { goScene(Number(sc.dataset.scene)); return; }
    var act = e.target.closest('[data-act]');
    if (act && act.dataset.act === 'reset') { location.reload(); }
  });

  $('primary').addEventListener('click', function () {
    if (off(this)) { toast('希望用品の数を選んでください'); return; }
    if (S.editing) {
      var again = !!S.report;
      S.report = { cart: Object.assign({}, S.cart), stage: 'sent', day: S.day };
      S.editing = false;
      log({ day: S.day, t: hhmm(S.min), title: again ? '伝え直しました' : '希望用品を伝えました', sub: text(S.report.cart) });
      render(); toast(again ? '伝え直しました' : '避難所に伝えました');
    } else { S.cart = Object.assign({}, S.report.cart); S.editing = true; render(); }   // 内容を変える
  });
  // 前の日に届かなかった物があれば、それを入れる（04「受け取り」6：翌日の希望用品として伝え直す）。なければ昨日と同じ内容
  $('repeat').addEventListener('click', function () {
    var skipped = [], over = false, src = S.lastMissing || S.lastCart;
    Object.keys(src).forEach(function (k) {
      if (!src[k]) return;
      if (ITEMS[k].today === 'out') { skipped.push(ITEMS[k].name); return; }
      for (var i = 0; i < src[k]; i++) { if (canAdd(k)) S.cart[k] += 1; else { over = true; break; } }
    });
    render();
    toast(skipped.length ? skipped.join('・') + 'は今日は届けられないので入れませんでした'
      : over ? '今日伝えられる量を超えるので、一部を入れませんでした'
      : S.lastMissing ? '届かなかった物を入れました' : '昨日と同じ数を入れました');
  });
  $('secondary').addEventListener('click', function () { S.editing = false; render(); });   // 伝え直しをやめる
  // 取り消す：締め切りまでは伝え直せるので確認は挟まない。選んだ数は残す
  $('cancel-order').addEventListener('click', function () {
    log({ day: S.day, t: hhmm(S.min), title: '伝えたのを取り消しました', sub: text(S.report.cart) });
    S.cart = Object.assign({}, S.report.cart); S.report = null; S.editing = true;
    render(); toast('取り消しました');
  });

  // ---------- 場面ごとに起きること（アプリの外） ----------
  var ARRIVE = 10 * 60;   // 配達が避難所に届く時刻（購入の翌朝）
  function newDay() {
    S.day += 1;
    log({ day: S.day, t: '0:00', title: '今日の受け付けが始まりました', sub: '締め切りは 19:00 です' });
    CATALOG.forEach(function (g) { g.items.forEach(function (it) { it.today = it.tomorrow; it.tomorrow = 'ok'; }); });
  }
  function demo(act) {
    var o = S.report;
    if (act === 'close') {
      if (S.editing && o) { S.lateEdit = true; log({ day: S.day, t: '19:00', title: '伝え直しは間に合いませんでした', sub: '前の内容で集計されます' }); }
      else if (S.editing && count(S.cart) > 0 && !o) log({ day: S.day, t: '19:00', title: '選んだ物は伝わりませんでした', sub: '締め切りまでに「避難所に伝える」が押されませんでした' });
      S.min = DEADLINE; S.editing = false;
      // 発注に含めた人の給付エスクローを完了させる（EscrowFinish）。MPTは本人の残高に入る（04「19:00の発注」4）
      if (o) S.balance = DEMO.round(S.balance + DEMO.daily);
      if (o) { o.stage = 'bought'; log({ day: S.day, t: '19:00', title: '避難所がみんなの分をまとめて購入しました', sub: text(o.cart) + 'を含みます' }); }
      else log({ day: S.day, t: '19:00', title: '今日の受け付けは締め切りました', sub: '伝えた物はありませんでした' });
    } else if (act === 'arrive') {
      // 19:00 に購入した物は、翌朝 10:00 に届く（20:30 では早すぎるため）。日付が変わる
      newDay(); S.min = ARRIVE; o.stage = 'arrived';
      if (S.partial && count(o.cart) >= 2) o.arrived = shortOf(o.cart);
      // 集金：届いた分の割引後の額だけを本人の残高から集める（届かなかった分は残高に残る）
      S.balance = DEMO.round(S.balance - DEMO.load(got(o)));
      var miss = missingOf(o);
      if (miss) {
        log({ day: S.day, t: hhmm(S.min), title: '一部が避難所に届きました', sub: text(got(o)) + '。受付で受け取れます' });
        log({ day: S.day, t: hhmm(S.min), title: '届かなかった物があります', sub: text(miss) });
      } else log({ day: S.day, t: hhmm(S.min), title: '避難所に届きました', sub: text(o.cart) + '。受付で受け取れます' });
      toast(miss ? '伝えた物の一部が届きました' : '伝えた物が届きました');
    } else if (act === 'receive') {
      S.min = ARRIVE + 15; o.stage = 'received';
      log({ day: S.day, t: hhmm(S.min), title: '受け取りました', sub: text(got(o)) });
    } else if (act === 'today') {
      // 受け取ったあと、今日の希望用品を伝える。伝えていなかった日は、ここで日付が変わる（0:00）
      var moved = o && (o.stage === 'arrived' || o.stage === 'received');
      S.lastCart = o ? Object.assign({}, o.cart) : null;
      S.lastMissing = moved ? missingOf(o) : null;
      if (!moved) { newDay(); S.min = 0; } else S.min = ARRIVE + 20;
      S.report = null; S.editing = true; S.lateEdit = false; S.cart = emptyCart();
    }
  }

  // ---------- 受付 ----------
  // 仕様の順（04「受付の流れ」。2026-12-10 ユーザー判断で仕様に合わせた）：
  // 本人確認（スタッフ）→ 受付のQRを読み、このスマホの中で鍵とアドレスを作る（場面1）→ 自分のQRを見せ、
  // 受付端末の使い捨ての文字列に署名する＝鍵の保有の確認（場面2）→ 受付端末が台帳で二重受給を自動で確かめる（check）→
  // 受付のBatchの本人の分に署名する（場面3「この内容で受付する」）
  function register() {
    S.reg = null; S.min = 14 * 60 + 32; S.scene = Math.max(S.scene, 4);
    log({ day: S.day, t: '14:24', title: PLACE + 'で受付しました', sub: '希望用品は、毎日 19:00 までに伝えられます' });
  }
  var signSeq = 0;
  $('sign').addEventListener('click', function () {
    S.reg = 'check'; var my = ++signSeq; render();
    // 二重受給の確認は受付端末が台帳で行う（本人の操作はない）。デモでは少し待って受付の内容に進む
    setTimeout(function () { if (my === signSeq && S.reg === 'check') { S.reg = 'confirm'; S.min = 14 * 60 + 24; S.scene = 3; render(); } }, 1600);
  });
  // 受付が終わると「希望用品」に切り替わり、その画面が結果になるのでトーストは出さない（MySov Toast：戻った画面に結果が見えないときだけ）
  $('accept').addEventListener('click', function () { register(); render(); });

  // ---------- 場面の切り替え ----------
  // 先へ進むときは、いまの状態に続けて1場面ずつ進める（自分で選んだ内容を残す）。前に戻るときは最初からやり直す
  var SAMPLE = { water: 2, food: 2 };
  function placeDemoReport(cart) { S.cart = Object.assign(emptyCart(), cart); render(); $('primary').click(); }
  $('sample-order').addEventListener('click', function () { placeDemoReport(SAMPLE); });
  function step(n) {
    if (n === 1) { S.reg = 'qr'; S.min = 14 * 60 + 20; }
    else if (n === 2) { S.reg = 'sign'; S.min = 14 * 60 + 22; }
    else if (n === 3) { S.reg = 'confirm'; S.min = 14 * 60 + 24; }
    else if (n === 4) { if (S.reg) register(); }
    else if (n === 5) demo('close');
    else if (n === 6 && S.report) demo('arrive');
    else if (n === 7 && S.report) demo('receive');
    else if (n === 8) demo('today');
    S.scene = n;
  }
  function rebuild(n) {   // 最初から n の場面まで作り直す（伝えた内容と「一部が届かない」の選択は残す）
    var previous = S.report ? S.report.cart : S.lastCart, partial = S.partial;
    signSeq++;
    S = initial(); S.partial = partial; CATALOG_RESET();
    for (var i = 1; i <= n; i++) { step(i); if (i === 4 && n >= 5 && previous) placeDemoReport(previous); }
  }
  function goScene(n) {
    if (n === S.scene) return;
    signSeq++;
    if (n < S.scene) rebuild(n);
    else for (var j = S.scene + 1; j <= n; j++) step(j);
    S.tab = 'need';
    render();
  }
  // 一部しか届かない場合の切り替え。届いた後の場面なら、その場面を作り直す
  $('partial').addEventListener('click', function () {
    S.partial = !S.partial;
    if (S.scene >= 6) { rebuild(S.scene); S.tab = 'need'; }
    render();
  });

  S = initial();
  if (/[?&]partial=1/.test(location.search)) S.partial = true;   // ?scene=7&partial=1 で一部しか届かなかった場面を開く
  var q = /[?&]scene=(\d)/.exec(location.search);   // ?scene=3 で、その場面から開く（動画の撮影・確認用）
  var scene = q && Number(q[1]);
  if (scene >= 5 && scene <= 8) { goScene(4); placeDemoReport(SAMPLE); }
  if (scene > 1 && scene <= 8) goScene(scene); else render();
})();
