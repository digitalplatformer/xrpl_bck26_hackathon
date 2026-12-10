import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Donation } from "@bck2026/config";
import * as kit from "@bck2026/xrpl-kit";
import { type Client, Wallet, hashes } from "xrpl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAmounts } from "../args.ts";
import type { SetupContext } from "../context.ts";
import { KEY } from "../keys.ts";
import { Progress } from "../progress.ts";
import { NOT_APPLIED_MESSAGE, UNVERIFIED_MESSAGE, batchRecordFromLedger, donate, judgeDonationInner } from "./08-donations.ts";

vi.mock("@bck2026/xrpl-kit", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@bck2026/xrpl-kit")>();
  return {
    ...orig,
    sendBatch: vi.fn(),
    innerCode: vi.fn(),
    lookupTx: vi.fn(),
    mptOutstanding: vi.fn(async () => 0),
    rlusdBalance: vi.fn(async () => 1000),
  };
});

const sendBatch = vi.mocked(kit.sendBatch);
const innerCode = vi.mocked(kit.innerCode);
const lookupTx = vi.mocked(kit.lookupTx);

describe("judgeDonationInner", () => {
  it("内側がすべて成功なら done", () => {
    expect(judgeDonationInner(["tesSUCCESS", "tesSUCCESS"])).toBe("done");
  });

  it("確かめられなかった内側があれば unverified", () => {
    expect(judgeDonationInner(["確認できず", "未適用"])).toBe("unverified");
  });

  it("未適用・一部だけ入った・内側がないときは not-applied", () => {
    expect(judgeDonationInner(["未適用", "未適用"])).toBe("not-applied");
    expect(judgeDonationInner(["tesSUCCESS", "未適用"])).toBe("not-applied");
    expect(judgeDonationInner([])).toBe("not-applied");
  });
});

// ---- donate の流れ ----

let dir: string;
let ctx: SetupContext;
const wallets = { donor: Wallet.generate(), issuer: Wallet.generate(), fundReceiver: Wallet.generate() };

async function makeCtx(fundId = "00000002AAAA"): Promise<SetupContext> {
  const progress = Progress.load(dir);
  await progress.once(KEY.mptFund, async () => ({ value: fundId, hash: "H-FUND" }));
  const client = { getLedgerIndex: vi.fn(async () => 100) } as unknown as Client;
  return { client, progress, faucet: Wallet.generate(), wallets, receptionAt: new Date(), amounts: demoAmounts(1), log: () => {} };
}

/** Progress を読み直した ctx（流し直し） */
function rerun(c: SetupContext): SetupContext {
  return { ...c, progress: Progress.load(dir) };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "bck2026-donate-"));
  vi.clearAllMocks();
  ctx = await makeCtx();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const batchOk = (n: number): kit.BatchOutcome => ({
  code: "tesSUCCESS",
  hash: `B-${n}`,
  meta: {},
  ledgerIndex: 50,
  ok: true,
  applied: 2,
  unverified: 0,
  inner: [
    { type: "Payment", account: wallets.donor.address, code: "tesSUCCESS", hash: `I1-${n}` },
    { type: "Payment", account: wallets.issuer.address, code: "tesSUCCESS", hash: `I2-${n}` },
  ],
});

