/**
 * 配達の割り振り（spec/layers/11-dispatch-agent.md）の規則で、いくつかのケースの配分を出す。
 * 避難所3つ（S01〜S03）、事業者2つ（W01・W02）。台帳とデータベースは使わない。
 *
 *   pnpm --filter @bck2026/api dispatch:cases
 */
import { type ItemCode, MULTIPLIERS, SHELTERS, type ShelterId, type SupplierId } from "@bck2026/config";
import { type Demand, type Offer, type SupplierAgent, negotiate } from "../src/dispatch.ts";
import { SETTINGS } from "../src/services.ts";

const prices = SETTINGS.prices;
const ITEMS: ItemCode[] = ["water", "food", "diaper"];

interface Case {
  title: string;
  /** 避難所ごとの発注（品目×数量）。発注が届いた順に並べる */
  orders: [ShelterId, Partial<Record<ItemCode, number>>][];
  /** 事業者の条件 */
  offers: Offer[];
  /** これまでの換金見込み額の累計 */
  cumulative?: Partial<Record<SupplierId, number>>;
  /** 1回目の割り当てに NACK する事業者と、出し直す条件 */
  nack?: { supplierId: SupplierId; reason: string; offer: Offer };
}

const offer = (supplierId: SupplierId, o: Partial<Offer> = {}): Offer => ({
  supplierId,
  stock: { ...SETTINGS.supplierOffer.stock },
  maxStops: SETTINGS.supplierOffer.maxStops,
  exclude: [],
  ...o,
});

const CASES: Case[] = [
  {
    title: "ケース1：在庫は十分。累計0から始める",
    orders: [
      ["S03", { water: 100, food: 50, diaper: 20 }],
      ["S02", { water: 80, food: 60, diaper: 30 }],
      ["S01", { water: 120, food: 90, diaper: 40 }],
    ],
    offers: [offer("W01"), offer("W02")],
  },
  {
    title: "ケース2：W01 のおむつが少なく、前日までの累計は W01 が多い",
    orders: [
      ["S01", { water: 120, food: 90, diaper: 40 }],
      ["S02", { water: 80, food: 60, diaper: 30 }],
      ["S03", { water: 100, food: 50, diaper: 20 }],
    ],
    offers: [offer("W01", { stock: { water: 500, food: 500, diaper: 25 } }), offer("W02", { stock: { water: 500, food: 500, diaper: 40 } })],
    cumulative: { W01: 30, W02: 0 },
  },
  {
    title: "ケース3：W02 は S01 に行けない。W01 は1か所しか回れない。W02 が1回目に NACK する",
    orders: [
      ["S01", { water: 120, food: 90, diaper: 40 }],
      ["S02", { water: 80, food: 60, diaper: 30 }],
      ["S03", { water: 100, food: 50, diaper: 20 }],
    ],
    offers: [offer("W01", { maxStops: 1 }), offer("W02", { exclude: ["S01"] })],
    nack: { supplierId: "W02", reason: "条件を出した後に食料の在庫が減った", offer: offer("W02", { exclude: ["S01"], stock: { water: 500, food: 70, diaper: 200 } }) },
  },
];

const units = (n: number) => Array.from({ length: n }, (_, i) => ({ citizenId: `C${i}`, fund: 0 }));
const fmtItems = (x: Partial<Record<ItemCode, number>>) => ITEMS.filter((i) => x[i]).map((i) => `${i} ${x[i]}`).join("・") || "（なし）";
const money = (v: number) => v.toFixed(2);

function run(c: Case) {
  const demands: Demand[] = c.orders.map(([sid, items], i) => ({
    orderId: `O-${i + 1}`,
    shelterId: sid,
    multiplier: MULTIPLIERS[SHELTERS[sid].damageClass],
    lines: ITEMS.filter((it) => items[it]).map((it) => ({ item: it, units: units(items[it]!) })),
  }));
  let nacked = false;
  const agents: SupplierAgent[] = c.offers.map((o) => ({
    supplierId: o.supplierId,
    offer: () => o,
    review: () => {
      if (c.nack?.supplierId === o.supplierId && !nacked) {
        nacked = true;
        return { ack: false, reason: c.nack.reason, offer: c.nack.offer };
      }
      return { ack: true };
    },
  }));
  const r = negotiate(demands, agents, c.cumulative ?? {}, prices);

  console.log(`\n=== ${c.title} ===`);
  console.log("需要（届いた順）");
  for (const d of demands) {
    const amount = d.lines.reduce((s, l) => s + prices[l.item] * l.units.length, 0);
    console.log(`  ${d.shelterId}  倍率×${d.multiplier}  ${fmtItems(Object.fromEntries(d.lines.map((l) => [l.item, l.units.length])))}  発注額 ${money(amount)}  見込み ${money(amount * d.multiplier)}`);
  }
  console.log(`累計（前日まで）  ${Object.entries(c.cumulative ?? {}).map(([k, v]) => `${k} ${money(v!)}`).join("、") || "なし"}`);
  r.rounds.forEach((round, i) => {
    console.log(`\n-- ${i + 1}回目 --`);
    for (const o of round.offers) console.log(`  条件 ${o.supplierId}：在庫 ${fmtItems(o.stock)}／回れる数 ${o.maxStops}${o.exclude.length ? `／行けない ${o.exclude.join("・")}` : ""}`);
    for (const a of round.allocation.assignments) {
      console.log(`  ${a.shelterId} → ${a.supplierId}  ${fmtItems(Object.fromEntries(a.lines.map((l) => [l.item, l.units.length])))}  見込み ${money(a.expected)}`);
      console.log(`      理由：${a.reason}`);
    }
    for (const u of round.allocation.unassigned) console.log(`  割り当てなし：${u.shelterId} ${u.item} ${u.qty}`);
    console.log(`  返事：${round.replies.map((x) => `${x.supplierId} ${x.ack ? "ACK" : `NACK（${x.reason}）`}`).join("、")}`);
  });
  console.log("\n確定");
  const total: Record<string, number> = { ...(c.cumulative ?? {}) } as Record<string, number>;
  for (const a of r.assignments) {
    console.log(`  ${a.shelterId} → ${a.supplierId}  ${fmtItems(Object.fromEntries(a.lines.map((l) => [l.item, l.units.length])))}`);
    total[a.supplierId] = (total[a.supplierId] ?? 0) + a.expected;
  }
  for (const u of r.unassigned) console.log(`  割り当てなし（翌日に伝え直す）：${u.shelterId} ${u.item} ${u.qty}`);
  console.log(`累計（割り振りの後）  ${Object.entries(total).map(([k, v]) => `${k} ${money(v)}`).join("、")}`);
}

for (const c of CASES) run(c);
