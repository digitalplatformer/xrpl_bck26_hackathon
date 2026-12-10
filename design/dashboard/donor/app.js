// 寄付者（子ども基金）の画面：寄付する画面と、自分の寄付がどこに行ったかを追う画面の2つだけ（2026-12-10 ユーザー指示）。
// 寄付は寄付者と市町村の両方が署名する寄付の Batch（RLUSD → 基金の受け取り用、同じ Batch で基金分MPTを発行。spec/layers/03）。
// 行き先は台帳から読める範囲で追う：寄付 → 配分の Payment（Memo に元の寄付ID）→ その避難所での基金分の支払い（累計）→ 換金（倍率込みの RLUSD）。
// 避難所の枠は複数の寄付の分を合わせて使うので、使い道は「この寄付が配分された避難所での累計」として見せる（00「目標」：1件ごとの追跡は求めない）
(() => {
  const { D, R, escape, sum, round, fmt, table, section, header, note, facts, scenes, exchanged, exchangeDate } = window.party;
  const ACC = { donor: '寄付者の寄付用', fund: '基金の受け取り用', issuer: '市の発行用' };
  const SH = D.shelters, vendorName = v => R.vendors[v].name;
  const startBalance = 100;                           // 寄付用の口座の RLUSD（デモ用の仮の値）
  const giveDeadline = 6;                             // 割引の受付の終わり（12月6日 19:00。市町村画面の期限と同じ）
  // 寄付の一覧。setup で作る2件（12月3日）に、この画面で足した寄付を続ける
  const donations = D.donations.map(d => ({ ...d, date: 3 }));
  const views = { give: '寄付する', trace: '寄付の行き先' };
  const content = document.getElementById('content');
  const menu = document.getElementById('menu');
  const scene = scenes(() => { form = { step: 'input', amount: form.amount }; render(); });
  let form = { step: 'input', amount: 20 };

  const visible = () => donations.filter(d => d.date <= scene().date);
  const balance = () => round(startBalance - sum(visible().map(d => d.rlusd)));
  const fundMptOf = rlusd => round(rlusd / D.maxRate);   // 最大の倍率 2 で見積もって発行する（03「発行上限」）
  const moves = () => R.fundMoves.filter(m => m.date <= scene().date);
  const afterDeadline = () => scene().date > giveDeadline;

  // ---------- 寄付する ----------
  function give() {
    const s = scene();
    const kv = items => '<dl class="kv">' + items.map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>').join('') + '</dl>';
    const terms = kv([
      ['寄付先', 'A市 子ども基金'],
      ['使い道', 'おむつ（<code translate="no">diaper</code>）の代金の 50%'],
      ['寄付の受付', '12月' + giveDeadline + '日 19:00 まで'],
      ['使われなかった分', '寄付者には戻らず、基金に残ります']
    ]);
    let body;
    if (afterDeadline()) {
      body = terms + '<p class="give-closed"><span class="ms" aria-hidden="true">event_busy</span>割引の受付が12月' + giveDeadline + '日 19:00 に終わったため、寄付は受け付けていません。</p>';
    } else if (form.step === 'input') {
      const presets = [10, 20, 40].map(n => '<button type="button" class="chip" data-amount="' + n + '" aria-pressed="' + (form.amount === n) + '">' + n + '</button>').join('');
      body = terms +
        '<form id="give-form" class="give-form">' +
          '<div class="field"><label for="amount">寄付額（RLUSD）</label>' +
            '<div class="amount-row"><input type="number" id="amount" name="amount" min="1" max="' + balance() + '" step="0.01" value="' + form.amount + '" required inputmode="decimal"><span class="unit">RLUSD</span></div>' +
            '<div class="chips" role="group" aria-label="よく使う額">' + presets + '</div></div>' +
          '<p class="sum-line">発行される基金分MPT<b class="num" id="mpt-preview">' + fmt(fundMptOf(form.amount)) + '</b></p>' +
          '<button type="submit" class="pill">内容を確かめる</button>' +
        '</form>';
    } else if (form.step === 'confirm') {
      body = kv([
        ['寄付先', 'A市 子ども基金'],
        ['寄付額', '<b class="num">' + fmt(form.amount) + '</b> RLUSD'],
        ['発行される基金分MPT', '<span class="num">' + fmt(fundMptOf(form.amount)) + '</span>'],
        ['寄付した後の残高', '<span class="num">' + fmt(round(balance() - form.amount)) + '</span> RLUSD']
      ]) +
        note('基金分MPT は、寄付を最大の倍率 ' + D.maxRate + ' で割った額だけ発行します（換金のときに倍率を掛けても、寄付の額を超えて払わないため）。寄付者とA市が、同じ1つの取引（Batch）に署名します。RLUSD の支払いと基金分MPT の発行は、どちらも行われるか、どちらも行われないかのどちらかです。') +
        '<div class="give-actions"><button type="button" class="pill outline" data-back>戻って直す</button><button type="button" class="pill" data-sign>署名して寄付する</button></div>';
    } else {
      const d = donations.find(x => x.id === form.done);
      body = '<div class="result"><span class="ms" aria-hidden="true">check_circle</span><div><b>寄付 ' + d.id + ' を受け付けました</b><span>' + fmt(d.rlusd) + ' RLUSD が A市の子ども基金に入り、基金分MPT ' + fmt(d.fundMpt) + ' が発行されました。</span></div></div>' +
        '<ol class="sign-steps">' + ['寄付者（あなた）が署名', 'A市が署名', '台帳に記録'].map(t => '<li><span class="ms" aria-hidden="true">check</span>' + t + '</li>').join('') + '</ol>' +
        window.demoLedger('寄付の Batch ' + d.id, [{ txs: donationTxs(d) }]) +
        '<div class="give-actions"><a class="pill" href="#trace/' + d.id + '">この寄付の行き先を見る</a><button type="button" class="pill outline" data-again>続けて寄付する</button></div>';
    }
    return header(views.give, 'A市の子ども基金への寄付は、避難所でのおむつの代金の半分の補助に使われます') +
      '<div class="give-grid"><div class="card give-card">' + body + '</div>' +
      '<div class="give-side">' + facts([['寄付用の残高', fmt(balance()), 'RLUSD'], ['これまでの寄付', String(visible().length), '件']]) + '<a href="#trace">寄付の行き先を見る</a></div></div>';
  }
  const donationTxs = d => [
    { t: 'Payment', from: ACC.donor, to: ACC.fund, by: '寄付の Batch ' + d.id + '（寄付者と A市が署名）。' + fmt(d.rlusd) + ' RLUSD' },
    { t: 'Payment', from: ACC.issuer, to: ACC.fund, by: '同じ Batch で基金分MPT ' + fmt(d.fundMpt) + ' を発行（Memo に ' + d.id + '・diaper・割引率）' }
  ];

  // ---------- 寄付の行き先 ----------
  function trace(id) {
    const s = scene(), list = visible();
    const d = list.find(x => x.id === id) || list[0];
    const used = exchanged(s).filter(x => x.fund > 0);
    const paid = round(sum(used.map(x => x.fund * x.rate)));
    const total = sum(list.map(x => x.rlusd));
    const allocatedOf = x => round(sum(moves().filter(m => m.from === x.id).map(m => m.amount)));
    const donationRows = list.map(x => [
      x.id === d.id ? '<b>' + x.id + '</b>' : '<a href="#trace/' + x.id + '">' + x.id + '</a>',
      '12月' + x.date + '日', fmt(x.rlusd), fmt(x.fundMpt), fmt(allocatedOf(x))
    ]);

    // 1. 寄付
    const step1 = table(['日付', '寄付（RLUSD）', '基金分MPT', '使い道'], [['12月' + d.date + '日', fmt(d.rlusd), fmt(d.fundMpt), 'おむつの代金の 50%']], [1, 2], [donationTxs(d)]);
    // 2. 配分：Memo に元の寄付としてこの寄付のIDが書かれた配分・補充
    const mine = moves().filter(m => m.from === d.id);
    const left = round(d.fundMpt - sum(mine.map(m => m.amount)));
    const step2 = mine.length
      ? table(['日付', '避難所', '種類', '基金分MPT'],
        mine.map(m => ['12月' + m.date + '日', escape(SH[m.shelter].name), m.kind === '配分' ? '配分（在所者 ' + m.residents + '人）' : '補充（減った分）', fmt(m.amount)]),
        [3], mine.map(m => [{ t: 'Payment', from: ACC.fund, to: escape(SH[m.shelter].name), by: m.kind + '。Memo に元の寄付 ' + d.id }])) +
        note('まだ配分されていない基金分MPT：' + fmt(left) + (afterDeadline() ? '（締め切りの後、A市の発行用に返されました）' : '（基金の受け取り用で待機し、枠が減った避難所への補充に使われます）'))
      : note('まだ配分されていません。A市が避難所の在所者数に応じて配分し、枠が減った避難所に補充します。');
    // 3. 使い道：この寄付が配分された避難所での、基金分の支払い（累計）
    const shelters = [...new Set(mine.map(m => m.shelter))];
    const uses = used.filter(x => shelters.includes(x.shelter));
    const step3 = !mine.length ? note('配分された後に、避難所でのおむつの購入に使われます。')
      : uses.length ? table(['交換の日', '避難所', '事業者', '品目', '基金分MPT', '換金倍率', '事業者への支払い（RLUSD）'],
        uses.map(x => [exchangeDate(x), escape(SH[x.shelter].name), vendorName(x.vendor), D.items[x.item][0] + ' × ' + x.qty, fmt(x.fund), x.rate + '倍', fmt(round(x.fund * x.rate))]),
        [4, 5, 6], uses.map(x => [
          { t: 'Payment', from: escape(SH[x.shelter].name), to: vendorName(x.vendor), by: '交換の Batch（Memo に ' + x.id + '・避難所ID）' },
          { t: 'Payment', from: ACC.fund, to: vendorName(x.vendor), by: '換金。基金分 × 倍率（Memo に被害スコアと倍率）' }])) +
        '<p class="sum-line trace-sum">これらの避難所での支払いの累計<b class="num">' + fmt(round(sum(uses.map(x => x.fund * x.rate)))) + ' RLUSD</b></p>' +
        note('避難所の基金分の枠は、複数の寄付から配分された分を合わせて使います。ここには、この寄付が配分された避難所（' + shelters.map(i => escape(SH[i].name)).join('・') + '）での使い道の累計を出しています。倍率は納品先の避難所の被害の大きさで決まります。')
      : note('まだ使われていません。避難所が19:00に発注した物資が翌朝に届くと、事業者が基金分を換金します。');
    const steps = [
      ['寄付', '寄付者と A市が署名した寄付の Batch で、RLUSD が基金に入り、同じ額を裏付けにした基金分MPT が発行されました。', step1],
      ['避難所への配分', 'A市が基金分MPT を避難所に配りました。配分の取引の Memo に、元になった寄付のIDが残ります。', step2],
      ['おむつの購入と事業者への支払い', '避難所がおむつを買うと、代金の半分が基金分MPT で事業者に払われ、事業者は倍率を掛けた RLUSD に換金します。', step3]
    ];
    if (afterDeadline() && mine.length) steps.push(['締め切りの後', '基金分の換金の締め切りの後、避難所に残った枠は A市が回収（Clawback）しました。対応する RLUSD は基金の受け取り用に残り、寄付者には戻りません。', '']);
    const traceList = '<ol class="trace">' + steps.map(([title, lead, body], i) =>
      '<li><span class="trace-no num" aria-hidden="true">' + (i + 1) + '</span><div class="trace-body"><h3>' + title + '</h3><p class="trace-lead">' + lead + '</p>' + body + '</div></li>').join('') + '</ol>';

    return header(views.trace, '12月' + s.date + '日 時点') +
      facts([['寄付の合計', fmt(total), 'RLUSD'], ['事業者に支払われた額', fmt(paid), 'RLUSD'], ['基金に残っている額', fmt(round(total - paid)), 'RLUSD']]) +
      section('寄付の一覧', table(['寄付ID', '日付', '寄付（RLUSD）', '基金分MPT', '配分された基金分MPT'], donationRows, [2, 3, 4]), '寄付IDを選ぶと、その寄付の行き先を下に出します') +
      section(d.id + ' の行き先', traceList);
  }

  function render(focus = false) {
    const [route, id] = location.hash.slice(1).split('/');
    const page = views[route] ? route : 'give';
    menu.innerHTML = Object.entries(views).map(([key, label]) => '<li><button type="button" data-page="' + key + '"' + (key === page ? ' aria-current="page"' : '') + '><span class="ms" aria-hidden="true">' + (key === 'give' ? 'volunteer_activism' : 'route') + '</span>' + label + '</button></li>').join('');
    content.innerHTML = page === 'give' ? give() : trace(id);
    if (focus) content.querySelector('h1').focus();
  }
  menu.onclick = e => { const b = e.target.closest('[data-page]'); if (b) location.hash = b.dataset.page; };
  window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#give')) form = { step: 'input', amount: form.amount }; render(true); });
  content.oninput = e => {
    if (e.target.name !== 'amount') return;
    form.amount = Number(e.target.value) || 0;
    content.querySelector('#mpt-preview').textContent = fmt(fundMptOf(form.amount));
    content.querySelectorAll('[data-amount]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.amount === form.amount)));
  };
  content.onsubmit = e => { e.preventDefault(); form.step = 'confirm'; render(); content.querySelector('[data-sign]').focus(); };
  content.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.amount) { form.amount = +b.dataset.amount; render(); content.querySelector('[data-amount="' + form.amount + '"]').focus(); }
    else if (b.hasAttribute('data-back')) { form.step = 'input'; render(); content.querySelector('#amount').focus(); }
    else if (b.hasAttribute('data-sign')) {
      const id = 'DN-' + String(donations.length + 1).padStart(3, '0');
      donations.push({ id, rlusd: round(form.amount), fundMpt: fundMptOf(form.amount), date: scene().date });
      form = { step: 'done', amount: form.amount, done: id };
      render(); content.querySelector('.result').focus?.();
    }
    else if (b.hasAttribute('data-again')) { form = { step: 'input', amount: form.amount }; render(); content.querySelector('#amount').focus(); }
  };
  render();
})();
