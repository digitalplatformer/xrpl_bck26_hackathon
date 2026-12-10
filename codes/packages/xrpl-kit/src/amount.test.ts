import { describe, expect, it } from "vitest";
import { fromMptValue, isWholeCents, roundCents, toMptValue } from "./amount.ts";

describe("AssetScale 2 の MPT の値と USD の変換", () => {
  it("USD を MPT の値にする", () => {
    expect(toMptValue(6)).toBe("600");
    expect(toMptValue("0.5")).toBe("50");
    expect(toMptValue(10)).toBe("1000");
  });
  it("表せない値は例外", () => {
    expect(() => toMptValue("0.001")).toThrow(); // 小数3桁は AssetScale 2 で表せない
    expect(() => toMptValue(-1)).toThrow();
  });
  it("MPT の値を USD にする", () => {
    expect(fromMptValue("1050")).toBe(10.5);
  });
});

describe("roundCents・isWholeCents（浮動小数の端数を消す）", () => {
  it("0.01 単位に四捨五入する", () => {
    expect(roundCents(0.1 + 0.2)).toBe(0.3);
    expect(roundCents(0.2 * 2)).toBe(0.4);
    expect(roundCents(1 - 0.29)).toBe(0.71);
  });
  it("0.01 単位で表せるか（誤差は許す）", () => {
    expect(isWholeCents(60 * 0.01)).toBe(true);
    expect(isWholeCents(0.1 + 0.2)).toBe(true);
    expect(isWholeCents(0.001)).toBe(false);
    expect(isWholeCents(6 * 0.0001)).toBe(false);
  });
});
