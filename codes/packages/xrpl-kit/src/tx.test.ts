import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Client, DisconnectedError, RippledError, TimeoutError, Wallet, decode, verifySignature } from "xrpl";
import { type SignedTx, WAIT, lookupTx, send, sendOrThrow } from "./tx.ts";

// テストごとに作る鍵（台帳では使わない）
const A = Wallet.generate();
const B = Wallet.generate();

/** autofill は Sequence などを足すだけ、submit は temMALFORMED を返して待たずに終わる偽のクライアント */
function fakeClient() {
  const submitted: string[] = [];
  const client = {
    autofill: async (tx: Record<string, unknown>) => ({ ...tx, Sequence: 10, Fee: "12", LastLedgerSequence: 100 }),
    request: async (req: { command: string; tx_blob?: string }) => {
      if (req.command === "submit") {
        submitted.push(req.tx_blob!);
        return { result: { engine_result: "temMALFORMED" } };
      }
      throw new Error(`想定外の要求 ${req.command}`);
    },
  } as unknown as Client;
  return { client, submitted };
}

describe("send（Wallet.sign で署名する）", () => {
  it("署名者の公開鍵で署名した blob を送り、tem はそのまま返す", async () => {
    const { client, submitted } = fakeClient();
    const r = await send(client, A, { TransactionType: "Payment", Account: A.address, Destination: B.address, Amount: "1000" });
    expect(r.code).toBe("temMALFORMED");
    expect(submitted).toHaveLength(1);
    const d = decode(submitted[0]!);
    expect(d.SigningPubKey).toBe(A.publicKey);
    expect(verifySignature(submitted[0]!)).toBe(true);
    expect(r.hash).toMatch(/^[0-9A-F]{64}$/);
  });

  it("委任（Delegate 付き）は委任先が署名できる", async () => {
    const { client, submitted } = fakeClient();
    const r = await send(client, B, {
      TransactionType: "Payment",
      Account: A.address,
      Delegate: B.address,
      Destination: B.address,
      Amount: "1000",
    });
    expect(r.code).toBe("temMALFORMED");
    const d = decode(submitted[0]!);
    expect(d.Account).toBe(A.address);
    expect(d.Delegate).toBe(B.address);
    expect(d.SigningPubKey).toBe(B.publicKey);
    expect(verifySignature(submitted[0]!)).toBe(true);
  });

  it("xrpl.js の検査で弾かれたら送らずに「署名失敗」を返す", async () => {
    const { client, submitted } = fakeClient();
    const r = await send(client, A, { TransactionType: "Payment", Account: A.address, Amount: "1000" });
    expect(r.code).toMatch(/^署名失敗：/);
    expect(r.hash).toBeUndefined();
    expect(submitted).toHaveLength(0);
  });
});

describe("onSigned（署名の後、submit の前に呼ぶ）", () => {
  it("送る blob のハッシュと LastLedgerSequence を、submit より先に渡す", async () => {
    const { client, submitted } = fakeClient();
    const seen: { hash: string; lastLedgerSequence: number; submittedBefore: number }[] = [];
    const r = await send(
      client,
      A,
      { TransactionType: "Payment", Account: A.address, Destination: B.address, Amount: "1000" },
      { onSigned: (s) => seen.push({ ...s, submittedBefore: submitted.length }) },
    );
    expect(seen).toEqual([{ hash: r.hash, minLedger: 80, lastLedgerSequence: 100, submittedBefore: 0 }]);
  });

  it("onSigned が例外なら送らない", async () => {
    const { client, submitted } = fakeClient();
    await expect(
      sendOrThrow(client, A, { TransactionType: "Payment", Account: A.address, Destination: B.address, Amount: "1000" }, "送付", {
        onSigned: () => {
          throw new Error("書けない");
        },
      }),
    ).rejects.toThrow("書けない");
    expect(submitted).toHaveLength(0);
  });

  it("署名で弾かれたら onSigned を呼ばない", async () => {
    const { client } = fakeClient();
    let called = 0;
    await send(client, A, { TransactionType: "Payment", Account: A.address, Amount: "1000" }, { onSigned: () => called++ });
    expect(called).toBe(0);
  });
});


/** xrpl.js が返すのと同じ形の例外（RequestManager・connection.js） */
const rippledError = (data: Record<string, unknown>) => new RippledError(String(data.error_message ?? data.error), { status: "error", ...data });
const notFound = (searchedAll: boolean | undefined) =>
  rippledError(searchedAll === undefined ? { error: "txnNotFound" } : { error: "txnNotFound", searched_all: searchedAll });
const timeout = () => new TimeoutError("Timeout for request: {...} with id 7", { command: "submit", tx_blob: "AB" });
const wsSendFailed = () => new DisconnectedError("ws send failed", new Error("ws send failed"));
const closed = () => new DisconnectedError("websocket was closed, ");

