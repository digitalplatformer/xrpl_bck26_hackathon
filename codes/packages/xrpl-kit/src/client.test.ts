import { describe, expect, it } from "vitest";
import { Wallet, xrpToDrops } from "xrpl";
import { tfInnerBatchTxn } from "./batch.ts";
import { DEFAULT_MAX_FEE_XRP, TESTNET_WSS, assertWssUrl, createClient, maxFeeXrp } from "./client.ts";

describe("手数料の上限（maxFeeXRP）", () => {
  it("既定は 0.01 XRP", () => {
    expect(DEFAULT_MAX_FEE_XRP).toBe("0.01");
    expect(maxFeeXrp({})).toBe("0.01");
  });
  it("環境変数 XRPL_MAX_FEE_XRP で変えられる", () => {
    expect(maxFeeXrp({ XRPL_MAX_FEE_XRP: "0.05" })).toBe("0.05");
    expect(maxFeeXrp({ XRPL_MAX_FEE_XRP: " 0.002 " })).toBe("0.002");
  });
  it("正の数でなければ例外", () => {
    for (const v of ["", "abc", "0", "-1", "1e", "NaN", "Infinity"]) {
      expect(() => maxFeeXrp({ XRPL_MAX_FEE_XRP: v }), v).toThrow("XRPL_MAX_FEE_XRP");
    }
  });
  it("createClient は上限を Client に渡す（接続はしない）", () => {
    expect(createClient("wss://example.com", {}).maxFeeXRP).toBe("0.01");
    expect(createClient("wss://example.com", { XRPL_MAX_FEE_XRP: "0.03" }).maxFeeXRP).toBe("0.03");
  });
});

describe("Batch の手数料が上限内に収まる", () => {
  it("基本 10 drops・負荷 1 なら、内側2件と BatchSigners 1人の Batch は 基本×1.2×(2＋2＋1)=60 drops で、上限より小さい", async () => {
    const client = createClient("wss://example.com", {});
    const outer = Wallet.generate();
    const signer = Wallet.generate();
    // autofill が引く server_info・account_info・ledger だけに答える
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (client as any).request = async (req: { command: string }) => {
      if (req.command === "server_info") return { result: { info: { validated_ledger: { base_fee_xrp: 0.00001 }, load_factor: 1 } } };
      if (req.command === "account_info") return { result: { account_data: { Sequence: 5 } } };
      if (req.command === "ledger") return { result: { ledger_index: 100 } };
      throw new Error(`想定外の要求 ${req.command}`);
    };
    const inner = (from: string) => ({
      RawTransaction: { TransactionType: "Payment", Account: from, Destination: outer.address, Amount: "1", Flags: tfInnerBatchTxn },
    });
    const tx = { TransactionType: "Batch", Account: outer.address, Flags: 0x00010000, RawTransactions: [inner(outer.address), inner(signer.address)] };
    const prepared: { Fee?: string } = await client.autofill(tx as never, 1);
    expect(prepared.Fee).toBe("60");
    expect(Number(prepared.Fee)).toBeLessThan(Number(xrpToDrops(DEFAULT_MAX_FEE_XRP)));
  });
});

describe("接続先の URL（XRPL_WSS）", () => {
  it("wss:// と、ws://localhost・ws://127.0.0.1 は通す", () => {
    for (const u of [TESTNET_WSS, "wss://example.com/path", "ws://localhost:6006", "ws://127.0.0.1:6006", "ws://localhost"]) {
      expect(() => assertWssUrl(u), u).not.toThrow();
    }
  });
  it("それ以外（暗号化しない ws:// の外部、http、壊れた URL）は拒む", () => {
    for (const u of ["ws://s.altnet.rippletest.net:51233", "ws://localhost.example.com", "ws://127.0.0.2", "https://example.com", "example.com", ""]) {
      expect(() => assertWssUrl(u), u).toThrow("XRPL_WSS");
    }
  });
  it("createClient は拒む URL で Client を作らない", () => {
    expect(() => createClient("ws://example.com", {})).toThrow("XRPL_WSS");
  });
});