describe("donate", () => {
  it("Batch が通れば外側と内側のハッシュを記録する", async () => {
    sendBatch.mockImplementation(async () => batchOk(sendBatch.mock.calls.length));
    innerCode.mockResolvedValue("tesSUCCESS");
    await donate(ctx);
    expect(sendBatch).toHaveBeenCalledTimes(2);
    expect(innerCode.mock.calls[0][2]).toBe(50);
    const d = Progress.load(dir).value<Donation>(KEY.donation("DN-001"));
    expect(d).toEqual({ id: "DN-001", rlusd: 20, fundMpt: 10, hash: "B-1", innerHashes: { rlusd: "I1-1", fundMpt: "I2-1" } });
  });

  it("外側が台帳に入らなければ止まる。2つの取引に分けて送らない", async () => {
    sendBatch.mockResolvedValue({ code: "temDISABLED", hash: "B-X", ok: false, applied: 0, unverified: 0, inner: [] });
    await expect(donate(ctx)).rejects.toThrow(kit.XrplTxError);
    expect(sendBatch).toHaveBeenCalledTimes(1);
    expect(innerCode).not.toHaveBeenCalled();
    expect(() => Progress.load(dir).value(KEY.donation("DN-001"))).toThrow();
  });

  it("外側が tec で台帳に入っても止まる", async () => {
    sendBatch.mockResolvedValue({ ...batchOk(1), code: "tecNO_PERMISSION", ok: false });
    await expect(donate(ctx)).rejects.toThrow(kit.XrplTxError);
    expect(innerCode).not.toHaveBeenCalled();
  });

  it("署名の前に失敗した Batch（送っていない）も止まる", async () => {
    sendBatch.mockResolvedValue({ code: "署名失敗：x", ok: false, applied: 0, unverified: 0, inner: [] });
    await expect(donate(ctx)).rejects.toThrow(kit.XrplTxError);
  });

  it("meta がないのに tesSUCCESS なら、確かめられないとして止まる", async () => {
    sendBatch.mockResolvedValue({ ...batchOk(1), meta: undefined });
    await expect(donate(ctx)).rejects.toThrow(UNVERIFIED_MESSAGE);
  });

  it("送ったその場で内側が未適用なら止まり、流し直しても送り直さない", async () => {
    sendBatch.mockResolvedValue(batchOk(1));
    innerCode.mockResolvedValue("未適用");
    await expect(donate(ctx)).rejects.toThrow(NOT_APPLIED_MESSAGE);
    await expect(donate(rerun(ctx))).rejects.toThrow("台帳で外側 B-1 の内側を確かめ");
    expect(sendBatch).toHaveBeenCalledTimes(1);
  });

  it("内側が一部だけ入ったら止まり、流し直しても送り直さない", async () => {
    sendBatch.mockResolvedValue(batchOk(1));
    innerCode.mockImplementation(async (_c, h) => (h === "I1-1" ? "tesSUCCESS" : "未適用"));
    await expect(donate(ctx)).rejects.toThrow(NOT_APPLIED_MESSAGE);
    await expect(donate(rerun(ctx))).rejects.toThrow(NOT_APPLIED_MESSAGE);
    expect(sendBatch).toHaveBeenCalledTimes(1);
  });

  it("内側を確認できなければ止まる。流し直しで引き直して入っていれば済み", async () => {
    sendBatch.mockResolvedValue(batchOk(1));
    innerCode.mockResolvedValueOnce("確認できず").mockResolvedValueOnce("tesSUCCESS");
    await expect(donate(ctx)).rejects.toThrow(UNVERIFIED_MESSAGE);
    innerCode.mockResolvedValue("tesSUCCESS");
    sendBatch.mockResolvedValue(batchOk(2));
    await donate(rerun(ctx));
    expect(sendBatch).toHaveBeenCalledTimes(2); // DN-002 の分だけ
    expect(Progress.load(dir).value<Donation>(KEY.donation("DN-001"))).toMatchObject({ hash: "B-1" });
  });

  it("Batch の検証待ちで止まったら、流し直しで外側を台帳から引き、内側で決める", async () => {
    const inner1 = { TransactionType: "Payment", Account: wallets.donor.address, Destination: wallets.fundReceiver.address, Amount: "1", Fee: "0", Sequence: 1, SigningPubKey: "", Flags: 0x40000000 };
    const inner2 = { ...inner1, Account: wallets.issuer.address, Sequence: 2 };
    sendBatch.mockImplementationOnce(async (_c, _o, _i, _s, opts) => {
      opts?.onSigned?.({ hash: "B-LOST", minLedger: 90, lastLedgerSequence: 120 });
      throw new Error("取引 B-LOST の結果を確かめられません");
    });
    await expect(donate(ctx)).rejects.toThrow("確かめられません");

    // 流し直し：外側は台帳に tesSUCCESS で入っていた
    lookupTx.mockResolvedValueOnce({
      state: "success",
      outcome: { code: "tesSUCCESS", hash: "B-LOST", tx: { RawTransactions: [{ RawTransaction: inner1 }, { RawTransaction: inner2 }] }, meta: {}, ledgerIndex: 95 },
    });
    innerCode.mockResolvedValue("tesSUCCESS");
    sendBatch.mockResolvedValue(batchOk(2));
    await donate(rerun(ctx));
    expect(sendBatch).toHaveBeenCalledTimes(2); // 1回目と DN-002 の分。DN-001 を送り直さない
    // 内側のハッシュは台帳の RawTransactions から求め、外側の台帳番号（95）で引く
    expect(innerCode.mock.calls.slice(0, 2).map((c) => [c[1], c[2]])).toEqual([
      [hashes.hashSignedTx(inner1 as never), 95],
      [hashes.hashSignedTx(inner2 as never), 95],
    ]);
    expect(Progress.load(dir).value<Donation>(KEY.donation("DN-001"))).toMatchObject({
      hash: "B-LOST",
      innerHashes: { rlusd: hashes.hashSignedTx(inner1 as never), fundMpt: hashes.hashSignedTx(inner2 as never) },
    });
  });

  it("流し直しで台帳から引いた Batch の内側が未適用なら止まり、求め直したハッシュだと伝える", async () => {
    const inner1 = { TransactionType: "Payment", Account: wallets.donor.address, Destination: wallets.fundReceiver.address, Amount: "1", Fee: "0", Sequence: 1, SigningPubKey: "", Flags: 0x40000000 };
    const inner2 = { ...inner1, Account: wallets.issuer.address, Sequence: 2 };
    sendBatch.mockImplementationOnce(async (_c, _o, _i, _s, opts) => {
      opts?.onSigned?.({ hash: "B-LOST", minLedger: 90, lastLedgerSequence: 120 });
      throw new Error("取引 B-LOST の結果を確かめられません");
    });
    await expect(donate(ctx)).rejects.toThrow("確かめられません");
    lookupTx.mockResolvedValue({
      state: "success",
      outcome: { code: "tesSUCCESS", hash: "B-LOST", tx: { RawTransactions: [{ RawTransaction: inner1 }, { RawTransaction: inner2 }] }, meta: {}, ledgerIndex: 95 },
    });
    innerCode.mockResolvedValue("未適用");
    await expect(donate(rerun(ctx))).rejects.toThrow("台帳から求め直したもの");
    expect(sendBatch).toHaveBeenCalledTimes(1);
  });
});

