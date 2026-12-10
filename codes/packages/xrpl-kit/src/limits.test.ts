import { describe, expect, it } from "vitest";
import { assertIssuanceLimit, checkIssuanceLimit, IssuanceLimitError } from "./limits.ts";

const m = 2;

describe("checkIssuanceLimit", () => {
  it("寄付18なら基金分は9まで", () => {
    expect(checkIssuanceLimit({ outstanding: 0, amount: 9, backing: 0, incomingBacking: 18, maxMultiplier: m }).ok).toBe(true);
    expect(checkIssuanceLimit({ outstanding: 0, amount: 9.01, backing: 0, incomingBacking: 18, maxMultiplier: m }).ok).toBe(false);
  });

  it("ちょうど等しいときは出せる", () =>
    expect(checkIssuanceLimit({ outstanding: 24, amount: 6, backing: 60, maxMultiplier: m }).ok).toBe(true));

  it("1セント超えると出せない", () =>
    expect(checkIssuanceLimit({ outstanding: 24, amount: 6.01, backing: 60, maxMultiplier: m }).ok).toBe(false));

  it("未換金を数える", () =>
    expect(checkIssuanceLimit({ outstanding: 25, amount: 6, backing: 60, maxMultiplier: m })).toEqual({ ok: false, maxAmount: 5 }));

  it("0.1+0.2 のような小数で誤判定しない", () =>
    expect(checkIssuanceLimit({ outstanding: 0.1, amount: 0.2, backing: 0.6, maxMultiplier: m }).ok).toBe(true));

  it("裏付けはセント未満を切り捨てる（59.995 は 59.99 として上限を超える側に判定）", () => {
    expect(checkIssuanceLimit({ outstanding: 24, amount: 6, backing: 59.995, maxMultiplier: m }).ok).toBe(false);
    expect(checkIssuanceLimit({ outstanding: 0, amount: 6, backing: 0, incomingBacking: 11.999, maxMultiplier: m }).ok).toBe(false);
  });

  it("未換金と今回の額はセント未満を切り上げる", () => {
    expect(checkIssuanceLimit({ outstanding: 24.001, amount: 6, backing: 60, maxMultiplier: m }).ok).toBe(false);
    expect(checkIssuanceLimit({ outstanding: 24, amount: 6.001, backing: 60, maxMultiplier: m }).ok).toBe(false);
  });

  it("浮動小数の誤差では切り上げ・切り捨てしない", () => {
    // 0.29 * 100 = 28.999999999999996、0.57 * 100 = 56.99999999999999
    expect(checkIssuanceLimit({ outstanding: 0, amount: 0.29, backing: 0.58, maxMultiplier: m }).ok).toBe(true);
    expect(checkIssuanceLimit({ outstanding: 0, amount: 0.285, backing: 0.57, maxMultiplier: m }).ok).toBe(false);
    expect(checkIssuanceLimit({ outstanding: 0, amount: 1.1, backing: 2.2, maxMultiplier: m }).ok).toBe(true);
  });

  it("上限は0未満にならない", () =>
    expect(checkIssuanceLimit({ outstanding: 40, amount: 1, backing: 60, maxMultiplier: m }).maxAmount).toBe(0));

  it("上限はセント未満を切り捨てる", () =>
    expect(checkIssuanceLimit({ outstanding: 0, amount: 1, backing: 0.03, maxMultiplier: m }).maxAmount).toBe(0.01));
});

describe("assertIssuanceLimit", () => {
  it("超えたら例外", () =>
    expect(() => assertIssuanceLimit({ outstanding: 0, amount: 31, backing: 60, maxMultiplier: m }, "市分")).toThrow(/発行上限/));

  it("例外の文言にラベル・今回の額・上限が入る", () => {
    try {
      assertIssuanceLimit({ outstanding: 0, amount: 31, backing: 60, maxMultiplier: m }, "市分");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(IssuanceLimitError);
      expect((e as Error).message).toBe("発行上限を超えます（市分：今回 31、上限 30）");
    }
  });

  it("収まれば例外にしない", () =>
    expect(() => assertIssuanceLimit({ outstanding: 0, amount: 30, backing: 60, maxMultiplier: m }, "市分")).not.toThrow());
});
