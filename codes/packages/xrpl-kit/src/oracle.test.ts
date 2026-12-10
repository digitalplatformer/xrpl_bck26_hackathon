import { describe, expect, it } from "vitest";
import { Wallet } from "xrpl";
import { type PriceDataEntry, currencyCode, parseOracle } from "./oracle.ts";

describe("Price Oracle の通貨コード", () => {
  it("3文字の ASCII はそのまま", () => expect(currencyCode("USD")).toBe("USD"));
  it("それ以外は hex にして右を0で埋めた40桁", () => {
    expect(currencyCode("water")).toBe("7761746572000000000000000000000000000000");
    expect(currencyCode("water")).toHaveLength(40);
  });
});

describe("OracleSet の PriceDataSeries", () => {
  it("値×10・Scale 1 の形は xrpl.js の検査（Wallet.sign）を通る。xrpl.js は AssetPrice と Scale の両方を求め、Scale 0 の明示は台帳が拒否する", () => {
    const w = Wallet.generate();
    const series: PriceDataEntry[] = [{ PriceData: { BaseAsset: currencyCode("district1"), QuoteAsset: "USD", AssetPrice: 700, Scale: 1 } }];
    const tx = {
      TransactionType: "OracleSet",
      Account: w.address,
      OracleDocumentID: 1,
      Provider: "AA",
      AssetClass: "BB",
      LastUpdateTime: 1_800_000_000,
      PriceDataSeries: series,
      Fee: "12",
      Sequence: 1,
    };
    expect(() => w.sign(tx as never)).not.toThrow();
  });
});

describe("台帳から読んだ Oracle の解釈", () => {
  it("AssetPrice は hex の文字列、Scale がなければ 0、値のない組は除く", () =>
    expect(
      parseOracle({
        PriceDataSeries: [
          { PriceData: { BaseAsset: "SML", QuoteAsset: "USD", AssetPrice: "a", Scale: 1 } },
          { PriceData: { BaseAsset: "MID", QuoteAsset: "USD", AssetPrice: "f", Scale: 1 } },
          { PriceData: { BaseAsset: currencyCode("water"), QuoteAsset: "USD", AssetPrice: "a", Scale: 1 } },
          { PriceData: { BaseAsset: "OLDSCALE", QuoteAsset: "USD", AssetPrice: "1" } },
          { PriceData: { BaseAsset: "OLD", QuoteAsset: "USD" } },
        ],
      }),
    ).toEqual({ SML: 1, MID: 1.5, [currencyCode("water")]: 1, OLDSCALE: 1 }));
});
