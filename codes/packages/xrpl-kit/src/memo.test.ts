import { describe, expect, it } from "vitest";
import { decodeMemo, memo } from "./memo.ts";

describe("Memo の hex 化と復元", () => {
  it("JSON を hex にして戻せる", () =>
    expect(decodeMemo(memo({ donation_id: "DN-001", purpose: "diaper", discount_rate: 50 }))).toEqual({
      donation_id: "DN-001",
      purpose: "diaper",
      discount_rate: 50,
    }));
  it("MemoType は既定で bck2026/json を hex にしたもの", () =>
    expect(memo({}).Memo.MemoType).toBe(Buffer.from("bck2026/json").toString("hex").toUpperCase()));
  it("日本語も戻せる", () => expect(decodeMemo(memo({ note: "おむつ" }))).toEqual({ note: "おむつ" }));
});
