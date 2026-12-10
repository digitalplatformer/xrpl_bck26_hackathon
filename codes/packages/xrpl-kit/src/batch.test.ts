import { describe, expect, it } from "vitest";
import { type Client, Wallet, decode, decodeAccountID, verifySignature } from "xrpl";
import { INNER_NOT_APPLIED, INNER_UNVERIFIED, assertInnerCount, innerCode, judgeBatch, sendBatch } from "./batch.ts";

describe("Batch の内側ごとの判定（B-5）", () => {
  it("内側がすべて tesSUCCESS なら成功", () =>
    expect(judgeBatch(["tesSUCCESS", "tesSUCCESS"])).toEqual({ ok: true, applied: 2, total: 2 }));
  it("外側が成功でも内側が未適用なら失敗", () =>
    expect(judgeBatch(["未適用", "未適用"])).toEqual({ ok: false, applied: 0, total: 2 }));
  it("内側の一部だけ入ったら失敗で applied=1", () =>
    expect(judgeBatch(["tesSUCCESS", "未適用"])).toEqual({ ok: false, applied: 1, total: 2 }));
});

describe("内側の件数（B-4）", () => {
  it("内側9件は送らない", () => expect(() => assertInnerCount(9)).toThrow());
  it("内側8件は通す", () => expect(() => assertInnerCount(8)).not.toThrow());
});

describe("内側の結果の引き方", () => {
  const clientThat = (request: () => Promise<unknown>) => ({ request }) as unknown as Client;

  const notFound = (searched_all?: boolean) => async () => {
    throw Object.assign(new Error("x"), { data: { error: "txnNotFound", ...(searched_all === undefined ? {} : { searched_all }) } });
  };

  it("検証済みならその結果コード", async () =>
    expect(await innerCode(clientThat(async () => ({ result: { validated: true, meta: { TransactionResult: "tecNO_AUTH" } } })), "H", 10)).toBe("tecNO_AUTH"));
  it("外側の台帳番号だけを範囲にして引く", async () => {
    const reqs: unknown[] = [];
    const client = { request: async (r: unknown) => { reqs.push(r); return { result: { validated: true, meta: { TransactionResult: "tesSUCCESS" } } }; } } as unknown as Client;
    await innerCode(client, "H", 10);
    expect(reqs).toEqual([{ command: "tx", transaction: "H", min_ledger: 10, max_ledger: 10 }]);
  });
  it("txnNotFound で searched_all が true なら未適用", async () =>
    expect(await innerCode(clientThat(notFound(true)), "H", 10)).toBe(INNER_NOT_APPLIED));
  it("txnNotFound でも searched_all が false なら確認できず", async () =>
    expect(await innerCode(clientThat(notFound(false)), "H", 10)).toBe(INNER_UNVERIFIED));
  it("txnNotFound で searched_all がなければ確認できず", async () =>
    expect(await innerCode(clientThat(notFound()), "H", 10)).toBe(INNER_UNVERIFIED));
  it("外側の台帳番号が分からなければ引かずに確認できず", async () =>
    expect(await innerCode(clientThat(async () => { throw new Error("呼ばれない"); }), "H", undefined)).toBe(INNER_UNVERIFIED));
  it("検証済みでなければ確認できず", async () =>
    expect(await innerCode(clientThat(async () => ({ result: { validated: false } })), "H", 10)).toBe(INNER_UNVERIFIED));
  it("通信の切断などは確認できず", async () =>
    expect(await innerCode(clientThat(async () => { throw new Error("websocket was closed"); }), "H", 10)).toBe(INNER_UNVERIFIED));
  it("確認できずも judgeBatch では失敗", () =>
    expect(judgeBatch(["tesSUCCESS", INNER_UNVERIFIED])).toEqual({ ok: false, applied: 1, total: 2 }));
});

describe("sendBatch の署名（xrpl.js の signMultiBatch・combineBatchSigners・Wallet.sign）", () => {
  const A = Wallet.generate();
  const B = Wallet.generate();
  const C = Wallet.generate();
  const pay = (from: Wallet, to: Wallet) => ({ TransactionType: "Payment", Account: from.address, Destination: to.address, Amount: "1000" });

  /** autofill は内側に Fee 0・SigningPubKey 空、外側に Sequence と手数料を足す。submit は temMALFORMED を返す偽のクライアント */
  function fakeClient() {
    const submitted: string[] = [];
    const signersCounts: (number | undefined)[] = [];
    const client = {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      autofill: async (tx: any, signersCount?: number) => {
        signersCounts.push(signersCount);
        return {
          ...tx,
          Sequence: 10,
          Fee: String(20 + 10 * (signersCount ?? 0)),
          LastLedgerSequence: 100,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          RawTransactions: tx.RawTransactions.map((r: any, i: number) => ({
            RawTransaction: { ...r.RawTransaction, Fee: "0", SigningPubKey: "", Sequence: 20 + i },
          })),
        };
      },
      request: async (req: { command: string; tx_blob?: string }) => {
        if (req.command === "submit") {
          submitted.push(req.tx_blob!);
          return { result: { engine_result: "temMALFORMED" } };
        }
        throw new Error(`想定外の要求 ${req.command}`);
      },
    } as unknown as Client;
    return { client, submitted, signersCounts };
  }

  it("BatchSigners の人数を autofill に渡し（1人ごとの手数料の上乗せ）、外側は outer が署名する", async () => {
    const { client, submitted, signersCounts } = fakeClient();
    const r = await sendBatch(client, A, [pay(A, B), pay(B, A), pay(C, A)], [C, B]);
    expect(signersCounts).toEqual([2]);
    expect(r.code).toBe("temMALFORMED");
    const d = decode(submitted[0]!);
    expect(d.SigningPubKey).toBe(A.publicKey);
    expect(verifySignature(submitted[0]!)).toBe(true);
    expect(d.Fee).toBe("40");
    // BatchSigners は B と C（外側の A は入らない）。アカウント ID の昇順
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const accounts = (d.BatchSigners as any[]).map((s) => s.BatchSigner.Account);
    expect([...accounts].sort()).toEqual([B.address, C.address].sort());
    const ids = accounts.map((a: string) => Buffer.from(decodeAccountID(a)).toString("hex"));
    expect(ids).toEqual([...ids].sort());
    // 外側が台帳に入らなかったので内側は未適用
    expect(r.inner.map((x) => x.code)).toEqual([INNER_NOT_APPLIED, INNER_NOT_APPLIED, INNER_NOT_APPLIED]);
    expect(r.inner.every((x) => /^[0-9A-F]{64}$/.test(x.hash))).toBe(true);
  });

  it("BatchSigners がなければ outer だけが署名する", async () => {
    const { client, submitted, signersCounts } = fakeClient();
    await sendBatch(client, A, [pay(A, B), pay(A, C)]);
    expect(signersCounts).toEqual([0]);
    const d = decode(submitted[0]!);
    expect(d.BatchSigners).toBeUndefined();
    expect(verifySignature(submitted[0]!)).toBe(true);
  });

  it("内側に関わらない人を BatchSigners に入れると、送らずに「署名失敗」を返す", async () => {
    const { client, submitted } = fakeClient();
    const r = await sendBatch(client, A, [pay(A, B), pay(B, A)], [C]);
    expect(r.code).toMatch(/^署名失敗：/);
    expect(r.ok).toBe(false);
    expect(r.inner).toEqual([]);
    expect(submitted).toHaveLength(0);
  });
});
