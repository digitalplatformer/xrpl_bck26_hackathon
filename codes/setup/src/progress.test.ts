import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { type Client, RippledError } from "xrpl";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Progress } from "./progress.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bck2026-setup-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("Progress", () => {
  it("ファイルがなければ空", () => {
    const p = Progress.load(dir);
    expect(p.receptionAt).toBeUndefined();
    expect(p.amountScale).toBeUndefined();
    expect(p.hashes()).toEqual([]);
  });

  it("setup-state.json が壊れていれば、パスと「壊れています」を含む例外", () => {
    writeFileSync(join(dir, "setup-state.json"), '{"done": {');
    expect(() => Progress.load(dir)).toThrow(/setup-state\.json が壊れています/);
    expect(() => Progress.load(dir)).toThrow(dir);
  });

  it("成功した取引は2回目に呼ばれない", async () => {
    const fn = vi.fn(async () => ({ value: "x", hash: "H1" }));
    await Progress.load(dir).once("a", fn);
    expect(await Progress.load(dir).once("a", fn)).toBe("x");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("成功したらすぐ setup-state.json に書く", async () => {
    await Progress.load(dir).once("a", async () => ({ value: { n: 1 }, hash: "H1" }));
    const saved = JSON.parse(readFileSync(join(dir, "setup-state.json"), "utf8"));
    expect(saved.done.a).toEqual({ value: { n: 1 }, hash: "H1" });
  });

  it("失敗した取引は記録されず、次に呼ばれる", async () => {
    const bad = vi.fn(async (): Promise<{ value: string }> => {
      throw new Error("tecNO_PERMISSION");
    });
    await expect(Progress.load(dir).once("a", bad)).rejects.toThrow("tecNO_PERMISSION");
    const good = vi.fn(async () => ({ value: "ok", hash: "H2" }));
    expect(await Progress.load(dir).once("a", good)).toBe("ok");
    expect(good).toHaveBeenCalledTimes(1);
    expect(Progress.load(dir).hashes()).toEqual([{ key: "a", hash: "H2" }]);
  });

  it("記録が1件でもあれば、receptionAt と amountScale は保存した値が残る", async () => {
    const p0 = Progress.load(dir);
    const first = p0.init({ receptionAt: "2026-12-10T06:00:00.000Z", amountScale: 0.01 });
    expect(first).toEqual({ receptionAt: "2026-12-10T06:00:00.000Z", amountScale: 0.01, ignored: false });
    await p0.once("wallet:a", async () => ({ value: "sEd" }));
    const p = Progress.load(dir);
    const second = p.init({ receptionAt: "2026-12-11T00:00:00.000Z", amountScale: 1 });
    expect(second).toEqual({ receptionAt: "2026-12-10T06:00:00.000Z", amountScale: 0.01, ignored: true });
    expect(p.receptionAt).toBe("2026-12-10T06:00:00.000Z");
    expect(p.amountScale).toBe(0.01);
  });

  it("記録がない（手順0で止まった）うちは、次の引数で上書きする", () => {
    Progress.load(dir).init({ receptionAt: "2026-12-10T06:00:00.000Z", amountScale: 0.01 });
    const p = Progress.load(dir);
    const r = p.init({ receptionAt: "2026-12-11T00:00:00.000Z", amountScale: 1 });
    expect(r).toEqual({ receptionAt: "2026-12-11T00:00:00.000Z", amountScale: 1, ignored: false });
    expect(Progress.load(dir).amountScale).toBe(1);
  });

  it("pending だけがあるときも保存した値を使う", async () => {
    const p = Progress.load(dir);
    p.init({ receptionAt: "2026-12-10T06:00:00.000Z", amountScale: 0.01 });
    const client = { getLedgerIndex: async () => 1 } as unknown as Client;
    await expect(
      p.onceTx("fund:a", client, async (onSigned) => {
        onSigned({ hash: "H", minLedger: 1, lastLedgerSequence: 2 });
        throw new Error("Ctrl-C");
      }, () => ""),
    ).rejects.toThrow("Ctrl-C");
    const r = Progress.load(dir).init({ receptionAt: "2026-12-11T00:00:00.000Z", amountScale: 1 });
    expect(r).toEqual({ receptionAt: "2026-12-10T06:00:00.000Z", amountScale: 0.01, ignored: true });
  });

  it("引数が保存した値と同じなら ignored は false", async () => {
    const p = Progress.load(dir);
    p.init({ receptionAt: "2026-12-10T06:00:00.000Z", amountScale: 0.01 });
    await p.once("wallet:a", async () => ({ value: "sEd" }));
    expect(Progress.load(dir).init({ receptionAt: "2026-12-10T06:00:00.000Z", amountScale: 0.01 }).ignored).toBe(false);
  });

  it("hashes はハッシュのある手順だけを記録順に返す", async () => {
    const p = Progress.load(dir);
    await p.once("wallet.donor", async () => ({ value: "sEd..." }));
    await p.once("trust.donor", async () => ({ value: null, hash: "H1" }));
    await p.once("mpt.city", async () => ({ value: "ID", hash: "H2" }));
    expect(Progress.load(dir).hashes()).toEqual([
      { key: "trust.donor", hash: "H1" },
      { key: "mpt.city", hash: "H2" },
    ]);
  });
});

