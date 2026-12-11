import { describe, expect, it } from "vitest";
import { type Demand, type Offer, type SupplierAgent, allocate, negotiate } from "./dispatch.ts";

const prices = { water: 10, food: 20, diaper: 40 };
const units = (n: number) => Array.from({ length: n }, () => ({ citizenId: "C01", fund: 0 }));
// 発注額：S01 40（×1）、S02 30（×1.5）、S03 20（×2）
const demands: Demand[] = [
  { orderId: "O-1", shelterId: "S01", multiplier: 1, lines: [{ item: "diaper", units: units(1) }] },
  { orderId: "O-2", shelterId: "S02", multiplier: 1.5, lines: [{ item: "water", units: units(1) }, { item: "food", units: units(1) }] },
  { orderId: "O-3", shelterId: "S03", multiplier: 2, lines: [{ item: "food", units: units(1) }] },
];
const offer = (supplierId: "W01" | "W02", o: Partial<Offer> = {}): Offer => ({ supplierId, stock: { water: 9, food: 9, diaper: 9 }, maxStops: 2, exclude: [], ...o });
const pick = (a: ReturnType<typeof allocate>) => a.assignments.map((x) => [x.shelterId, x.supplierId, x.expected]);

describe("allocate", () => {
  it("倍率の高い避難所から、換金見込みの累計が少ない事業者へ", () => {
    // S03(40) → W01（同じなので ID 順）、S02(45) → W02、S01(40) → W01（40 < 45）
    expect(pick(allocate(demands, [offer("W01"), offer("W02")], {}, prices))).toEqual([["S03", "W01", 40], ["S02", "W02", 45], ["S01", "W01", 40]]);
  });

  it("前回までの累計も数える", () => {
    expect(pick(allocate(demands, [offer("W01"), offer("W02")], { W01: 100 }, prices))[0]).toEqual(["S03", "W02", 40]);
  });

  it("行けない避難所・回れる数・在庫を守り、満たせなければ品目ごとに分け、残りは割り当てない", () => {
    const a = allocate(demands, [offer("W01", { exclude: ["S03"], stock: { water: 9, food: 0, diaper: 9 } }), offer("W02", { maxStops: 1, stock: { food: 1 } })], {}, prices);
    expect(pick(a)).toEqual([["S03", "W02", 40], ["S02", "W01", 15], ["S01", "W01", 40]]);
    expect(a.unassigned).toEqual([{ orderId: "O-2", shelterId: "S02", item: "food", qty: 1 }]);
  });
});

describe("allocate の組み直し", () => {
  // おむつの合計は需要 10 ＝ 在庫 10。S01 のおむつ 6 は1社では足りず、W02 は S03 に行けない
  const tight: Demand[] = [
    { orderId: "O-1", shelterId: "S01", multiplier: 2, lines: [{ item: "water", units: units(4) }, { item: "food", units: units(4) }, { item: "diaper", units: units(6) }] },
    { orderId: "O-2", shelterId: "S02", multiplier: 1.5, lines: [{ item: "water", units: units(1) }, { item: "food", units: units(1) }, { item: "diaper", units: units(2) }] },
    { orderId: "O-3", shelterId: "S03", multiplier: 1, lines: [{ item: "water", units: units(1) }, { item: "food", units: units(1) }, { item: "diaper", units: units(2) }] },
  ];
  const offers = [offer("W01", { stock: { water: 9, food: 9, diaper: 5 } }), offer("W02", { stock: { water: 9, food: 9, diaper: 5 }, exclude: ["S03"] })];

  it("倍率の順では配り切れなくても、配り切れる組み合わせに組み直す", () => {
    const a = allocate(tight, offers, {}, prices);
    expect(a.unassigned).toEqual([]);
    const who = (sid: string) => a.assignments.filter((x) => x.shelterId === sid).map((x) => x.supplierId).sort();
    expect([who("S01"), who("S02"), who("S03")]).toEqual([["W01", "W02"], ["W02"], ["W01"]]);
    for (const w of ["W01", "W02"]) {
      const used = a.assignments.filter((x) => x.supplierId === w).flatMap((x) => x.lines).filter((l) => l.item === "diaper").reduce((n, l) => n + l.units.length, 0);
      expect(used).toBe(5);
    }
    expect(a.assignments[0]!.reason).toMatch(/^組み直し/);
  });

  it("配り切れる組み合わせがなければ、倍率の順の結果のまま", () => {
    const a = allocate(tight, [offers[0]!, { ...offers[1]!, stock: { water: 9, food: 9, diaper: 4 } }], {}, prices);
    expect(a.unassigned.length).toBeGreaterThan(0);
    expect(a.assignments.every((x) => !x.reason.startsWith("組み直し"))).toBe(true);
  });
});

describe("negotiate", () => {
  const agent = (supplierId: "W01" | "W02", nackOnce = false): SupplierAgent => {
    let nacked = false;
    return {
      supplierId,
      offer: () => offer(supplierId),
      review: () => {
        if (!nackOnce || nacked) return { ack: true };
        nacked = true;
        return { ack: false, reason: "在庫が減った", offer: offer(supplierId, { stock: {} }) };
      },
    };
  };

  it("全員が ACK すれば1回で確定する", () => {
    const c = negotiate(demands, [agent("W01"), agent("W02")], {}, prices);
    expect(c.rounds).toHaveLength(1);
    expect(c.assignments).toHaveLength(3);
    expect(c.planHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("NACK があれば条件を直してやり直す", () => {
    const c = negotiate(demands, [agent("W01", true), agent("W02")], {}, prices);
    expect(c.rounds.map((r) => r.replies.map((x) => x.ack))).toEqual([[false, true], [true, true]]);
    expect(c.assignments.every((a) => a.supplierId === "W02")).toBe(true);
  });
});
