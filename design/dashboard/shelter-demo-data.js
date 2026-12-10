window.shelterDemo = {
  // 品目は水・食料・おむつの3つ（spec/layers/04-shelter.md。分類のコード water・food・diaper）。値段は仮（1日の支援金 10 pt に対して）
  items: { water: ['水', 1], food: ['食料', 2], diaper: ['おむつ', 4] },
  daily: 10,                          // 1人1日分の支援金（市分。仮）
  fundRate: 0.5, fundItems: { diaper: true },   // 子ども基金はおむつの代金の半分
  // 本人の市分で払う額の目安（子ども基金の割引が効く前提）。申告できる量の上限に使う
  load(order) {
    return Object.keys(order || {}).reduce((s, k) => s + (order[k] || 0) * this.items[k][1] * (this.fundItems[k] ? 1 - this.fundRate : 1), 0);
  },
  initialPeople: () => ([
        { id: 'p1', name: '鈴木 ひかり', birth: '1990年5月10日', how: 'phone', until: '12月9日', order: { water: 2, food: 2 } },
        { id: 'p2', name: '佐藤 一郎', birth: '1945年1月20日', how: 'card', until: '12月9日', order: null },
        { id: 'p3', name: '高橋 さち', birth: '1987年8月3日', how: 'phone', until: '12月8日', order: { diaper: 2, food: 3 } },
        { id: 'p4', name: '田中 まさる', birth: '1950年11月12日', how: 'card', until: '12月3日', order: { diaper: 1, water: 1 }, byStaff: true },
        { id: 'p5', name: '伊藤 みのり', birth: '2001年2月14日', how: 'phone', until: '12月10日', order: null },
        { id: 'p6', name: '渡辺 けん', birth: '1962年6月30日', how: 'card', until: '12月9日', order: null }
      ])
};
