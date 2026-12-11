/**
 * 配達の割り振り（spec/layers/11-dispatch-agent.md）の規則で、5日間の配分を出す。
 * 避難所3つ（S01〜S03）、事業者2つ（W01・W02）。台帳とデータベースは使わない。
 *
 * - 倍率は被害スコアの事前データ（SETTINGS.initialScores と scoreByDay、07）から日ごとに決める。
 *   N日目の昼の倍率は、N-1日目の夜のバッチのスコア。1日目は初期値
 * - どのケースも「配り切れる量」：品目ごとの需要の合計が2社の在庫の合計以下で、回れる数も足りる
 * - 事業者の在庫は毎日もとに戻る（前の日の配達は翌朝に届き終わっている前提）
 * - 換金見込み額の累計は日をまたいで持ち越す
 *
 *   pnpm --filter @bck2026/api dispatch:cases
 */
import { type ItemCode, MULTIPLIERS, SHELTERS, type ShelterId, type SupplierId } from "@bck2026/config";
import { type Demand, type Offer, type SupplierAgent, negotiate } from "../src/dispatch.ts";
import { damageClassOf } from "../src/rules.ts";
import { SETTINGS } from "../src/services.ts";

const prices = SETTINGS.prices;
const ITEMS: ItemCode[] = ["water", "food", "diaper"];
const SIDS: ShelterId[] = ["S01", "S02", "S03"];
const DAYS = SETTINGS.maxDays;

type Items = Partial<Record<ItemCode, number>>;

interface Case {
  title: string;
  /** 避難所ごとの1日の発注（毎日同じ） */
  orders: Record<ShelterId, Items>;
  offers: Offer[];
}

/** N日目（1から）の昼の被害スコア */
function scoreOf(sid: ShelterId, day: number): number {
  const cls = SHELTERS[sid].damageClass;
  return day === 1 ? SETTINGS.initialScores[cls] : SETTINGS.scoreByDay[cls][day - 2]!;
}
const multiplierOf = (sid: ShelterId, day: number) => MULTIPLIERS[damageClassOf(scoreOf(sid, day))];

const offer = (supplierId: SupplierId, o: Partial<Offer> = {}): Offer => ({
  supplierId,
  stock: { ...SETTINGS.supplierOffer.stock },
  maxStops: SETTINGS.supplierOffer.maxStops,
  exclude: [],
  ...o,
});

/** 1人1日の申告（市分 1 USD 分：水2・食料2・おむつ1 = 0.2 + 0.4 + 0.4） */
const perPerson = (n: number): Items => ({ water: 2 * n, food: 2 * n, diaper: n });

const CASES: Case[] = [
  {
    title: "ケースA：デモの人数（S01 4人・S02 1人・S03 1人）。在庫は既定（水500・食料500・おむつ200）",
    orders: { S01: perPerson(4), S02: perPerson(1), S03: perPerson(1) },
    offers: [offer("W01"), offer("W02")],
  },
  {
    title: "ケースB：50倍の人数（S01 200人・S02 50人・S03 50人）。S01 は1社でちょうど満たせる",
    orders: { S01: perPerson(200), S02: perPerson(50), S03: perPerson(50) },
    offers: [offer("W01"), offer("W02")],
  },
  {
    title: "ケースC：ぎりぎり。おむつの需要の合計＝2社の在庫の合計（400）で、S01 のおむつは1社では足りない。W02 は S03 に行けない",
    orders: {
      S01: { water: 400, food: 400, diaper: 240 },
      S02: { water: 100, food: 100, diaper: 80 },
      S03: { water: 100, food: 100, diaper: 80 },
    },
    offers: [offer("W01"), offer("W02", { exclude: ["S03"] })],
  },
];

const units = (n: number) => Array.from({ length: n }, (_, i) => ({ citizenId: `C${i}`, fund: 0 }));
const fmt = (x: Items) => ITEMS.filter((i) => x[i]).map((i) => `${i} ${x[i]}`).join("・") || "（なし）";
const money = (v: number) => v.toFixed(2);
const sum = (xs: Items[], i: ItemCode) => xs.reduce((s, x) => s + (x[i] ?? 0), 0);

function run(c: Case) {
  console.log(`\n=== ${c.title} ===`);
  // 配り切れる量かを先に確かめる
  const need = Object.values(c.orders);
  for (const i of ITEMS) {
    const d = sum(need, i), s = sum(c.offers.map((o) => o.stock), i);
    console.log(`  ${i}：需要 ${d} ／ 在庫の合計 ${s}${d > s ? "  ← 足りない" : ""}`);
  }
  for (const sid of SIDS) {
    const amount = ITEMS.reduce((s, i) => s + prices[i] * (c.orders[sid][i] ?? 0), 0);
    console.log(`  ${sid}：${fmt(c.orders[sid])}  発注額 ${money(amount)}`);
  }

  const cumulative: Partial<Record<SupplierId, number>> = {};
  let allDelivered = true;
  for (let day = 1; day <= DAYS; day++) {
    const demands: Demand[] = SIDS.map((sid, i) => ({
      orderId: `D${day}-${i + 1}`,
      shelterId: sid,
      multiplier: multiplierOf(sid, day),
      lines: ITEMS.filter((it) => c.orders[sid][it]).map((it) => ({ item: it, units: units(c.orders[sid][it]!) })),
    }));
    const agents: SupplierAgent[] = c.offers.map((o) => ({ supplierId: o.supplierId, offer: () => o, review: () => ({ ack: true }) }));
    const r = negotiate(demands, agents, cumulative, prices);
    const rates = SIDS.map((sid) => `${sid} ${scoreOf(sid, day)}→×${multiplierOf(sid, day)}`).join("、");
    console.log(`\n  ${day}日目  倍率：${rates}`);
    for (const a of r.assignments) {
      const items = Object.fromEntries(a.lines.map((l) => [l.item, l.units.length]));
      console.log(`    ${a.shelterId} → ${a.supplierId}  ${fmt(items)}  見込み ${money(a.expected)}`);
      cumulative[a.supplierId] = (cumulative[a.supplierId] ?? 0) + a.expected;
    }
    for (const u of r.unassigned) console.log(`    割り当てなし：${u.shelterId} ${u.item} ${u.qty}`);
    if (r.unassigned.length) allDelivered = false;
    console.log(`    累計：${c.offers.map((o) => `${o.supplierId} ${money(cumulative[o.supplierId] ?? 0)}`).join("、")}`);
  }
  const w = c.offers.map((o) => cumulative[o.supplierId] ?? 0);
  console.log(`\n  結果：${allDelivered ? "5日とも配り切れた" : "配り切れない日があった"}。5日間の累計の差 ${money(Math.abs(w[0]! - w[1]!))}（${money((Math.abs(w[0]! - w[1]!) / (w[0]! + w[1]!)) * 100)}％）`);
}

for (const c of CASES) run(c);
