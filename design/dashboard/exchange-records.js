// 交換の記録（配達ごと）と、基金分MPTの配分・補充の記録。寄付者・事業者の画面が読む。
// 市町村画面（municipality/app.js の sim）が 04 の規則で再現した 12月3日〜5日の発注の結果を、そのまま写したもの（2026-12-10）。
// 市町村画面の値を変えたら、ここも写し直す（scratch で sim を node で動かして出力した）。
// rows：day は発注の日（1 ＝ 12月3日）。交換（物資が届く）と換金は翌日（12月 day+3 日）。
//       shelter は D.shelters の並び（0 ＝ 第一小学校）、vendor は 0 ＝ 事業者X・1 ＝ 事業者Y。
//       fund ＝ 基金分MPT、city ＝ 市分MPT、rate ＝ 交換の時点の倍率
// fundMoves：基金の受け取り用 → 避難所。date は 12月の日、from は Memo に書く元の寄付のID
window.exchangeRecords = {
  vendors: [
    { name: '事業者X', id: 'SUP-01' },
    { name: '事業者Y', id: 'SUP-02' }
  ],
  rows: [
    { id: 'D-1203-1X', day: 1, shelter: 0, vendor: 0, item: 'water', qty: 2, fund: 0, city: 0.2, rate: 2 },
    { id: 'D-1203-1Y', day: 1, shelter: 0, vendor: 1, item: 'water', qty: 1, fund: 0, city: 0.1, rate: 2 },
    { id: 'D-1203-1X', day: 1, shelter: 0, vendor: 0, item: 'food', qty: 1, fund: 0, city: 0.2, rate: 2 },
    { id: 'D-1203-1Y', day: 1, shelter: 0, vendor: 1, item: 'food', qty: 2, fund: 0, city: 0.4, rate: 2 },
    { id: 'D-1203-1X', day: 1, shelter: 0, vendor: 0, item: 'diaper', qty: 2, fund: 0.4, city: 0.4, rate: 2 },
    { id: 'D-1203-1Y', day: 1, shelter: 0, vendor: 1, item: 'diaper', qty: 1, fund: 0.2, city: 0.2, rate: 2 },
    { id: 'D-1203-2Y', day: 1, shelter: 1, vendor: 1, item: 'water', qty: 1, fund: 0, city: 0.1, rate: 1.5 },
    { id: 'D-1203-2X', day: 1, shelter: 1, vendor: 0, item: 'food', qty: 1, fund: 0, city: 0.2, rate: 1.5 },
    { id: 'D-1203-2Y', day: 1, shelter: 1, vendor: 1, item: 'food', qty: 1, fund: 0, city: 0.2, rate: 1.5 },
    { id: 'D-1203-3X', day: 1, shelter: 2, vendor: 0, item: 'food', qty: 1, fund: 0, city: 0.2, rate: 1 },
    { id: 'D-1203-3Y', day: 1, shelter: 2, vendor: 1, item: 'food', qty: 1, fund: 0, city: 0.2, rate: 1 },
    { id: 'D-1204-1X', day: 2, shelter: 0, vendor: 0, item: 'water', qty: 1, fund: 0, city: 0.1, rate: 2 },
    { id: 'D-1204-1Y', day: 2, shelter: 0, vendor: 1, item: 'water', qty: 1, fund: 0, city: 0.1, rate: 2 },
    { id: 'D-1204-1X', day: 2, shelter: 0, vendor: 0, item: 'food', qty: 1, fund: 0, city: 0.2, rate: 2 },
    { id: 'D-1204-1Y', day: 2, shelter: 0, vendor: 1, item: 'food', qty: 1, fund: 0, city: 0.2, rate: 2 },
    { id: 'D-1204-1X', day: 2, shelter: 0, vendor: 0, item: 'diaper', qty: 1, fund: 0.2, city: 0.2, rate: 2 },
    { id: 'D-1204-1Y', day: 2, shelter: 0, vendor: 1, item: 'diaper', qty: 1, fund: 0.2, city: 0.2, rate: 2 },
    { id: 'D-1204-2X', day: 2, shelter: 1, vendor: 0, item: 'food', qty: 1, fund: 0, city: 0.2, rate: 1.5 },
    { id: 'D-1204-2Y', day: 2, shelter: 1, vendor: 1, item: 'food', qty: 1, fund: 0, city: 0.2, rate: 1.5 },
    { id: 'D-1204-3X', day: 2, shelter: 2, vendor: 0, item: 'diaper', qty: 1, fund: 0.2, city: 0.2, rate: 1 },
    { id: 'D-1204-3Y', day: 2, shelter: 2, vendor: 1, item: 'water', qty: 1, fund: 0, city: 0.1, rate: 1 },
    { id: 'D-1205-1X', day: 3, shelter: 0, vendor: 0, item: 'water', qty: 1, fund: 0, city: 0.1, rate: 2 },
    { id: 'D-1205-1Y', day: 3, shelter: 0, vendor: 1, item: 'water', qty: 1, fund: 0, city: 0.1, rate: 2 },
    { id: 'D-1205-1X', day: 3, shelter: 0, vendor: 0, item: 'diaper', qty: 1, fund: 0.2, city: 0.2, rate: 2 },
    { id: 'D-1205-2Y', day: 3, shelter: 1, vendor: 1, item: 'water', qty: 1, fund: 0, city: 0.1, rate: 2 },
    { id: 'D-1205-3X', day: 3, shelter: 2, vendor: 0, item: 'food', qty: 1, fund: 0, city: 0.2, rate: 1 }
  ],
  fundMoves: [
    { date: 3, shelter: 0, kind: '配分', amount: 8, from: 'DN-001', residents: 4 },
    { date: 3, shelter: 1, kind: '配分', amount: 2, from: 'DN-001', residents: 1 },
    { date: 3, shelter: 2, kind: '配分', amount: 2, from: 'DN-002', residents: 1 },
    { date: 4, shelter: 0, kind: '補充', amount: 0.6, from: 'DN-002' },
    { date: 5, shelter: 0, kind: '補充', amount: 0.4, from: 'DN-002' },
    { date: 5, shelter: 2, kind: '補充', amount: 0.2, from: 'DN-002' }
  ],
  // デモの場面（市町村画面と同じ4つ）。day より前の発注分は、交換・換金が済んでいる
  scenes: [
    { date: 3, day: 1, label: '初回の注文前' },
    { date: 4, day: 2, label: '初回の換金後' },
    { date: 5, day: 3, label: '2回目の換金後' },
    { date: 9, day: 7, label: '換金の締め切り後' }
  ]
};
