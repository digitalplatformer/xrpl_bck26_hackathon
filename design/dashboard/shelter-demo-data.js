// 3画面（市町村・避難所・受益者アプリ）で共有するデモの値。spec/layers/08-demo-and-submission.md「期限と給付量」「デモの規模」に合わせる（2026-12-10）
// 額はすべて USD（1 MPT ＝ 1 USD、AssetScale ＝ 2）。表示は fmt() で小数2桁にそろえる
window.shelterDemo = {
  // 品目は水・食料・おむつの3つ（04。分類のコード water・food・diaper）。
  // 値段は単価表ではなく、事業者が提示した一般的な値段をデモ用に固定したもの（06「値段」。仮の値）
  items: { water: ['水', 0.10], food: ['食料', 0.20], diaper: ['おむつ', 0.40] },
  daily: 1.00,                        // 給付の基本量：1人1日 1 USD（08）
  fundRate: 0.5, fundItems: { diaper: true },   // 割引率：おむつの代金の50%を基金分から払う（08）

  // 被害区分と倍率（03・07・08）。小 0〜39 ＝1、中 40〜69 ＝1.5、大 70以上 ＝2。最大の倍率は2で固定
  levels: [['小', 0, 1], ['中', 40, 1.5], ['大', 70, 2]],
  maxRate: 2,
  levelOf(score) { const l = this.levels.filter(x => score >= x[1]).pop(); return { level: l[0], rate: l[2] }; },

  // 寄付（08）：2件、各 20 USD。基金分MPTは各 10（最大の倍率2で見積もる：10 × 2 ＝ 20 ≤ 20）
  donations: [{ id: 'DN-001', rlusd: 20, fundMpt: 10 }, { id: 'DN-002', rlusd: 20, fundMpt: 10 }],
  cityBudget: 60,                     // 自主財源用に送るRLUSD（市分MPTは最大 60 ÷ 2 ＝ 30）
  grantRefill: 6,                     // 給付用への補充：給付用1つあたり市分MPT 6

  // 避難所3か所。地区の被害区分が大・中・小でそろう（08。市町村の地図の地区と同じ）
  shelters: [
    { id: 'S01', name: 'A市立第一小学校', district: '南部地区', score: 86 },
    { id: 'S02', name: '中央公民館', district: '中央地区', score: 47 },
    { id: 'S03', name: '北部体育館', district: '北部地区', score: 22 }
  ],
  // 基金分の配分（08・Q22）：在所者数に比例して配り（1人あたり fundPerPerson）、枠が減った避難所に補充する。
  // 配らなかった分は基金の受け取り用に残し、補充に使う（20 ＝ 配分 6人 × 2 ＝ 12 ＋ 補充の残り 8）
  fundPerPerson: 2,

  // 本人の市分で払う額の目安。fundLeft（避難所の基金分の枠の残り）が足りる分だけ割引が効く（04「負担の割り振り」）。
  // fundLeft を渡さないときは割引が効く前提で数える（受益者アプリのゲージ用）
  load(order, fundLeft) {
    let fundNeed = 0, total = 0;
    Object.keys(order || {}).forEach(k => {
      const price = (order[k] || 0) * this.items[k][1];
      total += price;
      if (this.fundItems[k]) fundNeed += price * this.fundRate;
    });
    const fund = fundLeft == null ? fundNeed : Math.min(fundNeed, Math.max(0, fundLeft));
    return this.round(total - fund);
  },
  // 本人が今使える市分：前日までの残り（balance）＋ 今日の給付（04：届かなかった分は残高に残り、翌日以降に使える）
  available(p) { return this.round((p.balance || 0) + this.daily); },
  round: v => Math.round(v * 100) / 100,
  fmt: v => (Math.round(v * 100) / 100).toFixed(2),

  // 市民 6人（C01〜C06。08）。各避難所に1人以上。アプリを持つ人（phone）と持たない人（card）を両方含む。
  // 申告しない人を1人含む（C02：給付の失効を見せるため）。balance は前日までの市分の残り
  initialPeople: () => ([
        { id: 'p1', cid: 'C01', shelter: 'S01', name: '鈴木 ひかり', birth: '1990年5月10日', how: 'phone', until: '12月9日', balance: 0.30, order: { water: 2, food: 2 } },
        { id: 'p2', cid: 'C02', shelter: 'S01', name: '佐藤 一郎', birth: '1945年1月20日', how: 'card', until: '12月9日', balance: 0, order: null },
        { id: 'p3', cid: 'C03', shelter: 'S01', name: '高橋 さち', birth: '1987年8月3日', how: 'phone', until: '12月8日', balance: 0, order: { diaper: 2, food: 1 } },
        { id: 'p4', cid: 'C04', shelter: 'S01', name: '田中 まさる', birth: '1950年11月12日', how: 'card', until: '12月3日', balance: 0, order: { diaper: 1, water: 1 }, byStaff: true, staffId: 'ST-01' },
        { id: 'p5', cid: 'C05', shelter: 'S02', name: '伊藤 みのり', birth: '2001年2月14日', how: 'phone', until: '12月10日', balance: 0, order: { water: 1, food: 2 } },
        { id: 'p6', cid: 'C06', shelter: 'S03', name: '渡辺 けん', birth: '1962年6月30日', how: 'card', until: '12月9日', balance: 0, order: { food: 2 }, byStaff: true, staffId: 'ST-03' }
      ])
};
