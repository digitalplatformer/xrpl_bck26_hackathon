// 寄付者・事業者の画面で共通に使う部品。表・節・見出しの形は市町村画面（municipality/app.js）にそろえる。
// 場面（12月3日・4日・5日・9日）は市町村画面と同じ。デモ帯の .demo-scenes に描く
(() => {
  const D = window.shelterDemo, R = window.exchangeRecords;
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sum = values => values.reduce((a, b) => a + b, 0);

  // 台帳のアドレス（デモ用の仮の値）。shared/ledger.js と同じ作り方なので、台帳の記録の列と同じ値になる
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  function hash(str, n) {
    let h = 2166136261, out = '';
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    for (let j = 0; j < n; j++) { h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; out += B58[h % B58.length]; }
    return out;
  }
  const addr = name => { const x = hash(name, 7); return 'r' + x.slice(0, 3) + '…' + x.slice(3); };

  // lg：行ごとのトランザクション（「台帳の記録を表示する」のときだけ見える列）
  function table(columns, rows, numeric = [], lg = null) {
    const th = (v, i) => '<th scope="col"' + (numeric.includes(i) ? ' class="n"' : '') + '>' + v + '</th>';
    const td = (v, i) => '<td' + (numeric.includes(i) ? ' class="n"' : '') + '>' + v + '</td>';
    const lgHead = lg ? '<th scope="col" class="lg">' + window.demoLedgerHead + '</th>' : '';
    const lgCell = r => lg ? '<td class="lg">' + (window.demoTxCell(lg[r]) || '—') + '</td>' : '';
    return '<div class="table-wrap"><table><thead><tr>' + columns.map(th).join('') + lgHead + '</tr></thead><tbody>' +
      rows.map((row, r) => '<tr>' + row.map(td).join('') + lgCell(r) + '</tr>').join('') + '</tbody></table></div>';
  }
  const section = (title, body, sub = '') => '<section class="section"><div class="section-head"><h2>' + title + '</h2>' + (sub ? '<p>' + sub + '</p>' : '') + '</div><div class="section-body">' + body + '</div></section>';
  const header = (title, sub = '') => '<header class="page-head"><div><h1 tabindex="-1">' + title + '</h1>' + (sub ? '<p>' + sub + '</p>' : '') + '</div></header>';
  const note = text => '<p class="note">' + text + '</p>';
  const facts = items => '<dl class="summary facts">' + items.map(([label, value, unit]) => '<div class="card stat"><dt>' + label + '</dt><dd><span class="num">' + value + '</span><small>' + unit + '</small></dd></div>').join('') + '</dl>';

  // 場面のボタン。押すと onPick(番号) を呼ぶ。済んだ場面はチェック、いまの場面は aria-current（市町村・避難所と同じ形）
  function scenes(onPick) {
    const list = document.getElementById('scenes');
    let now = 2;
    const draw = () => {
      list.innerHTML = R.scenes.map((s, i) => '<li class="' + (i < now ? 'done' : '') + '"><button type="button" data-stage="' + i + '"' + (i === now ? ' aria-current="step"' : '') + '>' +
        '<span class="no num">' + (i < now ? '<span class="ms" aria-hidden="true">check</span>' : i + 1) + '</span>' + s.label + '<span class="time num">12月' + s.date + '日</span></button></li>').join('');
    };
    list.onclick = e => { const b = e.target.closest('[data-stage]'); if (!b) return; now = +b.dataset.stage; draw(); onPick(now); };
    draw();
    return () => R.scenes[now];
  }
  // 場面の時点で交換・換金が済んでいる配達（19:00 の発注の翌朝に届き、その日に換金する）
  const exchanged = scene => R.rows.filter(x => x.day < scene.day);
  const exchangeDate = x => '12月' + (x.day + 3) + '日';

  window.party = { D, R, escape, sum, addr, table, section, header, note, facts, scenes, exchanged, exchangeDate, fmt: D.fmt, round: D.round };
})();