describe("Progress.value", () => {
  it("済んだ取引の value を返し、なければ案内つきで例外", async () => {
    const dir = mkdtempSync(join(tmpdir(), "progress-value-"));
    const p = Progress.load(dir);
    await p.once("mpt:city", async () => ({ value: "ID1", hash: "H" }));
    expect(Progress.load(dir).value<string>("mpt:city")).toBe("ID1");
    expect(() => p.value("mpt:fund")).toThrow(/前の手順/);
  });
});

describe("Progress.onceTx（送る前にハッシュを記録し、流し直しで台帳を引く）", () => {
  /** tx は渡した関数で答え、getLedgerIndex は列の値を順に返す偽のクライアント */
  function fakeClient(tx: () => unknown, ledgers: number[] = [50]) {
    const calls = { tx: [] as Record<string, unknown>[], ledger: 0 };
    const client = {
      request: async (req: Record<string, unknown>) => {
        calls.tx.push(req);
        return tx();
      },
      getLedgerIndex: async () => ledgers[Math.min(calls.ledger++, ledgers.length - 1)],
    } as unknown as Client;
    return { client, calls };
  }
  /** xrpl.js が返すのと同じ形の txnNotFound */
  const notFound = (searchedAll: boolean) => () => {
    throw new RippledError("Transaction not found.", { status: "error", error: "txnNotFound", searched_all: searchedAll });
  };
  const success = (meta: object = {}) => ({ result: { validated: true, meta: { TransactionResult: "tesSUCCESS", ...meta } } });
  const SIGNED = { hash: "HOLD", minLedger: 80, lastLedgerSequence: 100 };

  /** pending を残したまま止まった状態の setup-state.json を作る */
  async function leavePending(key: string) {
    const p = Progress.load(dir);
    await expect(
      p.onceTx(
        key,
        fakeClient(notFound(true)).client,
        async (onSigned) => {
          onSigned(SIGNED);
          throw new Error("Ctrl-C");
        },
        () => "x",
      ),
    ).rejects.toThrow("Ctrl-C");
  }

  beforeEach(() => {
    Progress.pollMs = 1;
    Progress.maxUnknown = 3;
  });

  it("送る前（onSigned）に pending をファイルに書き、成功したら done に移す", async () => {
    const p = Progress.load(dir);
    const v = await p.onceTx(
      "fund:a",
      fakeClient(notFound(true)).client,
      async (onSigned) => {
        onSigned({ hash: "H1", minLedger: 80, lastLedgerSequence: 100 });
        const saved = JSON.parse(readFileSync(join(dir, "setup-state.json"), "utf8"));
        expect(saved.pending["fund:a"]).toEqual({ hash: "H1", minLedger: 80, lastLedgerSequence: 100 });
        return { value: "rA", hash: "H1" };
      },
      () => "unused",
    );
    expect(v).toBe("rA");
    const saved = JSON.parse(readFileSync(join(dir, "setup-state.json"), "utf8"));
    expect(saved.done["fund:a"]).toEqual({ value: "rA", hash: "H1" });
    expect(saved.pending?.["fund:a"]).toBeUndefined();
  });

  it("済んでいれば fn を呼ばない", async () => {
    await Progress.load(dir).onceTx("k", fakeClient(notFound(true)).client, async () => ({ value: 1, hash: "H" }), () => 0);
    const fn = vi.fn(async () => ({ value: 2, hash: "H2" }));
    expect(await Progress.load(dir).onceTx("k", fakeClient(notFound(true)).client, fn, () => 0)).toBe(1);
    expect(fn).not.toHaveBeenCalled();
  });

  it("pending が台帳で成功していれば、送り直さず recover で value を作って済みにする。範囲を付けて引く", async () => {
    await leavePending("mpt:city");
    const { client, calls } = fakeClient(() => success({ mpt_issuance_id: "ID9" }));
    const fn = vi.fn(async () => ({ value: "new", hash: "H2" }));
    const v = await Progress.load(dir).onceTx("mpt:city", client, fn, (o) => o.meta.mpt_issuance_id as string);
    expect(v).toBe("ID9");
    expect(fn).not.toHaveBeenCalled();
    expect(calls.tx[0]).toEqual({ command: "tx", transaction: "HOLD", min_ledger: 80, max_ledger: 100 });
    const p = Progress.load(dir);
    expect(p.value("mpt:city")).toBe("ID9");
    expect(p.hashes()).toEqual([{ key: "mpt:city", hash: "HOLD" }]);
    expect(p.pendingKeys()).toEqual([]);
  });

  it("pending が台帳で失敗していれば、pending を消して送り直す", async () => {
    await leavePending("trust:donor");
    const { client } = fakeClient(() => ({ result: { validated: true, meta: { TransactionResult: "tecNO_LINE" } } }));
    const fn = vi.fn(async () => ({ value: "ok", hash: "H2" }));
    expect(await Progress.load(dir).onceTx("trust:donor", client, fn, () => "rec")).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("期限（LastLedgerSequence）を過ぎ、範囲をすべて探して見つからなければ送り直す", async () => {
    await leavePending("rlusd:donor");
    const { client, calls } = fakeClient(notFound(true), [101]);
    const fn = vi.fn(async () => ({ value: 0.4, hash: "H2" }));
    expect(await Progress.load(dir).onceTx("rlusd:donor", client, fn, () => -1)).toBe(0.4);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(calls.tx).toHaveLength(1);
  });

  it("期限前なら期限を過ぎるまで待って引き直す（途中で見つかれば送らない）", async () => {
    await leavePending("rlusd:donor");
    let n = 0;
    const { client, calls } = fakeClient(() => (n++ < 2 ? notFound(false)() : success()), [99, 100, 101]);
    const fn = vi.fn(async () => ({ value: 0.4, hash: "H2" }));
    expect(await Progress.load(dir).onceTx("rlusd:donor", client, fn, () => 0.4)).toBe(0.4);
    expect(fn).not.toHaveBeenCalled();
    expect(calls.tx).toHaveLength(3);
  });

  it("待つうちに期限を過ぎ、すべて探して見つからなければ送り直す", async () => {
    await leavePending("rlusd:donor");
    let n = 0;
    const { client, calls } = fakeClient(() => notFound(n++ >= 2)(), [99, 100, 101]);
    const fn = vi.fn(async () => ({ value: 0.4, hash: "H2" }));
    expect(await Progress.load(dir).onceTx("rlusd:donor", client, fn, () => -1)).toBe(0.4);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(calls.tx).toHaveLength(3);
  });

  it("期限を過ぎても searched_all が false（ノードの履歴の欠け）なら送り直さず例外。pending は残る", async () => {
    await leavePending("rlusd:donor");
    const { client, calls } = fakeClient(notFound(false), [150]);
    const fn = vi.fn(async () => ({ value: 0.4, hash: "H2" }));
    await expect(Progress.load(dir).onceTx("rlusd:donor", client, fn, () => -1)).rejects.toThrow("確かめられません");
    expect(fn).not.toHaveBeenCalled();
    expect(calls.tx).toHaveLength(3);
    expect(Progress.load(dir).pendingKeys()).toEqual(["rlusd:donor"]);
  });

  it("settlePending は記録を変えずに、台帳に入ったかを返す", async () => {
    await leavePending("fund:a");
    const p = Progress.load(dir);
    expect(await p.settlePending("fund:a", fakeClient(() => success()).client)).toMatchObject({ applied: true });
    expect(await p.settlePending("fund:a", fakeClient(notFound(true), [101]).client)).toEqual({ applied: false });
    expect(p.pendingKeys()).toEqual(["fund:a"]);
  });
});

describe("setup-state.json の権限", () => {
  it("0600 で書く（seed が入るため）。既にあるファイルもそろえる", async () => {
    writeFileSync(join(dir, "setup-state.json"), JSON.stringify({ done: {} }), { mode: 0o644 });
    writeFileSync(join(dir, "setup-state.json.tmp"), "", { mode: 0o644 });
    await Progress.load(dir).once("wallet:a", async () => ({ value: "sEd" }));
    expect(statSync(join(dir, "setup-state.json")).mode & 0o777).toBe(0o600);
  });
});
