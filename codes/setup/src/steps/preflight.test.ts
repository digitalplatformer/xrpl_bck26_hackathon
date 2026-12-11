import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Client, RippledError, Wallet } from "xrpl";
import { Progress } from "../progress.ts";
import { assertTestnet, preflight, preflightShortfall, rlusdNeeded, sentKeys, xrpNeeded } from "./00-preflight.ts";
import type { SetupContext } from "../context.ts";
import { demoAmounts } from "../args.ts";

it("RLUSD が足りなければ、必要な額・今の額・足りない額と tryrlusd.com の手順を返す", () => {
  const msg = preflightShortfall({ xrp: 500, rlusd: 29 }, { xrp: 100, rlusd: 100 }, "rFaucetAddress");
  expect(msg).not.toBeNull();
  expect(msg).toContain("https://tryrlusd.com/");
  expect(msg).toContain("71");
  expect(msg).toContain("100");
  expect(msg).toContain("29");
  expect(msg).toContain("rFaucetAddress");
});

it("足りない額は 0.01 単位で丸める（浮動小数の端数を出さない）", () => {
  const msg = preflightShortfall({ xrp: 500, rlusd: 0.29 }, { xrp: 100, rlusd: 1 }, "r1");
  expect(msg).toContain("0.71");
  expect(msg).not.toContain("0.7100");
});

it("足りれば null", () => {
  expect(preflightShortfall({ xrp: 100, rlusd: 100 }, { xrp: 100, rlusd: 100 }, "r1")).toBeNull();
  expect(preflightShortfall({ xrp: 1000, rlusd: 500 }, { xrp: 100, rlusd: 100 })).toBeNull();
});

it("XRP だけが足りないときは null（手順0がフォーセットで補う）", () => {
  expect(preflightShortfall({ xrp: 10, rlusd: 100 }, { xrp: 100, rlusd: 100 })).toBeNull();
});

it("必要な RLUSD は自主財源 + 寄付1件 × 2。済んだ送金の分は差し引く", () => {
  expect(rlusdNeeded(demoAmounts(1), new Set())).toBe(140);
  expect(rlusdNeeded(demoAmounts(0.01), new Set())).toBe(1.4);
  expect(rlusdNeeded(demoAmounts(1), new Set(["rlusd:ownFunds"]))).toBe(40);
  expect(rlusdNeeded(demoAmounts(0.01), new Set(["rlusd:donor"]))).toBe(1);
  expect(rlusdNeeded(demoAmounts(1), new Set(["rlusd:ownFunds", "rlusd:donor"]))).toBe(0);
});

it("必要な XRP は配る XRP の合計 + 余裕。済んだ送金の分は差し引く", () => {
  const all = xrpNeeded(new Set());
  expect(all).toBeGreaterThan(76);
  expect(xrpNeeded(new Set(["fund:issuer"]))).toBe(all - 10);
});

it("sentKeys：済んだ送金と、pending のうち台帳で成功したものだけを返す（失敗・見つからないものは含めない）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "preflight-"));
  try {
    const p = Progress.load(dir);
    const nobody = {} as Client;
    await p.onceTx("fund:a", nobody, async () => ({ value: "rA", hash: "HA" }), () => "");
    // 3件を pending のまま残す
    for (const [key, hash] of [["fund:b", "HB"], ["rlusd:donor", "HD"], ["rlusd:ownFunds", "HO"]] as const) {
      await p
        .onceTx(key, nobody, async (onSigned) => {
          onSigned({ hash, minLedger: 80, lastLedgerSequence: 100 });
          throw new Error("Ctrl-C");
        }, () => "")
        .catch(() => undefined);
    }
    const client = {
      getLedgerIndex: async () => 120,
      request: async (req: { transaction: string }) => {
        if (req.transaction === "HB") return { result: { validated: true, meta: { TransactionResult: "tesSUCCESS" } } };
        if (req.transaction === "HD") return { result: { validated: true, meta: { TransactionResult: "tecPATH_PARTIAL" } } };
        throw new RippledError("Transaction not found.", { error: "txnNotFound", searched_all: true });
      },
    } as unknown as Client;
    expect([...(await sentKeys(Progress.load(dir), client))].sort()).toEqual(["fund:a", "fund:b"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("sentKeys：pending が台帳にあるか分からなければ例外", async () => {
  const dir = mkdtempSync(join(tmpdir(), "preflight-"));
  try {
    Progress.pollMs = 1;
    Progress.maxUnknown = 2;
    const p = Progress.load(dir);
    await p
      .onceTx("rlusd:donor", {} as Client, async (onSigned) => {
        onSigned({ hash: "HD", minLedger: 80, lastLedgerSequence: 100 });
        throw new Error("Ctrl-C");
      }, () => 0)
      .catch(() => undefined);
    const client = {
      getLedgerIndex: async () => 120,
      request: async () => {
        throw new RippledError("Transaction not found.", { error: "txnNotFound", searched_all: false });
      },
    } as unknown as Client;
    await expect(sentKeys(Progress.load(dir), client)).rejects.toThrow("確かめられません");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("接続先が Testnet か（server_info の network_id）", () => {
  /** server_info だけに答える。ほかの要求が来たら記録する */
  function clientWithInfo(info: Record<string, unknown>) {
    const others: string[] = [];
    const client = {
      url: "wss://example.com",
      request: async (req: { command: string }) => {
        if (req.command === "server_info") return { result: { info } };
        others.push(req.command);
        throw new Error(`想定外の要求 ${req.command}`);
      },
      getXrpBalance: async () => {
        others.push("getXrpBalance");
        return 0;
      },
      fundWallet: async () => {
        others.push("fundWallet");
      },
    } as unknown as Client;
    return { client, others };
  }

  it("network_id 1（Testnet）なら通る", async () => {
    await expect(assertTestnet(clientWithInfo({ network_id: 1 }).client)).resolves.toBeUndefined();
  });
  it("network_id 0（Mainnet）なら止まる", async () => {
    await expect(assertTestnet(clientWithInfo({ network_id: 0 }).client)).rejects.toThrow(
      "接続先が Testnet ではありません（network_id 0、XRPL_WSS wss://example.com）",
    );
  });
  it("network_id がなければ止まる（どのネットワークか分からない）", async () => {
    await expect(assertTestnet(clientWithInfo({}).client)).rejects.toThrow("接続先が Testnet ではありません（network_id なし、XRPL_WSS wss://example.com）");
  });
  it("手順0は最初に確かめ、Testnet でなければ残高も引かず何も送らない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "preflight-"));
    try {
      const { client, others } = clientWithInfo({ network_id: 0 });
      const ctx = {
        client,
        progress: Progress.load(dir),
        faucet: Wallet.generate(),
        wallets: {},
        receptionAt: new Date(),
        amounts: demoAmounts(1),
        log: () => undefined,
      } as SetupContext;
      await expect(preflight(ctx)).rejects.toThrow("接続先が Testnet ではありません");
      expect(others).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
