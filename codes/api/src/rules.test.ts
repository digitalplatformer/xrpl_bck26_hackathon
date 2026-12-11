import { describe, expect, it } from "vitest";
import { damageClassOf, escrowSchedule, planOrder, planRedeem, scoreAt, scoreHistory, settleDelivery } from "./rules.ts";

const prices = { water: 0.1, food: 0.2, diaper: 0.4 };
const rule = { prices, discount: { item: "diaper" as const, rate: 0.5 }, fundLeft: 1, suppliers: ["W01", "W02"] as ("W01" | "W02")[] };

describe("escrowSchedule", () => {
  it("日ごとに、その日の開始から終わり＋猶予までのエスクローを作る", () => {
    expect(escrowSchedule(1000, 2, 60, 10)).toEqual([
      { day: 1, finishAfter: 1000, cancelAfter: 1070 },
      { day: 2, finishAfter: 1060, cancelAfter: 1130 },
    ]);
  });
});

describe("planOrder", () => {
  it("おむつの半分を基金が払い、本人の負担は残りの半分", () => {
    const p = planOrder([{ citizenId: "C01", items: { diaper: 2, water: 1 }, available: 1 }], rule);
    expect(p.included).toEqual([{ citizenId: "C01", own: 0.5, fund: 0.4 }]);
    expect(p.fundUsed).toBe(0.4);
  });

  it("基金分の枠を使い切った後のおむつは定価", () => {
    const p = planOrder([{ citizenId: "C01", items: { diaper: 3 }, available: 1 }], { ...rule, fundLeft: 0.3 });
    // 0.2 + 0.1（枠の残り）+ 0
    expect(p.included).toEqual([{ citizenId: "C01", own: 0.9, fund: 0.3 }]);
  });

  it("本人の市分で払えない人は含めず、その人の分の枠は使わない", () => {
    const p = planOrder(
      [
        { citizenId: "C01", items: { food: 9 }, available: 1 },
        { citizenId: "C02", items: { diaper: 1 }, available: 1 },
      ],
      rule,
    );
    expect(p.excluded).toEqual(["C01"]);
    expect(p.included).toEqual([{ citizenId: "C02", own: 0.2, fund: 0.2 }]);
  });

  it("割引の受付の終わりの後は割引しない", () => {
    const p = planOrder([{ citizenId: "C01", items: { diaper: 1 }, available: 1 }], { ...rule, discount: null });
    expect(p.included[0]).toEqual({ citizenId: "C01", own: 0.4, fund: 0 });
  });

  it("品目ごとに事業者で等分し、端数は交互に回す", () => {
    const p = planOrder(
      [
        { citizenId: "C01", items: { water: 3 }, available: 1 },
        { citizenId: "C02", items: { food: 1 }, available: 1 },
      ],
      rule,
    );
    const count = (s: string, item: string) => p.deliveries.find((d) => d.supplierId === s)?.lines.find((l) => l.item === item)?.units.length ?? 0;
    expect([count("W01", "water"), count("W02", "water")]).toEqual([2, 1]);
    expect([count("W01", "food"), count("W02", "food")]).toEqual([0, 1]);
  });
});

describe("settleDelivery", () => {
  const plan = {
    supplierId: "W01" as const,
    lines: [
      { item: "diaper" as const, units: [{ citizenId: "C01", fund: 0.2 }, { citizenId: "C02", fund: 0.2 }] },
      { item: "water" as const, units: [{ citizenId: "C01", fund: 0 }] },
    ],
  };

  it("全部届けば、本人の負担と基金の負担をそのまま払う", () => {
    const s = settleDelivery(plan, prices);
    expect(s.collect).toEqual({ C01: 0.3, C02: 0.2 });
    expect([s.city, s.fund]).toEqual([0.5, 0.4]);
    expect(s.fundLines).toEqual([["diaper", 0.4]]);
  });

  it("届かなかった分は受付順の後ろの人から外す", () => {
    const s = settleDelivery(plan, prices, { diaper: 1 });
    expect(s.collect).toEqual({ C01: 0.3 });
    expect(s.received).toEqual({ diaper: 1, water: 1 });
  });
});

describe("被害スコアと倍率", () => {
  const rows = [
    { district: "Z02", from: "2026-12-10T00:00:00Z", score: 47 },
    { district: "Z02", from: "2026-12-10T01:00:00Z", score: 74 },
  ];

  it("区分は小数1桁に丸めてから判定する", () => {
    expect([damageClassOf(29.94), damageClassOf(29.95), damageClassOf(70)]).toEqual(["small", "medium", "large"]);
  });

  it("その時刻に有効だったスコアを使う", () => {
    expect(scoreAt(rows, "Z02", new Date("2026-12-10T00:30:00Z"))).toBe(47);
    expect(scoreAt(rows, "Z02", new Date("2026-12-10T02:00:00Z"))).toBe(74);
    expect(scoreAt(rows, "Z02", new Date("2026-12-09T00:00:00Z"))).toBeUndefined();
  });

  it("履歴の version は並べ方によらない", () => {
    expect(scoreHistory(rows).version).toBe(scoreHistory([...rows].reverse()).version);
  });
});

describe("planRedeem", () => {
  const scores = [
    { district: "Z01", from: "2026-12-10T00:00:00Z", score: 22 },
    { district: "Z03", from: "2026-12-10T00:00:00Z", score: 86 },
  ];
  const r = { scores, multipliers: { small: 1, medium: 1.5, large: 2 }, allowedItems: ["water", "food", "diaper"] as const, fundPurpose: "diaper" as const, cityOpen: true, fundOpen: true };
  const at = new Date("2026-12-10T00:10:00Z");

  it("交換ごとに MPT × その時点の倍率を足し、Memo の行を避難所とスコアでまとめる", () => {
    const p = planRedeem(
      [
        { shelterId: "S01", district: "Z01", closedAt: at, city: 0.5, fund: 0, items: ["water"], fundItems: [] },
        { shelterId: "S03", district: "Z03", closedAt: at, city: 0.2, fund: 0.2, items: ["diaper"], fundItems: ["diaper"] },
        { shelterId: "S03", district: "Z03", closedAt: at, city: 0.1, fund: 0, items: ["water"], fundItems: [] },
      ],
      { ...r, allowedItems: [...r.allowedItems] },
    );
    expect(p.city).toEqual({ mpt: 0.8, rlusd: 1.1, lines: [["S01", "Z01", 22, 1, "0.50"], ["S03", "Z03", 86, 2, "0.30"]] });
    expect(p.fund).toEqual({ mpt: 0.2, rlusd: 0.4, lines: [["S03", "Z03", 86, 2, "0.20"]] });
  });

  it("品目の一覧にない品目を含む交換と、締め切りの後の財源は換金しない", () => {
    const p = planRedeem(
      [{ shelterId: "S01", district: "Z01", closedAt: at, city: 1, fund: 0, items: ["sake" as never], fundItems: [] },
       { shelterId: "S03", district: "Z03", closedAt: at, city: 0.2, fund: 0.2, items: ["diaper"], fundItems: ["diaper"] }],
      { ...r, allowedItems: [...r.allowedItems], fundOpen: false },
    );
    expect(p.rejected).toEqual([{ index: 0, reason: "品目の一覧にない品目を含む" }]);
    expect([p.city.mpt, p.fund.mpt]).toEqual([0.2, 0]);
  });
});