describe("lookupTx（入りうる台帳の範囲で引く）", () => {
  const S: SignedTx = { hash: "H", minLedger: 80, lastLedgerSequence: 100 };
  function clientThat(answer: () => Promise<unknown>) {
    const reqs: Record<string, unknown>[] = [];
    const client = {
      request: async (req: Record<string, unknown>) => {
        reqs.push(req);
        return answer();
      },
    } as unknown as Client;
    return { client, reqs };
  }

  it("min_ledger〜max_ledger（LastLedgerSequence）を付けて引く", async () => {
    const { client, reqs } = clientThat(async () => { throw notFound(true); });
    await lookupTx(client, S);
    expect(reqs[0]).toEqual({ command: "tx", transaction: "H", min_ledger: 80, max_ledger: 100 });
  });
  it("結果に入った台帳の番号（ledgerIndex）を付ける", async () => {
    const meta = { TransactionResult: "tesSUCCESS" };
    const { client } = clientThat(async () => ({ result: { validated: true, meta, ledger_index: 90, tx_json: {} } }));
    expect(await lookupTx(client, S)).toMatchObject({ state: "success", outcome: { ledgerIndex: 90 } });
  });
  it("検証済みで tesSUCCESS なら success と結果", async () => {
    const meta = { TransactionResult: "tesSUCCESS", mpt_issuance_id: "ID1" };
    const { client } = clientThat(async () => ({ result: { validated: true, meta, tx_json: { TransactionType: "Payment" } } }));
    expect(await lookupTx(client, S)).toEqual({ state: "success", outcome: { code: "tesSUCCESS", hash: "H", tx: { TransactionType: "Payment" }, meta } });
  });
  it("検証済みで tec なら failed と meta", async () => {
    const meta = { TransactionResult: "tecDUPLICATE" };
    const { client } = clientThat(async () => ({ result: { validated: true, meta } }));
    expect(await lookupTx(client, S)).toMatchObject({ state: "failed", code: "tecDUPLICATE", outcome: { meta } });
  });
  it("txnNotFound で searched_all: true のときだけ missing", async () =>
    expect(await lookupTx(clientThat(async () => { throw notFound(true); }).client, S)).toEqual({ state: "missing" }));
  it("txnNotFound で searched_all: false（履歴の欠け・範囲がまだ検証されていない）なら unknown", async () =>
    expect(await lookupTx(clientThat(async () => { throw notFound(false); }).client, S)).toEqual({ state: "unknown" }));
  it("txnNotFound で searched_all がなければ unknown", async () =>
    expect(await lookupTx(clientThat(async () => { throw notFound(undefined); }).client, S)).toEqual({ state: "unknown" }));
  it("見つかったが未検証なら unknown", async () =>
    expect(await lookupTx(clientThat(async () => ({ result: { validated: false } })).client, S)).toEqual({ state: "unknown" }));
  it("タイムアウト・切断は例外のまま", async () => {
    await expect(lookupTx(clientThat(async () => { throw timeout(); }).client, S)).rejects.toBeInstanceOf(TimeoutError);
    await expect(lookupTx(clientThat(async () => { throw closed(); }).client, S)).rejects.toBeInstanceOf(DisconnectedError);
  });
});

describe("submit の応答が届かなかったとき（xrpl.js の TimeoutError・DisconnectedError）", () => {
  const pay = { TransactionType: "Payment", Account: A.address, Destination: B.address, Amount: "1000" };
  /** submit は渡した例外を投げる。tx と getLedgerIndex は渡した関数で答える */
  function clientWith(o: {
    submitError?: () => Error;
    tx: () => Promise<unknown>;
    ledger: () => Promise<number>;
    connected?: () => boolean;
    connect?: () => Promise<void>;
  }) {
    const calls = { submit: 0, connect: 0, tx: [] as Record<string, unknown>[] };
    const client = {
      autofill: async (tx: Record<string, unknown>) => ({ ...tx, Sequence: 10, Fee: "12", LastLedgerSequence: 100 }),
      isConnected: o.connected ?? (() => true),
      connect: async () => {
        calls.connect++;
        await o.connect?.();
      },
      getLedgerIndex: o.ledger,
      request: async (req: Record<string, unknown>) => {
        if (req.command === "submit") {
          calls.submit++;
          throw (o.submitError ?? timeout)();
        }
        calls.tx.push(req);
        return o.tx();
      },
    } as unknown as Client;
    return { client, calls };
  }
  const saved = { ...WAIT };
  beforeEach(() => Object.assign(WAIT, { pollMs: 1, maxErrors: 3 }));
  afterEach(() => Object.assign(WAIT, saved));

  for (const [name, err] of [
    ["TimeoutError（data に submit の要求）", timeout],
    ["DisconnectedError（ws.send の失敗、data に Error）", wsSendFailed],
    ["DisconnectedError（close、data なし）", closed],
  ] as const) {
    it(`${name}：台帳で見つかれば、その結果を返す`, async () => {
      let n = 0;
      const meta = { TransactionResult: "tesSUCCESS" };
      const { client, calls } = clientWith({
        submitError: err,
        tx: async () => {
          if (n++ === 0) throw notFound(false);
          return { result: { validated: true, meta } };
        },
        ledger: async () => 95,
      });
      const r = await send(client, A, pay);
      expect(r.code).toBe("tesSUCCESS");
      expect(r.meta).toEqual(meta);
      expect(calls.submit).toBe(1);
      expect(calls.tx[0]).toMatchObject({ min_ledger: 80, max_ledger: 100 });
    });
  }

  it("LastLedgerSequence を超え、範囲をすべて探して見つからなければ「未取り込み」", async () => {
    let ledger = 99;
    const { client } = clientWith({ tx: async () => { throw notFound(ledger > 101); }, ledger: async () => ledger++ });
    const r = await send(client, A, pay);
    expect(r.code).toBe("未取り込み（送信時 応答なし）");
    expect(r.meta).toBeUndefined();
  });

  it("LastLedgerSequence を超えても searched_all が false のままなら、確定せずに例外", async () => {
    const { client } = clientWith({ tx: async () => { throw notFound(false); }, ledger: async () => 150 });
    await expect(send(client, A, pay)).rejects.toThrow("確かめられません");
  });

  it("切れていれば再接続してから引く", async () => {
    let connected = false;
    const { client, calls } = clientWith({
      connected: () => connected,
      connect: async () => {
        connected = true;
      },
      tx: async () => ({ result: { validated: true, meta: { TransactionResult: "tesSUCCESS" } } }),
      ledger: async () => 95,
    });
    expect((await send(client, A, pay)).code).toBe("tesSUCCESS");
    expect(calls.connect).toBe(1);
  });

  it("待ちの間の通信エラーが上限を超えたら例外（結果を確定できない）", async () => {
    const { client } = clientWith({ tx: async () => { throw closed(); }, ledger: async () => 95 });
    await expect(send(client, A, pay)).rejects.toThrow("結果を確かめられません");
  });

  it("サーバーが応答して拒否した（RippledError）ときは、待たずにそのまま返す", async () => {
    const { client, calls } = clientWith({
      submitError: () => rippledError({ error: "invalidTransaction", error_exception: "fails local checks" }),
      tx: async () => ({}),
      ledger: async () => 95,
    });
    expect((await send(client, A, pay)).code).toBe("invalidTransaction：fails local checks");
    expect(calls.tx).toHaveLength(0);
  });
});

