// 台帳の記録（デモ用の操作の「台帳の記録を表示する」で出す部品）。各アプリの app.js より前に読む。
// 各アプリが window.demoLedger(見出し, [{ label, txs }]) で HTML を作る。表の列は window.demoTxCell(txs)、列の見出しは window.demoLedgerHead。
// tx：{ t: トランザクションの種類, from → to: お金・証明が動く向き（to がないときは空）, what: 中身, by: 実際に送る人・署名する人（委任など） }
// アドレスは名前から作る仮の値（デモ用。台帳とは通信しない）。
// 表示するハッシュは行ごとの仮の値（同じ値が別の行に並ぶと「同じ取引」に見えるため。2026-12-07 レビュー）。
// リンク先は、同じ種類の取引をチームがテストネットで実際に送ったもの（codes/check-xrpl/results、2026-12-02〜03）。
// 運用したときの見え方を伝えるため（2026-12-07 ユーザー指示）。デモの額・アカウントとは一致しない。テストネットがリセットされると開けなくなる
(function () {
  var B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  var EXPLORER = 'https://testnet.xrpl.org/transactions/';
  // 検証の ID と、そのとき送った取引（成功したもの）
  var REAL = {
    holderAuth: '70E40CE56330B04AB6291053C3AF0DBF37A8A6ACE879565903369C5A72C3F314',      // M-4 市民の申し込み
    issuerAuth: '4E35CB97D3A3FAF05513D09D33EE26F6EF13442905A5AF693902CBEB23E74215',      // D-1 受付端末が発行用の名前で MPTokenAuthorize
    issue: '593A9B022F3FA4D74C44A4C7957501627483ED29F9D4EECDD4E9BE2FD4F8EDAB',           // M-6 発行用 → 給付用（発行）
    mptReturn: '2FCBC77992DA0325FC9640F45C47B5EC5BC31B1839CD2F89542ED8797887FE27',       // M-8 事業者 → 発行用（返却）
    clawback: '633280B7F01EB39D218F88321EB23723271EB3E9936BFB6CB953A757E9B7DF35',        // M-9 Clawback
    grantCreate: '8FE8E11EB863090284DEA829546CA00667F6456C6A6AC1167CBD252A5F4D5FEA',     // D-2 受付端末が給付用の名前でMPTのエスクローを作る
    grantFinish: 'B27E4F7B5684577728B0124BA9151CC8787DA4FC395140744219C373AB2CB1D4',     // E-5 宛先以外（避難所）が完了できる（04 の 19:00 の完了と同じ形）
    grantCancel: '2188ED011B59370A2711A1F0C66DD4F7B64F09DF3C6F2800B97518D356E89E42',     // E-7 期限切れを第三者が戻せる
    donorCreate: '47E3D62183E337F6F6E1FF72838463F1A5F0B75AD3DC2671C20B6FCAC0BD45CA',     // R-7 RLUSD をエスクローに入れる
    donorFinish: '0C445C71DDBF015523091562B3B0CF05414924A1E0C45B8166D788AFC0694AD9',     // R-7 RLUSD のエスクローを完了
    donorCancel: 'E9E11A433A8BF4C3CFC91A9495C02F65977D8AA5FAD0EB24D2246AB1C6E2B6D6',     // R-7 RLUSD のエスクローを取り消す
    rlusdPay: 'F5C595EA8AF53DF79222A343D76DF9E49DFE5B32540ABE04B456118A332E3C13',        // R-1 RLUSD の Payment（換金の支払い・寄付者への返金）
    collect: '25FD5466C6966AF52115AC5042372971D65E3A2F9530505D710650C232623039',         // D-3 避難所が市民の名前でMPTを自分宛てに送る
    mptPay: 'FF3A1A6C77033FDC4AEEC9FED27B7D9AA51AA1AFD7D8343646600C670F01DF18',          // M-6 給付用 → 市民（MPT の Payment）。交換の Batch の中の Payment に当てる
    // 換金の RLUSD の支払いは rlusdPay に当てる。交換・換金の Batch の検証（B-7・B-8）は旧設計の中身なので使わない
    delegatePay: '8DFC42B18420908F34543AEF29466F7BA0D6D30D9910C509B45A96E47FF28746',     // D-3 市民 → 避難所に Payment を委任
    delegateAccept: '488A056104673D6BD42F1F3601C7ABEE67A1077E8C923C646F5DAE19A749587E',  // D-7 市民 → アプリに CredentialAccept を委任
    credCreate: '4E715908D1AE5DF9F902EA3DAB37F0A7C068FD0A415E4180F8FD55494790937A',      // D-1 受付端末が発行用の名前で CredentialCreate
    credAccept: '1728B33B3BED950123D1B50DF0DC5FA81E4F8925ADAB809A89BD2B4EEED7CE59',      // C-1 市民が受諾
    credAcceptDelegated: '5251063FDF88C487CC7D82B479E0B85CD327F49C09318986CB4377D1AB31B1A2', // D-7 アプリが市民の名前で受諾
    credDelete: 'DDEBB210B48FF877D15293390A94373EA156774414D3BB189B0BAF0FBD812AF5'       // C-4 発行者が取り消す
  };
  function has(s, w) { return String(s || '').indexOf(w) >= 0; }
  // デモの1件に、同じ種類の実際の取引を当てる
  function real(x) {
    var all = [x.from, x.to, x.what, x.by].join(' '), donor = has(all, '子ども基金') || has(all, '寄付');
    switch (x.t) {
      case 'MPTokenAuthorize': return x.from === '市の発行用' ? REAL.issuerAuth : REAL.holderAuth;
      case 'EscrowCreate': return donor ? REAL.donorCreate : REAL.grantCreate;
      case 'EscrowFinish': return donor ? REAL.donorFinish : REAL.grantFinish;
      case 'EscrowCancel': return donor ? REAL.donorCancel : REAL.grantCancel;
      case 'Clawback': return REAL.clawback;
      case 'DelegateSet': return has(x.what, 'Payment') ? REAL.delegatePay : REAL.delegateAccept;
      case 'CredentialCreate': return REAL.credCreate;
      case 'CredentialAccept': return has(x.by, '委任') ? REAL.credAcceptDelegated : REAL.credAccept;
      case 'CredentialDelete': return REAL.credDelete;
      case 'Payment':
        if (x.to === '市の発行用') return REAL.mptReturn;
        if (x.from === '市の発行用') return REAL.issue;
        if (has(x.from, '自主財源') || has(x.from, '基金の受け取り用') || donor) return REAL.rlusdPay;   // RLUSD：換金の支払い・寄付者への返金
        if (has(all, 'XRP') || has(all, '交換') || has(x.to, '事業者')) return REAL.mptPay;            // 交換の Batch の中の Payment
        return REAL.collect;
    }
    return '';
  }
  function hash(str, n, abc) {
    var h = 2166136261, out = '';
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    for (var j = 0; j < n; j++) { h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; out += abc[h % abc.length]; }
    return out;
  }
  function addr(name) { var x = hash(name, 7, B58); return 'r' + x.slice(0, 3) + '…' + x.slice(3); }
  // ハッシュ（前後4文字）と外部リンクの印。新しいタブでテストネットのエクスプローラーを開く
  var ICON = '<svg class="tx-ext" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M9 2h5v5M14 2 7.5 8.5M12 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function txid(seed) { var x = hash(seed, 8, '0123456789ABCDEF'); return x.slice(0, 4) + '…' + x.slice(4); }
  function link(x, cls, seed) {
    var h = real(x), id = '<span translate="no">' + txid(seed) + '</span>';
    if (!h) return '<small class="' + cls + '">' + id + '</small>';
    return '<a class="' + cls + '" href="' + EXPLORER + h + '" target="_blank" rel="noopener" aria-label="' + x.t + ' の実際の取引をエクスプローラーで開く（新しいタブ）">' + id + ICON + '</a>';
  }
  function acct(name) { return name ? '<span class="tx-acct">' + name + '<small translate="no">' + addr(name) + '</small></span>' : ''; }
  var NOTE = 'リンク先は同じ種類の実際の取引（テストネット）';
  window.demoLedgerHead = '台帳の記録<small class="ledger-note">' + NOTE + '</small>';
  window.demoLedger = function (title, groups) {
    return '<div class="ledger"><p class="ledger-title">台帳の記録<span>' + title + '</span></p><p class="ledger-note">' + NOTE + '</p>' + groups.map(function (g) {
      return (g.label ? '<p class="tx-group">' + g.label + '</p>' : '') + '<ol class="tx-list">' + g.txs.map(function (x) {
        return '<li><code translate="no">' + x.t + '</code><span class="tx-route">' + acct(x.from) + (x.to ? '<span class="tx-arrow" aria-label="から">→</span>' + acct(x.to) : '') + '</span>' +
          '<span class="tx-what">' + (x.what || '') + (x.by ? '<small>' + x.by + '</small>' : '') + '</span>' + link(x, 'tx-id', title + x.t + x.from + x.to + x.what + x.by) + '</li>';
      }).join('') + '</ol>';
    }).join('') + '</div>';
  };
  // 既存の表の行に「台帳の記録」の列として足す版（2026-12-07 ユーザー指摘「既存の表に追加したほうがわかりやすい」）。
  // 額はその行のほかの列にあるので繰り返さない。1行に複数のトランザクションがあれば、起きる順に並べる
  window.demoTxCell = function (txs) {
    if (!txs || !txs.length) return '';
    return '<ul class="tx-cell">' + txs.map(function (x) {
      return '<li><span class="tx-cell-head"><code translate="no">' + x.t + '</code>' + link(x, 'tx-hash', x.t + x.from + x.to + (x.what || '') + (x.by || '')) + '</span><span class="tx-cell-route"><span>' + x.from + '</span>' +
        (x.to ? '<span class="tx-arrow" aria-label="から">→</span><span>' + x.to + '</span>' : '') + '</span>' +
        (x.by ? '<small>' + x.by + '</small>' : '') + '</li>';
    }).join('') + '</ul>';
  };
})();
