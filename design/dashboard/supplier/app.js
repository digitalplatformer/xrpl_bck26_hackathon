// 事業者の画面：自分の事業所ID と、持っている物資の一覧だけを出す（2026-12-10 ユーザー指示）。
// 仕様（spec/layers/06）では事業者は画面を持たない自動応答のスタブ。この画面はデモで事業者の側を見せるためのもの。
// 物資のトークンは作らないので、在庫は事業者の手元の記録（台帳には載せない）。納品した数は交換の Batch の納品の記録（Memo）の累計
(() => {
  const { D, R, escape, sum, addr, table, section, header, note, scenes, exchanged, fmt } = window.party;
  // 場面の初めの在庫（デモ用の仮の値）。品目は3つ（06「品目」）
  const initialStock = [
    { water: 120, food: 80, diaper: 40 },
    { water: 100, food: 100, diaper: 30 }
  ];
  let vendor = 0;
  const content = document.getElementById('content');
  const scene = scenes(() => render());

  // デモ用：見る事業者の切り替え（本番では、ログインした事業者の分だけを出す）
  const sw = document.getElementById('vendor-switch');
  const drawSwitch = () => {
    sw.innerHTML = '<span class="demo-switch-label">見る事業者</span>' + R.vendors.map((v, i) => '<button type="button" data-vendor="' + i + '" aria-pressed="' + (i === vendor) + '">' + v.name + '</button>').join('');
  };
  sw.onclick = e => { const b = e.target.closest('[data-vendor]'); if (!b) return; vendor = +b.dataset.vendor; drawSwitch(); render(); };

  function render() {
    const v = R.vendors[vendor], s = scene();
    document.getElementById('place-name').textContent = v.name;
    const mine = exchanged(s).filter(x => x.vendor === vendor);
    const rows = Object.entries(D.items).map(([code, [name, price]]) => {
      const done = mine.filter(x => x.item === code);
      const delivered = sum(done.map(x => x.qty));
      return { code, name, price, delivered, stock: initialStock[vendor][code] - delivered, deliveries: [...new Set(done.map(x => x.id))] };
    });
    const idCard = '<div class="card id-card">' +
      '<div class="id-main"><span class="id-label">事業所ID</span><strong class="num" translate="no">' + v.id + '</strong></div>' +
      '<dl class="kv">' +
        '<div><dt>事業所名</dt><dd>' + escape(v.name) + '</dd></div>' +
        '<div><dt>台帳のアドレス</dt><dd class="num" translate="no">' + addr(v.name) + '</dd></div>' +
        '<div><dt>役割の証明</dt><dd><span class="badge"><span class="ms" aria-hidden="true">verified</span><span translate="no">ROLE:SUPPLIER</span></span>A市が発行</dd></div>' +
      '</dl></div>';
    const stockTable = table(
      ['品目', '分類のコード', '値段（USD）', '在庫（個）', '納品済み（個）'],
      rows.map(r => [
        r.name,
        '<code translate="no">' + r.code + '</code>',
        fmt(r.price),
        '<b class="num">' + r.stock + '</b>',
        String(r.delivered)
      ]),
      [2, 3, 4],
      rows.map(r => r.delivered ? r.deliveries.map(id => ({ t: 'AccountSet', from: v.name, by: '交換の Batch の納品の記録。Memo に ' + id + '・品目・数量・' + r.code })) : [])
    );
    content.innerHTML = header('物資の一覧', '12月' + s.date + '日 時点') +
      section('事業所', idCard) +
      section('持っている物資', stockTable +
        note('在庫は事業者の手元の記録で、台帳には載せません（物資のトークンは作らない）。納品済みの数は、避難所と署名した交換の Batch の納品の記録の累計です。値段は事業者が提示した一般的な値段（仮の値）。'));
  }
  drawSwitch();
  render();
})();