describe("submit の仮の結果が tel・tef のとき（暫定。別のサーバーで後から台帳に入りうる）", () => {
  const pay = { TransactionType: "Payment", Account: A.address, Destination: B.address, Amount: "1000" };
  function clientWith(o: { engineResult: string; tx: () => Promise<unknown>; ledger: () => Promise<number> }) {
    const calls = { submit: 0, tx: 0 };
    const client = {
      autofill: async (tx: Record<string, unknown>) => ({ ...tx, Sequence: 10, Fee: "12", LastLedgerSequence: 100 }),
      isConnected: () => true,
      getLedgerIndex: o.ledger,
      request: async (req: Record<string, unknown>) => {
        if (req.command === "submit") {
          calls.submit++;
          return { result: { engine_result: o.engineResult } };
        }
        calls.tx++;
        return o.tx();
      },
    } as unknown as Client;
    return { client, calls };
  }
  const saved = { ...WAIT };
  beforeEach(() => Object.assign(WAIT, { pollMs: 1, maxErrors: 3 }));
  afterEach(() => Object.assign(WAIT, saved));

  for (const code of ["telINSUF_FEE_P", "tefPAST_SEQ"]) {
    it(`${code}：LastLedgerSequence を過ぎ、searched_all: true で見つからなければ、そのコードを返す（meta なし）`, async () => {
      let ledger = 99;
      const { client, calls } = clientWith({ engineResult: code, tx: async () => { throw notFound(ledger > 101); }, ledger: async () => ledger++ });
      const r = await send(client, A, pay);
      expect(r.code).toBe(code);
      expect(r.meta).toBeUndefined();
      // LastLedgerSequence（100）を過ぎるまで台帳を引いた
      expect(calls.tx).toBeGreaterThan(1);
      expect(ledger).toBeGreaterThan(101);
    });

    it(`${code}：LastLedgerSequence の前に台帳に入っていれば、その結果を返す`, async () => {
      const meta = { TransactionResult: "tesSUCCESS" };
      const { client } = clientWith({ engineResult: code, tx: async () => ({ result: { validated: true, meta, ledger_index: 98 } }), ledger: async () => 97 });
      const r = await send(client, A, pay);
      expect(r.code).toBe("tesSUCCESS");
      expect(r.meta).toEqual(meta);
      expect(r.ledgerIndex).toBe(98);
    });

    it(`${code}：台帳にあるか確かめられなければ例外（確定しない）`, async () => {
      const { client } = clientWith({ engineResult: code, tx: async () => { throw notFound(false); }, ledger: async () => 150 });
      await expect(send(client, A, pay)).rejects.toThrow("確かめられません");
    });
  }

  it("tem は台帳を引かずにすぐ返す", async () => {
    const { client, calls } = clientWith({ engineResult: "temBAD_FEE", tx: async () => ({}), ledger: async () => 95 });
    expect((await send(client, A, pay)).code).toBe("temBAD_FEE");
    expect(calls.tx).toBe(0);
  });
});