describe("batchRecordFromLedger", () => {
  it("RawTransactions がなければ例外", () => {
    expect(() => batchRecordFromLedger({ code: "tesSUCCESS", hash: "H", tx: {} })).toThrow();
  });
});

/** モックしていない xrpl-kit（実の sendBatch） */
const real = await vi.importActual<typeof import("@bck2026/xrpl-kit")>("@bck2026/xrpl-kit");

describe("外側の仮の結果が tel・tef のとき（実の sendBatch。LastLedgerSequence を過ぎるまで台帳を引いて決める）", () => {
  const saved = { ...kit.WAIT };
  beforeEach(async () => {
    Object.assign(kit.WAIT, { pollMs: 1, maxErrors: 3 });
    // 実際に署名するので、基金分MPT の ID は正しい長さ（48 桁の16進）にする（記録を作り直す）
    rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(join(tmpdir(), "bck2026-donate-"));
    ctx = await makeCtx(`00000002${"A".repeat(40)}`);
  });
  afterEach(() => Object.assign(kit.WAIT, saved));

  /** submit は engineResult を返す。tx は answer で答える。台帳番号は呼ぶたびに1つ進む */
  function batchClient(engineResult: string, answer: (req: { min_ledger: number; max_ledger: number }, ledger: number) => unknown, start = 99) {
    const seen = { ledger: start, submit: 0 };
    const client = {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      autofill: async (tx: any) => ({
        ...tx,
        Sequence: 10,
        Fee: "60",
        LastLedgerSequence: 100,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        RawTransactions: tx.RawTransactions.map((r: any, i: number) => ({ RawTransaction: { ...r.RawTransaction, Fee: "0", SigningPubKey: "", Sequence: 20 + i } })),
      }),
      isConnected: () => true,
      getLedgerIndex: async () => seen.ledger++,
      request: async (req: { command: string; min_ledger: number; max_ledger: number }) => {
        if (req.command === "submit") {
          seen.submit++;
          return { result: { engine_result: engineResult } };
        }
        const a = answer(req, seen.ledger);
        if (a instanceof Error) throw a;
        return a;
      },
    } as unknown as Client;
    return { client, seen };
  }
  const notFound = (searchedAll: boolean) => Object.assign(new Error("Transaction not found."), { data: { error: "txnNotFound", searched_all: searchedAll } });

  it("外側 telINSUF_FEE_P：LastLedgerSequence の後に searched_all: true で見つからなければ止まる（分けて送らない）", async () => {
    const { client, seen } = batchClient("telINSUF_FEE_P", (_req, ledger) => notFound(ledger > 101));
    sendBatch.mockImplementation(real.sendBatch);
    await expect(donate({ ...ctx, client })).rejects.toThrow(kit.XrplTxError);
    expect(sendBatch).toHaveBeenCalledTimes(1);
    // 止まる前に、LastLedgerSequence（100）を過ぎた台帳まで引いている
    expect(seen.ledger).toBeGreaterThan(101);
    // 外側のハッシュは pending に残る（流し直しで台帳を引き、入っていないと確定してから送り直す）
    expect(Progress.load(dir).pendingKeys()).toContain(KEY.donationBatch("DN-001"));
  });

  it("外側 telINSUF_FEE_P でも、LastLedgerSequence の前に台帳に入っていればその結果（内側がすべて成功なら済み）", async () => {
    const { client } = batchClient("telINSUF_FEE_P", () => ({ result: { validated: true, ledger_index: 98, meta: { TransactionResult: "tesSUCCESS" } } }), 95);
    sendBatch.mockImplementation(real.sendBatch);
    innerCode.mockResolvedValue("tesSUCCESS");
    await donate({ ...ctx, client });
    const d = Progress.load(dir).value<Donation>(KEY.donation("DN-001"));
    expect(d.innerHashes.rlusd).toMatch(/^[0-9A-F]{64}$/);
    expect(innerCode.mock.calls[0][2]).toBe(98);
  });

  it("外側 tefPAST_SEQ で台帳にあるか確かめられなければ止まる（記録は pending のまま）", async () => {
    const { client } = batchClient("tefPAST_SEQ", () => notFound(false), 150);
    sendBatch.mockImplementation(real.sendBatch);
    await expect(donate({ ...ctx, client })).rejects.toThrow("確かめられません");
    expect(Progress.load(dir).pendingKeys()).toContain(KEY.donationBatch("DN-001"));
  });
});
