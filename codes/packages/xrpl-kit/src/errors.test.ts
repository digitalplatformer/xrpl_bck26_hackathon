import { describe, expect, it } from "vitest";
import { errorMessage } from "./errors.ts";

describe("結果コードのエラー表示", () => {
  it("表にあるコードは固有の文言", () =>
    expect(errorMessage("tecNO_PERMISSION")).not.toBe("取引が失敗しました（tecNO_PERMISSION）"));
  it("表にないコードは汎用の文言", () =>
    expect(errorMessage("tecFOO")).toBe("取引が失敗しました（tecFOO）"));
});
