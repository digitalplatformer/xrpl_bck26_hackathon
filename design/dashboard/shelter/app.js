// 避難所ダッシュボード 改修案（shelter-v2）
// 台帳とは通信しない静的なプロトタイプ。データはすべて合成の値。
// 2026-12-04 仕様変更：在所者は希望用品と数を伝える（受益者アプリ）。集計と購入は避難所ごと。
// 言葉（UXハーネス H02・H04、2026-12-04）：在所者の行為は「希望用品を伝える」（数は「伝えた数」）。職員がスマホのない人の分を入れるのは「希望用品を入力」。
//   避難所の行為は「購入」。在所者が伝える物は「希望用品」、その数は「在所者が伝えた数」。「申告」「不足品」「注文」「足りない」は使わない。
// 支援金（市分）は個人に割り当て、本人の残高から払う。額は USD（1 MPT ＝ 1 USD、小数2桁。shelter-demo-data.js の fmt）。
// 値は3画面で共通の shelter-demo-data.js（window.shelterDemo）から読む（2026-12-10 spec/layers に合わせた）
(function () {
  var D = window.shelterDemo;
  var SHELTER = D.shelters[0];   // この画面は A市立第一小学校（S01）
  var DEADLINE = 19 * 60, MAX = 9;
  var STAFF_ID = 'ST-01';        // この端末を使う代表者（行政職員）のID。代理入力の記録に付ける（04「希望用品の申告」）
  // 子ども基金：おむつ（diaper）の代金 × 割引率を基金が負担する。避難所ごとの基金分の枠の中だけ（spec/layers/04-shelter.md「割引のルール」）。
  // 枠は在所者数 × 1人あたり fundPerPerson を市町村が配り、減ったら補充する（08・Q22）。画面には出さない（2026-12-07 ユーザー指示。台帳の記録の Memo には出る）
  var FUND_INIT = function (n) { return n * D.fundPerPerson; };
  var EXTEND_TO = '12月10日';   // 延長したときの新しい期限（デモの値）
  // 場面1・2は12月3日（木）、場面3は翌朝の12月4日（金）10:00。19:00 に購入した物は翌朝 10:00 に届く（20:30 では早すぎるため）
  var DAYS = { 3: ['12月3日', '木'], 4: ['12月4日', '金'] }, ARRIVE = 10 * 60;
  // 12月4日 10:00 の時点ですでに伝えている人（スマホの鈴木さんだけ。昨日と同じ数）。ほかのスマホの人とカードの人はまだ。
  // 共通の shelter-demo-data.js（市町村・受益者アプリも読む）は変えず、ここで翌日の状態を作る
  var ORDERS_DAY2 = { p1: { water: 2, food: 2 } };

  // 品目と値段（受益者アプリと同じ仮の値。USD）
  var ITEMS = D.items;
  // 業者ごとの扱い品目（在庫のある品目だけ割り振る）
  var VENDORS = [   // どちらの事業者も3品目すべてを扱う（04）
    { id: 'X', name: '事業者X', has: ['water', 'food', 'diaper'] },
    { id: 'Y', name: '事業者Y', has: ['water', 'food', 'diaper'] }
  ];

  // 受け取りの履歴に、デモを始める前の日の受け取りを置く（2026-12-07 ユーザー指示「押さなくても過去の日の履歴が出ているべき」）。
  // 市町村の画面は「初回の注文 12月3日」なので食い違うが、避難所のデモの自然さを優先した（ユーザー判断）。
  // payers は集金した在所者（この避難所 S01 の人だけ。12月3日に受け付けた鈴木さんは含めない）。id は配達ID（購入日＋連番）
  var PAST = [
    { id: 'D-1202-1', date: '12月3日', at: '10:00', vendor: '事業者X', items: { water: 2, food: 2, diaper: 1 }, payers: ['佐藤 一郎', '高橋 さち', '田中 まさる'] },
    { id: 'D-1202-2', date: '12月3日', at: '10:00', vendor: '事業者Y', items: { water: 1, food: 2, diaper: 1 }, payers: ['高橋 さち', '田中 まさる'] },
    { id: 'D-1201-1', date: '12月2日', at: '10:00', vendor: '事業者X', items: { water: 3, food: 3, diaper: 2 }, payers: ['佐藤 一郎', '高橋 さち', '田中 まさる'] }
  ];
  var $ = function (id) { return document.getElementById(id); };
  var S;
  function escapeText(value) {
    return value.replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function initial() {
    var people = D.initialPeople().filter(function (p) { return p.shelter === SHELTER.id; });   // この避難所の在所者だけ（p1〜p4）
    return {
      view: 'today', min: 14 * 60 + 32, selected: null, editingPerson: false, closed: false, arrived: false,
      people: people,
      draft: {},          // 代わりに入力している数（選んだ人ごと）
      buy: null,          // 購入する数（品目ごと）。null のあいだは希望数と同じ
      deliveries: [],     // { vendor, items, received }
      given: {},          // 配布済み（人ごと）
      extended: {},       // 在所を延長した人（その日に延長した人だけ）
      fundBase: FUND_INIT(people.length),   // 基金分の枠のうち、この日の購入で使える分（在所者数 × 1人あたり。市町村が配る。08）
      confirmed: null,    // 職員が「この数で決定」を押したときの購入する数（品目ごと）。数が変わったら決定を外す
      prev: null,         // 場面3：12月3日の購入（届いた配達・配布はこちらで計算する）{ people, buy, fundBase, fundUse }
      reg: null           // 受付の段階 1〜4
    };
  }

  // ---------- 小さな道具 ----------
  function num(v) { return '<span class="num">' + v + '</span>'; }
  function hhmm(m) { return Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2); }
  function left(m) { var d = DEADLINE - m, h = Math.floor(d / 60), mm = d % 60; return (h ? num(h) + '時間' : '') + (mm || !h ? num(mm) + '分' : ''); }
  function total(o) { return Object.keys(o || {}).reduce(function (s, k) { return s + o[k] * ITEMS[k][1]; }, 0); }
  var fmt = D.fmt, round = D.round;   // 額は USD の小数2桁（AssetScale 2）
  // 額は「1.00 USD」の形で示す（MPT 1 = 1 USD。3画面で同じ書き方）
  function usd(v) { return '<span class="num">' + fmt(v) + '</span> USD'; }
  function count(o) { return Object.keys(o || {}).reduce(function (s, k) { return s + o[k]; }, 0); }
  function text(o) {   // 品目ごとに改行させない。読点は前の品目のまとまりに入れ、行頭に「、」が来ないようにする（禁則）
    var ks = Object.keys(o).filter(function (k) { return o[k]; });
    return ks.map(function (k, i) { return '<span class="ja-tail">' + ITEMS[k][0] + ' ×' + num(o[k]) + (i < ks.length - 1 ? '、' : '') + '</span>'; }).join('');
  }
  // 画面に出る在所者の名前には、どこでも「さん」を付ける（2026-12-04 ユーザー指摘）
  function san(p) { return p.name + ' さん'; }
  function person(id) { return S.people.filter(function (p) { return p.id === id; })[0]; }
  function setDisabled(el, off) { if (off) el.setAttribute('aria-disabled', 'true'); else el.removeAttribute('aria-disabled'); }
  function off(el) { return el.getAttribute('aria-disabled') === 'true'; }
  function toast(msg, ms) { var t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(function () { t.hidden = true; }, ms || 2400); }
  function refocus(sel) { var el = document.querySelector(sel); if (el) el.focus(); }
  function day() { return S.arrived ? 4 : 3; }
  function today() { return DAYS[day()][0]; }
  // 在所の期限：期限の日いっぱいまで有効（04。給付エスクローの CancelAfter はその日の終わり＋猶予）。12月3日までの人は、12月4日の朝には切れている
  function dueToday(p) { return p.until === today(); }
  function expired(p) { return S.arrived && p.until === '12月3日'; }
  // 場面3の受け取り・配布は、前の日（12月3日 19:00）に購入した分で計算する。ほかの画面（希望用品・名簿）は12月4日の分
  function onPrev(fn) {
    if (!S.prev) return fn();
    var sp = S.people, sb = S.buy, sf = S.fundBase;
    S.people = S.prev.people; S.buy = S.prev.buy; S.fundBase = S.prev.fundBase;
    try { return fn(); } finally { S.people = sp; S.buy = sb; S.fundBase = sf; }
  }
  // 誰が伝えたか。代理入力には代表者のIDを付けて避難所の端末に残す（04「希望用品の申告」）
  function recordBy(p) { return p.byStaff ? '職員が聞き取って入力（代表者ID ' + (p.staffId || STAFF_ID) + '）' : '本人がスマホで伝えた'; }
  // 過ごす場所：在宅避難・車中泊の人も同じ受付で所在の Credential を出し、この避難所の発注に含める（04「受付」）
  function locOf(home) { return 'FLOOD26:LOC:' + SHELTER.id + (home ? '-HOME' : ''); }
  function stayLabel(p) { return p.home ? '在宅避難・車中泊' : '避難所の中'; }
  function howLabel(p) { return p.how === 'phone' ? '<span class="tag"><span class="ms" aria-hidden="true">smartphone</span>本人のスマホ</span>' : '<span class="tag"><span class="ms" aria-hidden="true">badge</span>受付用のカード</span>'; }

  // 購入の行ごとの基金の負担（おむつの行の代金 × 割引率。基金分の枠を超えない。枠が足りなければ枠の分だけ。04「割引のルール」）
  function rowFund(qty) {
    var left4 = S.fundBase, res = {};
    Object.keys(qty).forEach(function (k) { if (D.fundItems[k] && qty[k]) { var f = round(Math.min(qty[k] * ITEMS[k][1] * D.fundRate, Math.max(0, left4))); res[k] = f; left4 -= f; } });
    return res;
  }
  // 1個あたりの基金の負担。割引は品目に付くので、その行に申告した全員に同じ率で効く（04「負担の割り振り」）。
  // 枠が足りないときは、効く分だけを数量の比で分ける（＝1個あたりの額が全員同じ）。受付順では分けない
  function unitFund(qty) { var rf = rowFund(qty), u = {}; Object.keys(rf).forEach(function (k) { u[k] = rf[k] / qty[k]; }); return u; }
  function fundOf(o, uf) { return round(Object.keys(o || {}).reduce(function (s, k) { return s + (o[k] || 0) * (uf[k] || 0); }, 0)); }
  // 発注に含める人と、各人の基金の負担（04「19:00の発注」3）。払えるかどうかは本人が今使える市分（前日までの残高＋今日の給付。D.available）で決める。
  // 払えない人を外すと行の数が減って1個あたりの割引が増えるので、外す人がいなくなるまで繰り返す
  function plan() {
    var inc = S.people.filter(function (p) { return count(p.order); }), uf = {};
    for (var guard = 0; guard < 10; guard++) {
      var qty = {};
      inc.forEach(function (p) { Object.keys(p.order).forEach(function (k) { qty[k] = (qty[k] || 0) + p.order[k]; }); });
      uf = unitFund(qty);
      var next = inc.filter(function (p) { return round(total(p.order) - fundOf(p.order, uf)) <= D.available(p); });
      if (next.length === inc.length) break;
      inc = next;
    }
    var fund = {};
    S.people.forEach(function (p) { fund[p.id] = fundOf(p.order, uf); });
    return { fund: fund, uf: uf, inc: inc };
  }
  // 本人の負担（割引のあと）。本人の市分で払えない人の申告は、まるごと発注に含めない（04「19:00の発注」3）
  function selfCost(p, pl) { return round(total(p.order) - (pl || plan()).fund[p.id]); }
  function payable(p, pl) { return (pl || plan()).inc.indexOf(p) >= 0; }
  function fit(p, pl) { return payable(p, pl) ? { inc: Object.assign({}, p.order), out: {} } : { inc: {}, out: Object.assign({}, p.order || {}) }; }
  // 品目ごとの合計（在所者が伝えた数）
  function sumItems() {
    var t = {};
    S.people.forEach(function (p) { Object.keys(p.order || {}).forEach(function (k) { t[k] = (t[k] || 0) + p.order[k]; }); });
    return t;
  }
  // 品目ごとの合計（1人ずつの支援金に収まる分）
  function sumFit() {
    var t = {};
    var pl = plan();
    S.people.forEach(function (p) { var f = fit(p, pl).inc; Object.keys(f).forEach(function (k) { t[k] = (t[k] || 0) + f[k]; }); });
    return t;
  }
  // 業者への割り振り（04）：在庫のある業者（2者）で等分し、端数は交互に回す。
  // 職員は振り分けない。プログラムが決める
  function allocate(items) {
    var res = {}, turn = 0;
    VENDORS.forEach(function (v) { res[v.id] = {}; });
    Object.keys(items).forEach(function (k) {
      var vs = VENDORS.filter(function (x) { return x.has.indexOf(k) >= 0; }), n = items[k];
      if (!vs.length || !n) return;
      var base = Math.floor(n / vs.length), rest = n % vs.length;
      vs.forEach(function (v) { if (base) res[v.id][k] = base; });
      for (var r = 0; r < rest; r++) { var v = vs[turn % vs.length]; res[v.id][k] = (res[v.id][k] || 0) + 1; turn++; }
    });
    return res;
  }

  // 購入する数：職員が決めていなければ、発注に含める人の申告の合計（初めは希望数と同じ。04）
  function buyQty() {
    var need = sumFit(), b = {};
    Object.keys(need).forEach(function (k) { b[k] = S.buy && k in S.buy ? Math.min(S.buy[k], need[k]) : need[k]; });
    return b;
  }
  // 買えた物を、伝えた順に在所者へ割り当てる。買えなかった分も返す
  function shares() {
    var left2 = Object.assign({}, buyQty()), res = {}, pl0 = plan();
    S.people.forEach(function (p) {
      if (!p.order) return;
      var got = {}, short = {};
      var f = fit(p, pl0).inc;
      Object.keys(p.order).forEach(function (k) { var g = Math.min(f[k] || 0, left2[k] || 0); if (g) got[k] = g; left2[k] = (left2[k] || 0) - g; if (p.order[k] - g) short[k] = p.order[k] - g; });
      res[p.id] = { got: got, short: short };
    });
    return res;
  }


  // 受け取り：品目ごとの届いた数（「数が違う」を選んだ品目は入れた数、それ以外は届く予定の数）
  function gotQty(d, k) { return d.diff && k in d.diff ? d.diff[k] : d.items[k]; }
  // 配る：受け取った物を、伝えた順に割り当てる。その人の物が受け取り済みの在庫でまかなえれば渡せる。
  // まかなえない人は、足りない品目を運んでくる（まだ受け取っていない）業者の名前を理由にする。
  // すべて受け取ったあとに足りない分（数が違った分）は「届かなかった分」として出す
  function handout() {
    var plan = shares(), stock = {}, res = {};
    S.deliveries.forEach(function (d) { if (d.received) Object.keys(d.items).forEach(function (k) { stock[k] = (stock[k] || 0) + gotQty(d, k); }); });
    S.people.forEach(function (p) {
      if (!plan[p.id]) return;
      var g = plan[p.id].got, r = { got: g, short: plan[p.id].short, lost: {}, ready: false, wait: [] };
      if (S.arrived) {
        var missing = Object.keys(g).filter(function (k) { return (stock[k] || 0) < g[k]; });
        // まだ届く配達に入っている品目は待つ。どの配達にも入っていない品目（数が違って届かなかった分）は、待っても来ないので届かなかった分にする
        r.wait = S.deliveries.filter(function (d) { return !d.received && missing.some(function (k) { return k in d.items; }); }).map(function (d) { return d.vendor; });
        if (!r.wait.length) {
          var got2 = {}; Object.keys(g).forEach(function (k) { var n = Math.min(g[k], Math.max(0, stock[k] || 0)); if (n) got2[k] = n; if (g[k] - n) r.lost[k] = g[k] - n; });
          r.got = got2; r.ready = true;
          Object.keys(got2).forEach(function (k) { stock[k] -= got2[k]; });
        }
      }
      res[p.id] = r;
    });
    return res;
  }

  // 1日に伝えられる量：本人が今使える市分（前日までの残高＋今日の給付。D.available）で払える分まで（受益者アプリと同じ規則。shelter-demo-data.js）
  function canAddTo(p, d, k) { var c = Object.assign({}, d); c[k] = (c[k] || 0) + 1; return (d[k] || 0) < MAX && D.load(c) <= D.available(p); }
  // ---------- 台帳の記録（「台帳の記録を表示する」のときだけ出す。shared/ledger.js） ----------
  var ACC = { idBridge: 'IDブリッジ', issuer: '市の発行用', grant: 'A市立第一小学校の給付用', shelter: 'A市立第一小学校', terminal: 'A市立第一小学校の受付端末' };
  function ledger(title, groups) { return window.demoLedger ? window.demoLedger(title, groups) : ''; }
  // 既存の表の行に足す「台帳の記録」の列（shared/ledger.js）。表があるところは箱ではなく列で出す（2026-12-07 ユーザー指摘）
  function lgTd(txs, extra) { return window.demoTxCell ? '<td class="lg"' + (extra || '') + '>' + (window.demoTxCell(txs) || '—') + '</td>' : ''; }
  function orderTx(p) { return { t: 'EscrowFinish', from: ACC.grant, to: p.name, by: S.closed ? '19:00 に避難所が送った' : '19:00 に避難所が送る' }; }
  function sig(phone) { return phone ? '本人のスマホで署名' : '受益者アプリが署名'; }   // アプリを持たない人は、受益者アプリのサーバーが鍵を預かって署名する（04）
  // 配達ごとに、どの人の物がいくつ入っているか（受付順に割り当てる。前の配達で割り当てた分は引く）
  function deliveryPayers(i) {
    var plan = shares(), left = {}, res = {};
    S.people.forEach(function (p) { if (plan[p.id]) left[p.id] = Object.assign({}, plan[p.id].got); });
    for (var j = 0; j <= i; j++) {
      var d = S.deliveries[j], out = {};
      Object.keys(d.items).forEach(function (k) {
        var n = gotQty(d, k);
        S.people.forEach(function (p) {
          if (!left[p.id] || !left[p.id][k] || !n) return;
          var g = Math.min(n, left[p.id][k]); left[p.id][k] -= g; n -= g; (out[p.id] = out[p.id] || {})[k] = g;
        });
      });
      res = out;
    }
    return res;
  }
  var PURCHASE_ID = 'P-' + SHELTER.id + '-1203';   // 12月3日 19:00 の購入のID（基金分の Payment の Memo に書く）
  var BATCH_MAX = 8;   // Batch の内側の上限
  function chunks(a, n) { var r = []; for (var i = 0; i < a.length; i += n) r.push(a.slice(i, i + n)); return r; }
  // 納品の記録の Memo：品目・数量・分類のコード（06）
  function codes(o) { return Object.keys(o).filter(function (k) { return o[k]; }).map(function (k) { return ITEMS[k][0] + ' ' + k + ' ×' + o[k]; }).join('、'); }
  // 受け取ったときに台帳に書く取引：在所者ごとの集金（委任。配達ごとの Batch）と、事業者との交換の Batch（04「受け取り」）。
  // 本人の負担は、届いた分の代金から基金の負担を引いた額。基金の負担は購入の行の1個あたりの額（全員同じ率。unitFund）× 届いた数
  function deliveryTxs(i, done) {
    var d = S.deliveries[i], payers = deliveryPayers(i), uf = unitFund(buyQty()), fund = 0, city = 0, lineFund = {}, amounts = {}, id = 'D-1203-' + (i + 1), got = {};
    Object.keys(d.items).forEach(function (k) { if (gotQty(d, k)) got[k] = gotQty(d, k); });
    var collect = S.people.filter(function (p) { return payers[p.id]; }).map(function (p) {
      var a = 0;
      Object.keys(payers[p.id]).forEach(function (k) {
        var n = payers[p.id][k], f = round(n * (uf[k] || 0));
        a += n * ITEMS[k][1] - f;
        if (f) { lineFund[k] = round((lineFund[k] || 0) + f); fund += f; }
      });
      a = round(a); city += a; amounts[p.id] = a;
      return { t: 'Payment', from: p.name, to: ACC.shelter, what: fmt(a) + ' 市分MPT', by: (done ? '避難所が委任で送った' : '避難所が委任で送る') + '。Memo：配達ID ' + id };
    });
    var swap = [{ t: 'Payment', from: ACC.shelter, to: d.vendor, what: fmt(city) + ' 市分MPT', by: '在所者から集めた分。Memo：配達ID ' + id }];
    if (fund) swap.push({ t: 'Payment', from: ACC.shelter, to: d.vendor, what: fmt(fund) + ' 基金分MPT',
      by: 'Memo：購入ID ' + PURCHASE_ID + '、' + Object.keys(lineFund).map(function (k) { return k + ' の行の基金の負担 ' + fmt(lineFund[k]); }).join('、') });
    swap.push({ t: 'Payment', from: d.vendor, to: ACC.shelter, what: '1 drop XRP', by: '納品の記録。Memo：配達ID ' + id + '、避難所ID ' + SHELTER.id + '、' + codes(got) });   // 換金の倍率はこの避難所IDで決まる（03・06）
    return { id: id, collect: collectGroups(collect, id), swap: swap, amounts: amounts };
  }
  // 集金の Payment は配達ごとに Batch にまとめる。内側の上限8件を超えたら複数の Batch に分ける（04「受け取り」4）
  function collectGroups(txs, id) {
    var cs = chunks(txs, BATCH_MAX);
    return cs.map(function (c, j) { return { label: '集金の Batch' + (cs.length > 1 ? ' ' + (j + 1) + '/' + cs.length : '') + '（配達ID ' + id + '・' + c.length + '件）', txs: c }; });
  }
  function deliveryLedger(i, done) {
    var d = S.deliveries[i], x = deliveryTxs(i, done);
    return ledger((done ? today() + ' ' + d.at + ' の受け取りで送った' : '受け取ると送る') + '（配達ID ' + x.id + '）', x.collect.concat([
      { label: '交換の Batch：避難所と事業者の両方が署名（ALLORNOTHING）', txs: x.swap }
    ]));
  }

  // 希望用品の入力フォーム（在所者の詳細だけで使う）
  function intakeForm(p) {
    var d = S.draft[p.id] || (S.draft[p.id] = Object.assign({}, p.order || {}));
    var load = D.load(d), cap = D.available(p);   // 本人が今使える市分（前日までの残高＋今日の給付）
    return '<div class="intake-form" data-who="' + p.id + '"><ul class="steps-list">' +
      Object.keys(ITEMS).map(function (k) {
        var n = d[k] || 0;
        return '<li><span class="name">' + ITEMS[k][0] + '</span><span class="stepper">' +
          '<button type="button" data-step="-1" data-key="' + k + '" aria-label="' + ITEMS[k][0] + 'を1つ減らす"' + (n ? '' : ' aria-disabled="true"') + '><span class="ms" aria-hidden="true">remove</span></button>' +
          '<output class="num">' + n + '</output>' +
          '<button type="button" data-step="1" data-key="' + k + '" aria-label="' + ITEMS[k][0] + 'を1つ増やす"' + (canAddTo(p, d, k) ? '' : ' aria-disabled="true"') + '><span class="ms" aria-hidden="true">add</span></button></span></li>';
      }).join('') + '</ul>' +
      '<div class="allowance"><p class="allowance-head"><span id="allowance-' + p.id + '">今日伝えられる量</span><span class="state">' + (load >= cap ? 'いっぱいです' : '') + '</span></p>' +
      '<div class="allowance-bar" role="meter" aria-labelledby="allowance-' + p.id + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(Math.min(1, load / cap) * 100) + '"><i style="width:' + Math.min(100, load / cap * 100) + '%"></i></div></div>' +
      '<div class="entry-actions"><span class="sum-line">合計 <b class="num">' + count(d) + '</b> 個</span>' +
      '<button type="button" class="cancel-entry" data-cancel-edit="' + p.id + '"><span aria-hidden="true">×</span> ' + (p.order ? '変更を取り消す' : '入力をやめる') + '</button>' +   // まだ入れていない人でも、入力を始めたらやめられる（H03）
      '<button type="button" class="pill small" id="save-draft" data-save="' + p.id + '"' + (count(d) ? '' : ' aria-disabled="true"') + '>入力内容を保存</button></div>' +
      '<p class="ledger">台帳には書きません（避難所の端末に、本人の希望用品として代表者ID ' + STAFF_ID + ' を付けて記録）。</p></div>';
  }

  // ---------- 描画 ----------
  function render() {
    if (S.confirmed && JSON.stringify(S.confirmed) !== JSON.stringify(buyQty())) S.confirmed = null;   // 決定のあとに希望用品や数が変わったら、決定し直す
    // ナビ
    $('side-date').hidden = S.view === 'today';
    // 見出しとサイドの日付は場面の日付（場面3は翌朝の12月4日（金））
    $('today-title').innerHTML = num(DAYS[day()][0]) + '<small class="wday">（' + DAYS[day()][1] + '）</small>';
    $('side-date').innerHTML = ' ・ ' + num(DAYS[day()][0]) + '（' + DAYS[day()][1] + '）';
    ['today', 'people', 'orders', 'deliveries'].forEach(function (v) { $('v-' + v).hidden = S.view !== v; });
    document.querySelectorAll('.nav button').forEach(function (b) {
      if (b.dataset.view === S.view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    // 狭い幅のナビの開閉ボタン：いまの画面の名前を添え、描き直すたびに閉じる（市町村の画面と同じ）
    $('menu-toggle').textContent = 'メニュー・' + { today: 'ホーム', people: '在所者', orders: '希望用品', deliveries: '受け取り・配布' }[S.view];
    $('menu-toggle').setAttribute('aria-expanded', 'false');
    syncUrl();
    $('nav-people').textContent = S.people.length;

    var ordered = S.people.filter(function (p) { return p.order; });
    var notYet = S.people.filter(function (p) { return !p.order; });
    // 購入した分（受け取り・配布の対象）。場面2はこの日の購入、場面3は前の日（12月3日）の購入
    var bought = S.closed || S.arrived;
    var delivered = onPrev(function () { return S.people.filter(function (p) { return p.order; }); });
    var batch = DAYS[3][0] + 'の購入分';

    // ホーム：1日の流れ（「希望用品」の画面のカードと同じ書き方。1日の流れの順）
    var toldN = ordered.length, peopleN = S.people.length;
    $('h-told').innerHTML = '<span class="num">' + toldN + '</span><span class="of">/ ' + peopleN + '人</span>';
    $('h-told-meter').firstChild.style.width = (peopleN ? toldN / peopleN * 100 : 0) + '%';
    $('h-told-sub').textContent = notYet.length ? (S.closed ? '伝えなかった人 ' + notYet.length + '人' : 'まだの人 ' + notYet.length + '人') : '全員が伝えました';
    $('h-deadline-label').textContent = S.closed ? '購入した時刻' : '締め切りまで';
    $('h-deadline').innerHTML = S.closed ? '<span class="num">19:00</span>' : left(S.min);
    $('h-deadline-sub').textContent = S.closed ? 'まとめて購入しました' : '19:00 に購入します';
    var recvN = S.deliveries.filter(function (d) { return d.received; }).length;
    // 配達は業者ごとに届く。「件」では何の数か分からないので、業者の数と、まだ受け取っていない業者の名前で示す（2026-12-07 ユーザー指摘）。
    // 届く前（場面1・2）は、届く時刻を大きな数にする
    var waitV = S.deliveries.filter(function (d) { return !d.received; }).map(function (d) { return d.vendor; });
    $('h-deliv').innerHTML = S.arrived ? '<span class="num">' + recvN + '</span><span class="of">/ ' + S.deliveries.length + '社</span>' : '<span class="num">' + hhmm(ARRIVE) + '</span>';
    $('h-deliv-sub').textContent = !S.arrived ? (S.closed ? '明日届きます' : '購入の翌朝に届きます') : (waitV.length ? 'まだ：' + waitV.join('・') : 'すべて受け取りました') + '（' + batch + '）';

    // 今日：次にやること（状態から作る）
    var cardNotYet = notYet.filter(function (p) { return p.how === 'card' && !expired(p); });   // 在所の期限が切れた人は、延長してから聞き取る
    var todos = [];
    // 受け取り・配布。場面3（翌朝 10:00）は、届いた配達をいま確かめるので先頭に置く
    function deliveryTodos() {
      var waiting = S.deliveries.filter(function (d) { return !d.received; }).length;
      if (!S.arrived) { todos.push({ done: false, title: '明日 ' + hhmm(ARRIVE) + ' に、業者から配達が届きます', sub: '', go: null, btn: '' }); return; }
      todos.push({ done: !waiting, title: waiting ? batch + 'を確かめて受け取る' : batch + 'を受け取りました', sub: '', go: ['deliveries'], btn: '受け取りへ' });
      var hoT = onPrev(handout), readyN = delivered.filter(function (p) { return hoT[p.id] && hoT[p.id].ready && !S.given[p.id]; }).length;
      if (!waiting || readyN) {   // 全配達を待たず、物がそろった人がいれば配る（2026-12-04）
        var rest = waiting ? readyN : delivered.filter(function (p) { return !S.given[p.id]; }).length;
        todos.push({ done: !rest, title: waiting ? '物がそろった人に配る（' + rest + '人）' : rest ? '在所者に配る（残り ' + rest + '人）' : '全員に配りました', sub: '', go: ['deliveries'], btn: '配布へ' });
      }
    }
    if (S.arrived) deliveryTodos();
    if (!S.closed) todos.push({ done: !cardNotYet.length, title: cardNotYet.length ? 'スマホのない人に、希望用品を聞いて入力する' : 'スマホのない人の分は入力済みです',
      sub: cardNotYet.length ? cardNotYet.map(san).join('、') + '（' + cardNotYet.length + '人）' : '', go: cardNotYet.length ? ['people', cardNotYet[0].id, 'edit'] : null, btn: '希望用品を入力' });
    // 在所の延長：期限が今日の人だけ。期限が切れた人（場面3で、前の日に延長しなかった人）は名簿の「期限切れ」で示し、ここには出さない（2026-12-07 ユーザー指示）
    var expiring = S.people.filter(dueToday);
    var extendedP = S.people.filter(function (p) { return S.extended[p.id]; });
    if (expiring.length || extendedP.length) todos.push({ done: !expiring.length, title: !expiring.length ? '在所を延長しました' : '在所の期限が今日までの人の在所を確かめて、延長する', sub: (expiring.length ? expiring : extendedP).map(san).join('、'), go: expiring.length ? ['people', expiring[0].id, 'extension'] : null, btn: '在所を延長する' });
    todos.push({ done: S.closed || !!S.confirmed, title: S.closed ? '19:00 に、まとめて購入しました' : S.confirmed ? '購入する数を決定しました' : '購入する数を確かめて、決定する', sub: !S.closed && S.confirmed ? '19:00 にこの数で購入します' : '', go: ['orders'], btn: '希望用品を見る' });
    if (S.closed) deliveryTodos();
    $('todo').innerHTML = todos.map(function (t, i) {
      return '<li class="' + (t.done ? 'is-done' : '') + '">' + (t.done ? '<span class="ms done-icon" aria-label="済み">check_circle</span>' : '') +
        '<span class="what"><b>' + t.title + '</b>' + (t.sub ? '<span>' + escapeText(t.sub) + '</span>' : '') + '</span>' +
        (t.go && !t.done ? '<button type="button" class="pill outline small" data-todo="' + i + '">' + t.btn + '</button>' : '') + '</li>';
    }).join('');
    render.todos = todos;

    // 在所者：一覧
    var needsContact = [], unreported = [], recorded = [], plRoster = plan();
    S.people.forEach(function (p) {
      var intake = !S.closed && cardNotYet.includes(p);
      var extension = expiring.includes(p);
      var actions = [];
      if (intake) actions.push('<button type="button" class="pill outline intake-button" data-intake="' + p.id + '">' + '希望用品を入力' + '</button>');
      if (extension) actions.push('<button type="button" class="pill outline" data-extension="' + p.id + '">在所を延長する</button>');
      // 誰が・何を が読めるように主語を書く（2026-12-04 ユーザー指摘「伝えていない？誰が？何を？」）。目的語は列見出し「今日の希望用品」
      var record = p.how === 'card' ? (count(S.draft[p.id] || {}) ? '職員が聞き取りの途中' : '職員がまだ聞き取っていない') : '本人がまだ伝えていない';
      // 列は「今日の希望用品」なので、伝えた人は品目そのものを出す（状態だけにしない。UXハーネス H02）
      if (p.order) record = text(p.order) + '<small class="muted record-by">' + recordBy(p) + '</small>';
      var until = expired(p) ? '<b>' + p.until + '（期限切れ）</b>' : dueToday(p) ? '<b>' + p.until + '（今日まで）</b>' : p.until;
      var rows = p.order ? recorded : unreported;
      if (actions.length) rows = needsContact;
      // 列の順は3つの表で同じ（名前｜在所の期限｜今日の希望用品｜職員がすること）。幅も同じにして、表をまたいで列の左端をそろえる（2026-12-04 ユーザー指摘「表の頭がそろっていない」）
      rows.push('<tr data-person="' + p.id + '"><td><button type="button" class="person-name" aria-controls="person">' + escapeText(san(p)) + '</button>' + (p.home ? '<small class="muted record-by">在宅避難・車中泊</small>' : '') + '</td>' +
        '<td>' + until + '</td><td>' + record + '</td>' +
        (actions.length ? '<td class="act"><div class="roster-actions">' + actions.join('') + '</div></td>' : '') +
        lgTd(payable(p, plRoster) ? [orderTx(p)] : []) + '</tr>');
    });
    // 見出しの印で、3つのまとまりの違いを示す（2026-12-08 ユーザー指摘「3つが同じに見える」）。
    // ！＝職員がすること、時計＝本人が伝えるのを待っている、チェック＝済み（ホームの「次にやること」の済みと同じ印。原則 §1・§8）
    var MARK = { task: 'error', wait: 'schedule', done: 'check_circle', missed: 'remove_circle' };   // missed＝締め切りまでに伝えなかった（済みではないので緑のチェックにしない）
    function rosterGroup(title, rows, showAction, kind, note) {
      if (!rows.length) return '';
      return '<section class="section roster-group is-' + kind + '"><div class="section-head"><h2><span class="ms group-mark" aria-hidden="true">' + MARK[kind] + '</span>' + title + ' <small>' + rows.length + '人</small></h2>' + (note ? '<p>' + note + '</p>' : '') + '</div>' +
        '<div class="table-wrap"><table class="roster" aria-label="' + title + '"><colgroup><col class="c-name"><col class="c-until"><col>' + (showAction ? '<col class="c-act">' : '') + '<col class="c-lg"></colgroup>' +
        '<thead><tr><th scope="col">名前</th><th scope="col">在所の期限</th><th scope="col">今日の希望用品</th>' +
        (showAction ? '<th scope="col" class="act">職員がすること</th>' : '') + (window.demoTxCell ? '<th scope="col" class="lg">' + window.demoLedgerHead + '</th>' : '') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div></section>';
    }
    $('people-list').innerHTML = rosterGroup('聞き取り・在所の延長が必要', needsContact, true, 'task') +
      rosterGroup(S.closed ? '締め切りまでに希望用品を伝えなかった人' : '希望用品をまだ伝えていない人', unreported, false, S.closed ? 'missed' : 'wait', S.closed ? 'この人たちの分は購入していません' : '') +
      rosterGroup('希望用品を伝えた人', recorded, false, 'done');

    // 在所者：詳細（選んだ人に属する）
    var p = person(S.selected);
    $('people-count').innerHTML = '<span class="num">' + S.people.length + '</span>人';
    $('people-list').hidden = !!p;
    $('person').hidden = !p;
    $('back-people').hidden = !p;
    $('people-head').hidden = !!p;   // 詳細では、ページの見出しはその人の名前（「在所者 6人」は一覧の見出し）
    if (p) {
      // 在所者の詳細：その人のページ。見出し＝名前、その下に本人を見分ける情報。続いて、職員がすることのある節から並べる（2026-12-04 ユーザー指摘「詳細がひどい」）
      var lapse = expired(p), due = dueToday(p) || lapse;
      var html = '<header class="person-head"><h1 id="person-title" tabindex="-1">' + escapeText(san(p)) + '</h1>' +
        '<dl class="person-facts"><div><dt>生年月日</dt><dd>' + p.birth + '</dd></div><div><dt>受け取り方</dt><dd>' + howLabel(p) + '</dd></div><div><dt>過ごす場所</dt><dd>' + stayLabel(p) + '</dd></div>' +
        '<div><dt>在所の期限</dt><dd>' + (due ? '<b>' + p.until + (lapse ? '（期限切れ）' : '（今日まで）') + '</b>' : p.until) + '</dd></div></dl></header>';
      // 在所の延長は、職員が在所を確かめてこの画面から行う。本人の署名は要らない（04「在所の延長」）
      // 期限が切れた人も同じ手順で延長できる（古い所在を CredentialDelete してから作り直す。04「在所の延長」）
      if (due) html += '<section class="section" aria-labelledby="due-title"><div class="section-head"><h2 id="due-title">' + (lapse ? '在所の期限が切れています' : '在所の期限が今日までです') + '</h2></div><div class="card person-card">' +
        '<p>' + (lapse ? '期限が切れたため、今日の支援金が届いていません。' : '期限が切れると、支援金が届かなくなります。') + '</p>' +
        '<div class="due-actions"><button type="button" class="pill small" data-extend="' + p.id + '">在所を延長する（' + EXTEND_TO + 'まで）</button></div>' +
        ledger('在所の延長（本人の署名は要らない）', [{ txs: [
          { t: 'CredentialDelete', from: ACC.issuer, to: p.name, what: '古い所在', by: '受付端末が委任で送る' },
          { t: 'CredentialCreate', from: ACC.issuer, to: p.name, what: '新しい所在（' + EXTEND_TO + 'まで）', by: '受付端末が委任で送る' },
          { t: 'CredentialAccept', from: p.name, to: '', what: '新しい所在', by: '受付端末が初回の委任で送る' },
          { t: 'EscrowCreate', from: ACC.grant, to: p.name, what: '市分MPT 1日 ' + fmt(D.daily) + '（残りの日数分）', by: '受付端末が委任で送る' }] }]) + '</div></section>';
      var entering = p.how === 'card' && !S.closed && S.editingPerson && !lapse;
      var canEnter = p.how === 'card' && !S.closed && !entering && !lapse;
      // 入力ボタンは、それが変える「今日の希望用品」の節に属する（節の見出しの右。原則 §10）
      html += '<section class="section" aria-labelledby="want-title"><div class="section-head"><h2 id="want-title">' + (entering ? '希望用品を入力' : '今日の希望用品') + '</h2>' +
        (canEnter ? '<button type="button" class="pill outline small intake-button" ' + (p.order ? 'data-edit' : 'data-intake') + '="' + p.id + '">希望用品を入力</button>' : '') + '</div><div class="card person-card">';
      if (entering) html += intakeForm(p);
      else if (p.order) html += '<p class="want">' + text(p.order) + '</p><p class="muted record-by">' + recordBy(p) + '</p>';
      else html += '<p class="muted">' + (p.how === 'card' ? '職員がまだ聞き取っていません。' : '本人がまだスマホで伝えていません。') + '</p>';
      html += '</div></section>';
      $('person').innerHTML = html;
    }

    // 希望用品：品目ごとの希望数と、購入する数（スタッフが支援金の範囲で決める）
    var items = sumItems(), fitAll = sumFit(), buy = buyQty(), plOrd = plan();
    $('buy-column').textContent = S.closed ? '購入した数' : '購入する数';
    // 支援金は本人ごとに払うので、避難所全体で合算して見せない（設計文書 5.9）。
    // 子ども基金の枠・負担額も出さない。おむつの半額は代金の計算と台帳には入るが、職員が意識しなくても購入できる（2026-12-07 ユーザー指示「避難所は集計して注文することに注力。子ども基金の額はノイズ」）
    // 希望用品をまだ伝えていない人：一人ずつの状態と、職員がすること
    // 本人の支援金で払えない人：申告をまるごと発注に含めない（04）。職員が本人に伝え、数を減らしてもらう
    var cannot = S.people.filter(function (p) { return p.order && !payable(p, plOrd); });
    $('orders-cannot').hidden = !cannot.length;
    $('cannot-people').innerHTML = cannot.map(function (p) {
      var name = '<button type="button" class="person-name who">' + escapeText(san(p)) + '</button>';
      return '<li data-person="' + p.id + '">' + name + '<span class="how">' + text(p.order) + '<small>本人の負担 ' + usd(selfCost(p, plOrd)) + ' ／ 使える支援金 ' + usd(D.available(p)) + '</small></span></li>';
    }).join('');
    $('purchase-title').textContent = S.closed ? '19:00 に購入した物' : '19:00 に購入する物';
    var keys = Object.keys(ITEMS).filter(function (k) { return items[k]; });
    // 購入の表には台帳の列を置かない（2026-12-07 ユーザー指示）
    $('item-rows').innerHTML = keys.map(function (k, ki) {
      var b = buy[k] || 0, cap = fitAll[k] || 0;
      var ctl = S.closed || S.confirmed ? '<span class="num">' + b + '</span>'
        : '<span class="stepper"><button type="button" data-buy="-1" data-key="' + k + '" aria-label="' + ITEMS[k][0] + 'の購入を1つ減らす"' + (b ? '' : ' aria-disabled="true"') + '><span class="ms" aria-hidden="true">remove</span></button><output class="num">' + b + '</output>' +
          '<button type="button" data-buy="1" data-key="' + k + '" aria-label="' + ITEMS[k][0] + 'の購入を1つ増やす"' + (b >= cap ? ' aria-disabled="true"' : '') + '><span class="ms" aria-hidden="true">add</span></button></span>';
      var cannotN = items[k] - cap, shortage = cap - b;
      // 伝えた数より少ない理由を分けて出す：支援金で払えない人の分（含めない）／職員が減らした分
      var difference = (cannotN ? '<small class="order-detail">払えない人の ' + cannotN + '個は含めない</small>' : '') + (shortage ? '<small class="order-detail">職員が' + shortage + '個減らした</small>' : '');
      return '<tr><th scope="row">' + ITEMS[k][0] + '</th>' +
        '<td class="n num">' + items[k] + '</td><td class="n">' + ctl + difference + '</td></tr>';
    }).join('');   // 合計の行は置かない
    $('purchase-actions').innerHTML = S.closed || !keys.length ? '' : S.confirmed
      ? '<span class="purchase-state"><span class="ms" aria-hidden="true">check_circle</span>決定しました</span><button type="button" class="cancel-entry" data-unconfirm><span aria-hidden="true">×</span> 決定を取り消す</button>'
      : '<button type="button" class="pill small" data-confirm>この数で決定</button>';
    // 受け取り・配布
    var ho = onPrev(handout);
    $('recv-section').hidden = !bought; $('dist-section').hidden = !bought;
    $('deliv-batch').hidden = !bought; $('deliv-batch').textContent = batch;   // どの日の購入分か（場面3は日付が変わるので）
    var recvDone = S.deliveries.filter(function (d) { return d.received; }).length;
    $('recv-count').innerHTML = S.arrived ? '受け取った <span class="num">' + recvDone + '</span> / ' + S.deliveries.length + '件' : '';
    $('deliveries').innerHTML = !S.arrived ? '<p class="card muted wait-line">明日 ' + hhmm(ARRIVE) + ' に届きます。</p>' : S.deliveries.map(function (d, i) {
      var keys = Object.keys(d.items);
      var head = '<div class="delivery-head"><div><b>' + d.vendor + '</b></div>';
      if (d.received) {   // 受け取った配達は1行にたたむ。受け取りは取り消せない（集金と交換を台帳に送るため。返金は作らない。04）
        var lost = {}; keys.forEach(function (k) { if (d.items[k] - gotQty(d, k)) lost[k] = d.items[k] - gotQty(d, k); });
        return '<div class="card delivery is-received">' + head + '<span class="done-mark"><span class="ms" aria-hidden="true">check_circle</span>受け取りました ' + d.at + '</span></div>' +
          '<p class="recv-sum">' + text(Object.keys(d.items).reduce(function (o, k) { if (gotQty(d, k)) o[k] = gotQty(d, k); return o; }, {})) + '</p>' +
          (count(lost) ? '<p class="recv-lost">届かなかった分：' + text(lost) + '</p>' : '') +
          onPrev(function () { return deliveryLedger(i, true); }) + '</div>';
      }
      // 品目ごとに届いた数を最初から出す（届く予定の数が入った状態）。数を変えた行だけ目立たせる。
      // 「数が違う」のリンクを全行に並べない（2026-12-04 ユーザー指摘「テキストがずらっと並ぶのが怖い」）
      var anyDiff = d.diff && Object.keys(d.diff).length;
      return '<div class="card delivery">' + head + '</div><div class="check-head" aria-hidden="true"><span>品目</span><span>届いた数</span></div><ul class="check-items">' + keys.map(function (k) {
        var nm = ITEMS[k][0], n = gotQty(d, k), gap = d.items[k] - n;
        return '<li' + (gap ? ' class="is-diff"' : '') + '><span class="item">' + nm + (gap ? '<small>届く予定 ' + num(d.items[k]) + '・<b>' + num(gap) + '個足りない</b></small>' : '') + '</span><span class="stepper">' +
          '<button type="button" data-got="' + i + ':' + k + ':-1" aria-label="' + nm + 'の届いた数を1つ減らす"' + (n ? '' : ' aria-disabled="true"') + '><span class="ms" aria-hidden="true">remove</span></button>' +
          '<output class="num" aria-label="' + nm + 'の届いた数">' + n + '</output>' +
          '<button type="button" data-got="' + i + ':' + k + ':1" aria-label="' + nm + 'の届いた数を1つ増やす"' + (gap ? '' : ' aria-disabled="true"') + '><span class="ms" aria-hidden="true">add</span></button></span></li>';
      }).join('') + '</ul><div class="delivery-foot"><button type="button" class="pill small" data-receive="' + i + '">' + (anyDiff ? '届いた数で受け取る' : 'この数で受け取る') + '</button></div>' +
        onPrev(function () { return deliveryLedger(i, false); }) + '</div>';
    }).join('');
    // 配る：渡せる人 → まだ渡せない人 → 渡した人 の順。押せない印は置かず、理由をその行に書く（H04）
    var givenN = delivered.filter(function (p) { return S.given[p.id]; }).length;
    $('dist-count').innerHTML = '渡した <span class="num">' + givenN + '</span> / ' + delivered.length + '人';
    var rank = function (p) { var r = ho[p.id]; return S.given[p.id] ? 2 : r && r.ready ? 0 : 1; };
    $('dist-rows').innerHTML = delivered.slice().sort(function (a, b) { return rank(a) - rank(b); }).map(function (p) {
      var r = ho[p.id] || { got: {}, short: {}, lost: {}, ready: false, wait: [] };
      var what = (count(r.got) ? text(r.got) : '<span class="muted">なし</span>') +
        (count(r.short) ? '<small class="muted sub-line">買えなかった分：' + text(r.short) + '</small>' : '') +
        (count(r.lost) ? '<small class="muted sub-line">届かなかった分：' + text(r.lost) + '</small>' : '');
      var give = S.given[p.id] || r.ready ? '<label class="give"><input type="checkbox" class="check" data-give="' + p.id + '"' + (S.given[p.id] ? ' checked' : '') + '><span class="sr-only">' + escapeText(san(p)) + 'に渡した</span></label>'
        : '<span class="muted wait">' + (S.arrived ? '受け取り待ち<small>' + r.wait.join('・') + '</small>' : '配達待ち') + '</span>';
      // 配るときには台帳に書かない。集金は受け取ったときに起きるので「受け取りの履歴」に出す
      return '<tr data-person="' + p.id + '"' + (S.given[p.id] ? ' class="is-given"' : '') + '><td><button type="button" class="person-name">' + escapeText(san(p)) + '</button></td><td>' + what + '</td><td>' + give + '</td></tr>';
    }).join('');
    // 受け取りの履歴：受け取った配達を新しい順に。日時・業者・品目と、そのとき書いた取引
    var recvd = S.deliveries.map(function (d, i) { return { d: d, i: i }; }).filter(function (x) { return x.d.received; }).sort(function (a, b) { return b.d.at.localeCompare(a.d.at) || b.i - a.i; }).map(function (x) {
      var tx = onPrev(function () { return deliveryTxs(x.i, true); }), d = x.d;
      return { date: today(), at: d.at, vendor: d.vendor, items: Object.keys(d.items).reduce(function (o, k) { if (gotQty(d, k)) o[k] = gotQty(d, k); return o; }, {}), tx: tx };
    });
    var hist = recvd.concat(PAST.map(function (h) {   // 前の日の分の取引（台帳の記録を表示するとき）。額は出さず、Memo の中身だけ
      var swap = [{ t: 'Payment', from: ACC.shelter, to: h.vendor, by: '在所者から集めた分。Memo：配達ID ' + h.id }];
      if (Object.keys(h.items).some(function (k) { return D.fundItems[k]; })) swap.push({ t: 'Payment', from: ACC.shelter, to: h.vendor, by: '基金分MPT。Memo：購入ID P-' + SHELTER.id + '-' + h.id.slice(2, 6) + '、diaper の行の基金の負担' });
      swap.push({ t: 'Payment', from: h.vendor, to: ACC.shelter, what: '1 drop XRP', by: '納品の記録。Memo：配達ID ' + h.id + '、避難所ID ' + SHELTER.id + '、' + codes(h.items) });
      return Object.assign({ tx: {
        collect: collectGroups(h.payers.map(function (n) { return { t: 'Payment', from: n, to: ACC.shelter, by: '避難所が委任で送った。Memo：配達ID ' + h.id }; }), h.id),
        swap: swap
      } }, h);
    }));
    $('hist-section').hidden = !hist.length;
    $('hist-list').innerHTML = hist.map(function (h) {
      return '<li class="card hist-item"><div class="hist-head"><b>' + num(h.date) + ' ' + num(h.at) + '</b><span>' + h.vendor + '</span></div><p class="hist-items">' + text(h.items) + '</p>' +
        '<div class="hist-tx">' + h.tx.collect.map(function (g) { return '<p class="hist-tx-label">' + g.label + '</p>' + (window.demoTxCell ? window.demoTxCell(g.txs) : ''); }).join('') +
        '<p class="hist-tx-label">交換の Batch（避難所と事業者の両方が署名）</p>' + (window.demoTxCell ? window.demoTxCell(h.tx.swap) : "") + '</div></li>';
    }).join('');

    // デモ用の操作：いまの場面（1 締め切り前／2 締め切り・購入／3 翌朝 配達が届く）
    var scene = S.arrived ? 3 : S.closed ? 2 : 1;
    document.querySelectorAll('.demo-scenes li').forEach(function (li, i) {
      var n = i + 1, b = li.querySelector('button'), no = li.querySelector('.no');
      li.className = n < scene ? 'done' : '';
      no.innerHTML = n < scene ? '<span class="ms" aria-hidden="true">check</span>' : String(n);
      if (n === scene) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });

    // 受付のシート
    renderReg();
  }

  // ---------- 受付 ----------
  // 順序は仕様どおり（04「受付」）：① 本人確認（IDブリッジに照会。身分証のない人は職員が確認）→ ② アドレスの確認（受け取り方）
  //   → 二重受給の確認（台帳で自動。手順にせず、②の「次へ」で照合して③に結果を出す）→ ③ 確認（給付量と受付の Batch）。
  // IDブリッジへの照会と、本人のスマホの署名の確認はデモの模擬（台帳とも IDブリッジとも通信しない）
  var qrReader = createReceptionReader(function () { renderReg(); });
  function isStaff() { return idVal().indexOf('身分証なし') >= 0; }
  function isHome() { var r = document.querySelector('input[name="r-stay"]:checked'); return !!r && r.value === 'home'; }
  function renderReg() {
    var r = S.reg; $('reg').hidden = !r; document.body.classList.toggle('is-reg', !!r); if (!r) { qrReader.leave(); return; }
    document.querySelectorAll('[data-reg]').forEach(function (el) { el.hidden = Number(el.dataset.reg) !== r; });
    document.querySelectorAll('#reg-steps li').forEach(function (li, i) {
      var n = i + 1; li.className = n < r ? 'done' : n === r ? 'now' : '';
      li.querySelector('.no').innerHTML = n < r ? '<span class="ms" aria-hidden="true">check</span>' : String(n);
      if (n === r) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    var phone = document.querySelector('input[name="r-how"]:checked').value === 'phone', staff = isStaff();
    if (r === 2 && phone) qrReader.enter(); else qrReader.leave();
    setDisabled($('reg-next'), r === 2 && phone && !qrReader.ready());   // ほかの押せないボタンと同じく、押せて理由を出す（UXハーネス H04）
    $('r-scan').hidden = !phone; $('r-card').hidden = phone;
    $('r-sig').hidden = !(phone && qrReader.ready());   // QRを読んだら、使い捨ての文字列への署名で鍵の保有を確かめる（模擬）
    $('r-noid').hidden = !staff;
    // ②の上に、①の本人確認の結果
    $('r-id-result').innerHTML = '<span class="ms" aria-hidden="true">check_circle</span><div><b>' + (staff ? '職員が本人を確認しました' : 'IDブリッジで本人を確認しました') + '</b><span>' + escapeText(idVal()) + '</span></div>';
    var bd = birthOf($('r-birth').value);
    $('r-birth-preview').hidden = !bd; if (bd) $('r-birth-preview').textContent = bd;
    $('reg-back').style.visibility = r === 1 ? 'hidden' : 'visible';   // 隠しても場所は残し、「次へ」の位置を動かさない
    $('reg-next').innerHTML = (r === 3 ? 'この内容で受付する' : r === 2 ? (phone ? '確認へ' : 'カードを渡した') : '次へ') + '<span class="ms" aria-hidden="true">' + (r === 3 ? 'check' : 'arrow_forward') + '</span>';
    if (r === 3) {
      // 二重受給の確認の結果（台帳で自動。職員確認の人だけ、名前と生年月日の照合も）
      $('r-dup-result').innerHTML = '<span class="ms" aria-hidden="true">check_circle</span><div><b>二重受給の確認：問題ありません</b>' +
        '<span>このアドレスは本人確認の Credential を持ち、有効な所在の Credential を持っていません（台帳で確認）</span>' +
        (staff ? '<span>名前と生年月日の照合：同じ人の登録はありません</span>' : '') + '</div>';
      $('r-summary').innerHTML = '<div><dt>名前</dt><dd>' + escapeText($('r-name').value.trim()) + ' さん</dd></div><div><dt>生年月日</dt><dd>' + bd + '</dd></div><div><dt>本人確認</dt><dd>' + escapeText(idVal()) + '</dd></div>' +
        '<div><dt>過ごす場所</dt><dd>' + (isHome() ? '在宅避難・車中泊' : '避難所の中') + '</dd></div>' +
        '<div><dt>受け取り方</dt><dd>' + (phone ? '本人のスマホ' : '受付用のカード') + '</dd></div>' +
        '<div><dt>支援金</dt><dd>1日 ' + usd(D.daily) + '（' + EXTEND_TO + 'まで）</dd></div>';
      var who = $('r-name').value.trim() || '本人', by = sig(phone), term = '受付端末が委任で送る';
      // 本人確認の Credential は確かめ方で分ける（07・03「給付の根拠」）。
      // IDブリッジ：IDブリッジが自分のアカウントで FLOOD26:ID:VERIFIED を、アドレスが決まったあと Batch の前に単独で出す（PPIDごとに1つのアドレスだけ）。
      // 身分証なし：市の発行用が FLOOD26:ID:STAFF を出し、受付端末が委任で送る。Batch ② は内側の上限8件に達している（Credential 1＋受諾2＋エスクロー5）ので、VERIFIED と同じく Batch の前に置く
      var idCred = staff ? 'FLOOD26:ID:STAFF' : 'FLOOD26:ID:VERIFIED', loc = locOf(isHome());
      var idTx = staff ? { t: 'CredentialCreate', from: ACC.issuer, to: who, what: '本人確認 ' + idCred + '（職員が確認）', by: term }
        : { t: 'CredentialCreate', from: ACC.idBridge, to: who, what: '本人確認 ' + idCred, by: 'IDブリッジが単独で送る（照会とアドレスの確認のあと）' };
      // 給付エスクロー：在所の期間7日分。Batch ② に最大5本、残りの2本は給付用だけの Batch ③ で続けて作る（04「受付の Batch」）
      $('r-ledger').innerHTML = ledger('本人確認の Credential と受付の Batch 3件（Batch は市町村の名前で受付端末が送る）', [
        { label: 'Batch の前 本人確認の Credential', txs: [idTx] },
        { label: 'Batch ① 保有の準備と委任（初回だけ）', txs: [
          { t: 'MPTokenAuthorize', from: who, to: '', what: '市分MPTの保有の申し込み', by: by },
          { t: 'MPTokenAuthorize', from: ACC.issuer, to: who, what: '市分MPTの保有を許可', by: term },
          { t: 'DelegateSet', from: who, to: ACC.shelter, what: 'Payment を委任（受け取りの集金）', by: by },
          { t: 'DelegateSet', from: who, to: ACC.terminal, what: 'CredentialAccept を委任（在所の延長）', by: by }] },
        { label: 'Batch ② 給付', txs: [
          { t: 'CredentialCreate', from: ACC.issuer, to: who, what: '所在 ' + loc, by: term },
          { t: 'CredentialAccept', from: who, to: '', what: '所在', by: by },
          { t: 'CredentialAccept', from: who, to: '', what: '本人確認 ' + idCred, by: by },
          { t: 'EscrowCreate', from: ACC.grant, to: who, what: fmt(D.daily) + ' 市分MPT × 5本（1〜5日目）', by: term }] },
        { label: 'Batch ③ 残りの日の給付', txs: [
          { t: 'EscrowCreate', from: ACC.grant, to: who, what: fmt(D.daily) + ' 市分MPT × 2本（6・7日目）', by: term }] }
      ]);
    }
  }
  // 開くたびに入力を空にする。例は placeholder で示す（UXハーネス H05）
  function idVal() { return document.querySelector('input[name="r-id"]:checked').value; }
  function resetReg() { document.querySelector('input[name="r-id"]').checked = true; document.querySelector('input[name="r-stay"]').checked = true; $('r-name').value = ''; $('r-birth').value = ''; clearError('r-name'); clearError('r-birth'); document.querySelector('input[name="r-how"][value="phone"]').checked = true; }
  $('open-reg').addEventListener('click', function () { resetReg(); S.reg = 1; render(); window.scrollTo(0, 0); document.querySelector('input[name="r-id"]:checked').focus(); });
  function exitReg() { S.reg = null; render(); $('open-reg').focus(); }
  function requestExit() {
    if ($('r-name').value || $('r-birth').value || idVal() !== document.querySelector('input[name="r-id"]').value || isHome() || S.reg > 1) $('quit-dialog').showModal();
    else exitReg();
  }
  $('close-reg').addEventListener('click', requestExit);
  $('quit-continue').addEventListener('click', function () { $('quit-dialog').close(); });
  $('quit-confirm').addEventListener('click', function () { $('quit-dialog').close(); exitReg(); });
  function focusStep() {
    var step = document.querySelector('#reg-steps [aria-current="step"]');
    if (!step) return;
    step.tabIndex = -1;
    step.focus();
    step.scrollIntoView({ block: 'nearest' });
  }
  function clearError(id) {
    $(id + '-error').hidden = true;
    $(id).removeAttribute('aria-invalid');
  }
  function validateField(id, message) {
    var field = $(id), error = $(id + '-error');
    if (!message) { clearError(id); return; }
    field.setAttribute('aria-invalid', 'true');
    error.textContent = message;
    error.hidden = false;
  }
  $('reg-back').addEventListener('click', function () { S.reg--; render(); focusStep(); });
  // 生年月日：数字8桁を「1958年4月2日」にする。実在しない日付は null（2026-12-03 ユーザー指示「8桁で入れられたほうがいい」）
  function birthOf(v) {
    var d = String(v).replace(/[^0-9０-９]/g, '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
    if (d.length !== 8) return null;
    var y = +d.slice(0, 4), m = +d.slice(4, 6), dd = +d.slice(6, 8), dt = new Date(y, m - 1, dd);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== dd || y < 1900 || dt > new Date(2026, 11, 3)) return null;
    return y + '年' + m + '月' + dd + '日';
  }
  // 二重受給の確認（模擬）。本来は台帳で「アドレスが本人確認の Credential を持ち、どの市町村の有効な所在の Credential も持っていない」ことを確かめる。
  // デモでは、すでに所在のある人（この避難所の在所者と、ほかの避難所のデモの市民）と名前・生年月日が同じなら、
  // IDブリッジの人は「IDブリッジが別のアドレスに本人確認の Credential を出し済み」、職員確認の人は「名前と生年月日の照合で一致」として止める（UXハーネス H09）
  function dupOf(name, birth) {
    var others = D.initialPeople().filter(function (p) { return p.shelter !== SHELTER.id; });
    return S.people.concat(others).filter(function (p) { return p.name.replace(/\s/g, '') === name.replace(/\s/g, '') && p.birth === birth; })[0];
  }
  $('reg-next').addEventListener('click', function () {
    if (off(this)) { toast('本人のスマホのQRを読み取ると進めます'); return; }
    if (S.reg === 1) {   // 名前と生年月日は必須（UXハーネス H05）
      var nameMissing = !$('r-name').value.trim(), birth = $('r-birth').value;
      validateField('r-name', nameMissing ? '名前を入力してください。' : '');
      validateField('r-birth', birthOf(birth) ? '' : /^[0-9０-９]{8}$/.test(birth) ? '日付を確認してください。' : '生年月日を数字8桁で入力してください。');
      var invalid = $('reg').querySelector('[aria-invalid="true"]');
      if (invalid) { invalid.focus(); return; }
    }
    if (S.reg === 2) {   // アドレスが決まったら、二重受給を台帳で自動で確かめる。手順にはせず、問題があるときだけ止める（2026-12-03 ユーザー指摘）
      var dup = dupOf($('r-name').value.trim(), birthOf($('r-birth').value));
      if (dup) { openDup(dup); return; }
    }
    if (S.reg < 3) { S.reg++; render(); focusStep(); return; }
    var phone = document.querySelector('input[name="r-how"]:checked').value === 'phone';
    var name = $('r-name').value.trim();
    S.people.push({ id: 'p' + (S.people.length + 1), shelter: SHELTER.id, name: name, birth: birthOf($('r-birth').value), how: phone ? 'phone' : 'card', home: isHome(), until: EXTEND_TO, balance: 0, order: null });
    // 速さを数字で見せる（要項の「数分以内の給付」）。値は Testnet で測ったもの（spec/status.md：受付から検証済みまで2.7秒、受付②の手数料 130 drops）
    exitReg(); toast(name + ' さんを受け付けました。給付が台帳で確定するまで 2.7秒（手数料 0.00013 XRP）', 6000);
  });
  document.querySelectorAll('input[name="r-how"]').forEach(function (r) { r.addEventListener('change', render); });
  $('r-name').addEventListener('input', function () { if (this.value.trim()) clearError(this.id); });
  $('r-birth').addEventListener('input', function () { if (birthOf(this.value)) clearError(this.id); renderReg(); });
  // 二重受給で止めるダイアログ
  var dupId = null;
  function openDup(dup) {
    var here = S.people.indexOf(dup) >= 0, place = here ? SHELTER.name : D.shelters.filter(function (x) { return x.id === dup.shelter; })[0].name;
    var who = dup.name + ' さん ／ ' + dup.birth + ' ／ ' + place + ' ／ 在所の期限 ' + dup.until;
    dupId = here ? dup.id : null;
    $('dup-title').textContent = isStaff() ? '同じ名前・生年月日の記録があります' : 'すでに受け付けている人です';
    $('dup-text').textContent = isStaff()
      ? '名前と生年月日が同じ人に、有効な所在の Credential があります（' + who + '）。記録を開いて、同じ人か確かめてください。'
      : 'IDブリッジは、この人の本人確認の Credential をすでに別のアドレスに出しています。そのアドレスに有効な所在の Credential があります（' + who + '）。';
    $('dup-open').hidden = !here;
    $('dup-dialog').showModal(); (here ? $('dup-open') : $('dup-fix')).focus();
  }
  function closeDup() { $('dup-dialog').close(); dupId = null; }
  $('dup-dialog').addEventListener('cancel', function (e) { e.preventDefault(); closeDup(); focusStep(); });
  $('dup-fix').addEventListener('click', function () { closeDup(); S.reg = 1; render(); $('r-name').focus(); });
  $('dup-open').addEventListener('click', function () { var id = dupId; closeDup(); S.reg = null; S.selected = null; openPerson(id, false); });

  // ---------- 受け取りの確認 ----------
  // 受け取ると、届いた分の代金を在所者の支援金から集め、事業者との交換の Batch を送る。取り消せない（返金は作らない。04「受け取り」）。
  // そのため押す前に、業者・品目ごとの届いた数・届かなかった分を並べて確かめてもらう（2026-12-10 受け取りの取り消しを外した代わり）
  var recvIdx = null;
  function openReceive(i) {
    var d = S.deliveries[i], got = {}, lost = {};
    Object.keys(d.items).forEach(function (k) { var n = gotQty(d, k); if (n) got[k] = n; if (d.items[k] - n) lost[k] = d.items[k] - n; });
    recvIdx = i;
    $('recv-dialog-title').textContent = d.vendor + 'から受け取りますか？';
    $('recv-dialog-items').innerHTML = '<div><dt>届いた数</dt><dd>' + (count(got) ? text(got) : '<span class="muted">なし</span>') + '</dd></div>' +
      (count(lost) ? '<div><dt>届かなかった分</dt><dd>' + text(lost) + '<small class="muted sub-line">代金は集めません。翌日の希望用品として伝え直してもらいます</small></dd></div>' : '');
    $('recv-dialog').showModal(); $('recv-cancel').focus();
  }
  function closeReceive() { $('recv-dialog').close(); var i = recvIdx; recvIdx = null; return i; }
  $('recv-cancel').addEventListener('click', function () { var i = closeReceive(); refocus('#deliveries [data-receive="' + i + '"]'); });
  $('recv-dialog').addEventListener('cancel', function (e) { e.preventDefault(); var i = closeReceive(); refocus('#deliveries [data-receive="' + i + '"]'); });
  $('recv-confirm').addEventListener('click', function () {
    var i = closeReceive(), dv = S.deliveries[i], short = Object.keys(dv.items).some(function (k) { return gotQty(dv, k) < dv.items[k]; });
    // 集めた額を本人の残高から引く。届かなかった分のお金は本人の残高に残り、翌日以降に使える（04「受け取り」4）
    var paid = onPrev(function () { return deliveryTxs(i, true).amounts; });
    Object.keys(paid).forEach(function (id) { var q = person(id); if (q) q.balance = round((q.balance || 0) - paid[id]); });
    dv.received = true; dv.at = hhmm(S.min); render();
    refocus('#deliveries [data-receive]') ; if (!document.querySelector('#deliveries [data-receive]')) refocus('#dist-rows [data-give]');
    toast(short ? '届いた数で受け取りました。届かなかった分の代金は集めません' : '受け取りました');
  });

  function openPerson(id, editing, trigger) {
    S.view = 'people'; S.selected = id; S.editingPerson = !!editing;
    render();
    $('person-title').focus();
  }

  // ---------- 操作 ----------
  $('menu-toggle').addEventListener('click', function (e) {
    var tg = e.currentTarget; tg.setAttribute('aria-expanded', String(tg.getAttribute('aria-expanded') !== 'true'));
  });
  document.addEventListener('click', function (e) {
    var t = e.target;
    var nav = t.closest('[data-view]'); if (nav) { S.selected = null; S.editingPerson = false; S.view = nav.dataset.view; render(); return; }
    if (t.closest('#back-people')) {
      var previous = S.selected;
      // 画面の中の「戻る」は階層の一つ上（在所者一覧）へ。どこから開いても同じ。来た経路へはブラウザの戻るで（2026-12-04 ユーザー指摘）
      S.selected = null; S.editingPerson = false; S.view = 'people'; render();
      var target = $('v-people').querySelector('[data-person="' + previous + '"] .person-name') || document.querySelector('[data-view="people"]');
      target.focus(); return;
    }
    var intake = t.closest('[data-intake]');
    if (intake && !intake.hidden) { openPerson(intake.dataset.intake, true, '[data-intake="' + intake.dataset.intake + '"]'); return; }
    var todo = t.closest('[data-todo]');
    if (todo) { var g = render.todos[Number(todo.dataset.todo)].go; if (g[0] === 'people' && g[1]) { openPerson(g[1], g[2] === 'edit', '[data-todo="' + todo.dataset.todo + '"]'); if (g[2] === 'extension') refocus('#person [data-extend]'); /* 名簿の「延長するか確認」と同じ動き（H04） */ } else { S.view = g[0]; render(); } return; }
    var extension = t.closest('[data-extension]');
    if (extension) { openPerson(extension.dataset.extension, false, '[data-extension="' + extension.dataset.extension + '"]'); refocus('#person [data-extend]'); return; }
    var nameButton = t.closest('.person-name'); if (nameButton) { openPerson(nameButton.closest('[data-person]').dataset.person, false); return; }
    var step = t.closest('.intake-form [data-step]');
    if (step) {
      if (off(step)) {   // 押せない理由を出す（ほかのボタンとそろえる。UXハーネス H04）
        var cur = (S.draft[step.closest('[data-who]').dataset.who] || {})[step.dataset.key] || 0;
        toast(step.dataset.step === '1' ? (cur >= MAX ? '1品目あたり ' + MAX + '個まで入力できます' : '今日伝えられる量を超えます') : '0個より減らせません');   // 「−」も黙らせない（H04）
        return;
      }
      var who = step.closest('[data-who]').dataset.who, scope = '#person';
      var d = S.draft[who]; d[step.dataset.key] = Math.max(0, Math.min(MAX, (d[step.dataset.key] || 0) + Number(step.dataset.step))); render(); refocus(scope + ' [data-key="' + step.dataset.key + '"][data-step="' + step.dataset.step + '"]'); return; }
    var edit = t.closest('[data-edit]'); if (edit) { S.editingPerson = true; render(); refocus('#person [data-step="1"]'); return; }
    var sv = t.closest('[data-save]');
    if (sv) {
      if (off(sv)) { toast('品目を1つ以上選んでください'); return; }
      var p = person(sv.dataset.save), d2 = S.draft[p.id], o = {};
      Object.keys(d2).forEach(function (k) { if (d2[k]) o[k] = d2[k]; });
      p.order = o; p.byStaff = true; p.staffId = STAFF_ID; delete S.draft[p.id];
      // まだ入力していない次のカードの人を選ぶ（UXハーネス H07）
      var next = S.people.filter(function (q) { return q.how === 'card' && !q.order; })[0];
      S.editingPerson = !!next;
      if (next) S.selected = next.id;
      render(); $('person-title').focus(); toast(p.name + ' さんの希望用品を入力しました' + (next ? '。次は ' + next.name + ' さん' : '')); return;
    }
    if (t.closest('[data-confirm]')) { S.confirmed = buyQty(); render(); refocus('[data-unconfirm]'); toast('購入する数を決定しました。19:00 にこの数で購入します'); return; }
    if (t.closest('[data-unconfirm]')) { S.confirmed = null; render(); refocus('[data-confirm]'); toast('決定を取り消しました'); return; }
    var bb = t.closest('[data-buy]');
    if (bb) {   // 購入する数を決める（スタッフ）
      var key = bb.dataset.key, change = Number(bb.dataset.buy);
      var cur = buyQty(), requested = sumFit()[key] || 0, nextQty = cur[key] + change;
      if (nextQty > requested) { toast('支援金で払える人の数（' + requested + '個）より多くは購入できません'); return; }
      if (nextQty < 0) { toast('0個より減らせません'); return; }
      if (!S.buy) S.buy = {};
      if (nextQty === requested) delete S.buy[key];
      else S.buy[key] = nextQty;
      render(); refocus('[data-buy="' + bb.dataset.buy + '"][data-key="' + bb.dataset.key + '"]'); return;
    }
    var ce = t.closest('[data-cancel-edit]'); if (ce) { delete S.draft[ce.dataset.cancelEdit]; S.editingPerson = false; render(); refocus('#person .intake-button'); return; }
    var ex = t.closest('[data-extend]');
    if (ex) { var pe = person(ex.dataset.extend); pe.until = EXTEND_TO; S.extended[pe.id] = true; render(); $('person-title').focus(); toast(san(pe) + 'の在所を' + EXTEND_TO + 'まで延長しました'); return; }
    var rec = t.closest('[data-receive]');
    if (rec) { openReceive(Number(rec.dataset.receive)); return; }
    var gq = t.closest('[data-got]');
    if (gq) {
      var a3 = gq.dataset.got.split(':'), d3 = S.deliveries[Number(a3[0])], k3 = a3[1];
      if (off(gq)) { toast(Number(a3[2]) > 0 ? '届く予定の数より多くはできません' : '0より少なくはできません'); return; }
      d3.diff = d3.diff || {}; var n3 = gotQty(d3, k3) + Number(a3[2]);
      if (n3 === d3.items[k3]) delete d3.diff[k3]; else d3.diff[k3] = n3;
      render(); refocus('[data-got="' + gq.dataset.got + '"]'); return;
    }
    var sc = t.closest('[data-scene]'); if (sc) { goScene(Number(sc.dataset.scene)); return; }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && S.reg && !$('dup-dialog').open && !$('quit-dialog').open) { e.preventDefault(); requestExit(); }
  });
  document.addEventListener('change', function (e) {
    // 描き直したあと、同じチェックボックスにフォーカスを戻す（キーボードで操作している人が場所を見失わないように）
    var g = e.target.closest('[data-give]'); if (g) { S.given[g.dataset.give] = g.checked; render(); refocus('[data-give="' + g.dataset.give + '"]'); }
    if (e.target.name === 'r-id') render();
  });

  // ---------- 場面の切り替え（デモ用の操作） ----------
  function closeOrders() { S.closed = true; S.min = DEADLINE; S.draft = {}; }
  // 翌朝 10:00（12月4日）：12月3日の購入分が届く。日付が変わるので、12月3日の希望用品・購入する数・基金の使用は S.prev に移し、
  // 12月4日の受け付け（0:00〜19:00）を始める。延長の記録も前の日のものは持ち越さない
  function arrive() {
    var buy = buyQty(), alloc = allocate(buy);   // 届く配達は、スタッフが決めた購入する数から作る（UXハーネス H01）
    S.deliveries = VENDORS.filter(function (v) { return count(alloc[v.id]); }).map(function (v) { return { vendor: v.name, items: alloc[v.id], ok: {}, diff: {}, received: false, at: '' }; });
    var rf = rowFund(buy), fundUse = round(Object.keys(rf).reduce(function (a, k) { return a + rf[k]; }, 0)), pl = plan();
    S.prev = { people: S.people.map(function (p) { return Object.assign({}, p, { order: p.order ? Object.assign({}, p.order) : null }); }), buy: S.buy, fundBase: S.fundBase, fundUse: fundUse };
    // 基金分の枠は、使って減った分を市町村が補充する（08「基金分の配分」）。12月4日の購入は在所者数 × 1人あたりの枠に戻った状態で始める
    S.fundBase = FUND_INIT(S.people.length);
    S.people.forEach(function (p) {
      // 19:00 に発注に含めた人は、その日の給付エスクローを完了させたので、市分が本人の残高に入っている（集金は受け取りのとき）。
      // 含めなかった人の市分は完了させず、失効して給付用に戻る（04「19:00の発注」）
      if (payable(p, pl)) p.balance = D.available(p);
      p.order = ORDERS_DAY2[p.id] ? Object.assign({}, ORDERS_DAY2[p.id]) : null; p.byStaff = false; delete p.staffId;
    });
    S.confirmed = null;
    S.buy = null; S.draft = {}; S.extended = {}; S.editingPerson = false;
    S.closed = false; S.arrived = true; S.min = ARRIVE;
  }
  // 先へ進むときは今の状態に続け、前に戻るときは最初からやり直す（受益者アプリと同じ）
  function goScene(n, quiet) {
    var cur = S.arrived ? 3 : S.closed ? 2 : 1;
    if (n === cur) return;
    var view = S.view;
    if (n < cur) { S = initial(); S.view = view; }
    if (n >= 2 && !S.closed) closeOrders();
    if (n >= 3 && !S.arrived) arrive();
    render();
    if (!quiet) toast(n === 1 ? '12月3日 14:32（締め切り前）に戻しました' : n === 2 ? '19:00 になりました。まとめて購入しました' : '翌朝 10:00 になりました。業者から配達が届きました');
  }

  // デモ用の操作の開閉は共通の部品（../../shared/demo-bar.js）
  if (/[?&]demo=0/.test(location.search)) setDemo(false);   // ?demo=0 でたたんだ状態から開く（動画の撮影用）

  // ---------- 画面ごとのURL（2026-12-04 ユーザー指摘「ページごとのURLがなく、リロードするとトップに戻る」） ----------
  // 画面（view）・開いている人（person・edit）・受付の手順（reg）・場面（state）をURLに持つ。
  // 画面や人や受付の手順が変わったら履歴に積み（ブラウザの「戻る」で前の画面へ）、それ以外は置き換える。
  var applying = false;
  function urlOf() {
    var q = new URLSearchParams(location.search);
    ['view', 'person', 'edit', 'reg', 'state'].forEach(function (k) { q.delete(k); });
    if (S.reg) q.set('reg', S.reg);
    if (S.view !== 'today') q.set('view', S.view);
    if (S.view === 'people' && S.selected) { q.set('person', S.selected); if (S.editingPerson) q.set('edit', '1'); }
    if (S.arrived) q.set('state', 'arrived'); else if (S.closed) q.set('state', 'closed');
    var str = q.toString();
    return location.pathname + (str ? '?' + str : '');
  }
  function placeOf(search) {
    var q = new URLSearchParams(search);
    return [q.get('view') || 'today', q.get('person') || '', q.get('reg') || ''].join('|');
  }
  function syncUrl() {
    if (applying) return;
    var next = urlOf(), now = location.pathname + location.search;
    if (next === now) return;
    var moved = placeOf(next.split('?')[1] || '') !== placeOf(location.search);
    history[moved ? 'pushState' : 'replaceState'](null, '', next);
  }
  function applyUrl(first) {
    var q = new URLSearchParams(location.search);
    applying = true;
    var v = q.get('view'); S.view = v && $('v-' + v) ? v : 'today';
    var st = q.get('state'), want = st === 'arrived' ? 3 : st === 'closed' ? 2 : 1;
    // 場面（デモの時刻）は開いたときだけURLから読む。ブラウザの「戻る」で時刻を巻き戻さない（入力した内容が消えるため）
    if (first && want > 1) goScene(want, true);
    var id = q.get('person');
    S.selected = S.view === 'people' && id && person(id) ? id : null;
    S.editingPerson = !!S.selected && q.get('edit') === '1';
    var r = Number(q.get('reg')) || 0;
    var wasReg = S.reg;
    S.reg = r ? Math.min(3, Math.max(1, r)) : null;
    // 受付の途中から開いたとき（リロード・共有されたURL）は、例の名前と生年月日を入れておく
    if (S.reg > 1 && !$('r-name').value) { $('r-name').value = '中村 ゆう'; $('r-birth').value = '19580402'; }
    if (S.reg && !wasReg && !first) resetReg();
    applying = false;
    render();
  }
  window.addEventListener('popstate', function () { applyUrl(false); });

  S = initial();
  applyUrl(true);
})();
