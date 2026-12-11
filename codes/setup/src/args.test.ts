import { describe, expect, it } from "vitest";
import { demoAmounts, parseArgs } from "./args.ts";

const now = new Date("2026-12-10T05:00:00Z");

describe("parseArgs", () => {
  it("既定は今から30分後、倍率1", () => {
    const a = parseArgs([], now);
    expect(a.receptionAt.toISOString()).toBe("2026-12-10T05:30:00.000Z");
    expect(a.amountScale).toBe(1);
  });

  it("--lead-minutes で余裕を変える", () => {
    expect(parseArgs(["--lead-minutes", "90"], now).receptionAt.toISOString()).toBe("2026-12-10T06:30:00.000Z");
  });

  it("--reception-at はタイムゾーンつきの ISO を UTC にする", () => {
    expect(parseArgs(["--reception-at", "2026-12-10T15:00+09:00"], now).receptionAt.toISOString()).toBe(
      "2026-12-10T06:00:00.000Z",
    );
  });

  it("--lead-minutes と --reception-at の両方は例外", () => {
    expect(() => parseArgs(["--lead-minutes", "5", "--reception-at", "2026-12-10T15:00+09:00"], now)).toThrow();
  });

  it("不正な値は例外", () => {
    expect(() => parseArgs(["--lead-minutes", "-1"], now)).toThrow();
    expect(() => parseArgs(["--lead-minutes", "0"], now)).toThrow();
    expect(() => parseArgs(["--lead-minutes", "1.5"], now)).toThrow();
    expect(() => parseArgs(["--lead-minutes"], now)).toThrow();
    expect(() => parseArgs(["--reception-at", "あした"], now)).toThrow();
    expect(() => parseArgs(["--amount-scale", "0"], now)).toThrow();
    expect(() => parseArgs(["--amount-scale", "abc"], now)).toThrow();
    expect(() => parseArgs(["--unknown"], now)).toThrow();
  });

  it("先頭の -- は読み飛ばす（pnpm start -- の後ろの引数がそのまま渡る）", () => {
    const a = parseArgs(["--", "--lead-minutes", "90", "--amount-scale", "0.01"], now);
    expect(a.receptionAt.toISOString()).toBe("2026-12-10T06:30:00.000Z");
    expect(a.amountScale).toBe(0.01);
  });

  it("--amount-scale", () => {
    expect(parseArgs(["--amount-scale", "0.01"], now).amountScale).toBe(0.01);
  });
});

describe("demoAmounts", () => {
  it("倍率1はデモの値", () => {
    expect(demoAmounts(1)).toEqual({
      ownFundsRlusd: 60,
      refillUsd: { S01: 20, S02: 5, S03: 5 },
      donationRlusd: 20,
      donationFundMpt: 10,
      dailyBenefitUsd: 1,
    });
  });

  it("倍率0.01は0.01単位に丸めた値", () => {
    expect(demoAmounts(0.01)).toEqual({
      ownFundsRlusd: 0.6,
      refillUsd: { S01: 0.2, S02: 0.05, S03: 0.05 },
      donationRlusd: 0.2,
      donationFundMpt: 0.1,
      dailyBenefitUsd: 0.01,
    });
  });

  it("0.01単位で表せない額は例外", () => {
    expect(() => demoAmounts(0.001)).toThrow();
    expect(() => demoAmounts(0.005)).toThrow();
  });
});
