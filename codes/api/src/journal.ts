/**
 * 残高の仕訳（台帳の外）。画面に出す残高は台帳に聞かず、このデータベースの記録から出す。
 * - 台帳に送った取引が tesSUCCESS になったら、残高の動き（誰の、どの資産が、いくら）を1行ずつ記録する。取引のハッシュも残す
 * - 最初の残高は setup が送った額（world.json の補充・自主財源・寄付）から作る
 * - 台帳の残高を動かす取引は、setup と API しか送らない前提。デモなので、台帳とずれても直さない
 */
import type { World } from "@bck2026/config";
import { type Tx, fromMptValue, roundCents } from "@bck2026/xrpl-kit";
import type { Database } from "./db.ts";
import type { Ledger } from "./ledger.ts";

export type Asset = "city" | "fund" | "rlusd";

export const JOURNAL_TABLE = `CREATE TABLE IF NOT EXISTS journal (world TEXT NOT NULL, account TEXT NOT NULL, asset TEXT NOT NULL,
  amount REAL NOT NULL, tx_type TEXT NOT NULL, tx_hash TEXT, created_at TEXT NOT NULL)`;

interface Entry {
  account: string;
  asset: Asset;
  amount: number;
  txType: string;
}

/** Amount から資産と額（USD）。XRP（文字列）と知らない資産は null */
function assetOf(world: World, amount: unknown): { asset: Asset; value: number } | null {
  if (!amount || typeof amount !== "object") return null;
  const a = amount as { mpt_issuance_id?: string; currency?: string; issuer?: string; value: string };
  if (a.mpt_issuance_id === world.mpt.city.issuanceId) return { asset: "city", value: fromMptValue(a.value, world.mpt.city.assetScale ?? 2) };
  if (a.mpt_issuance_id === world.mpt.fund.issuanceId) return { asset: "fund", value: fromMptValue(a.value, world.mpt.fund.assetScale ?? 2) };
  if (a.currency && a.currency === world.rlusd?.currency && a.issuer === world.rlusd?.issuer) return { asset: "rlusd", value: Number(a.value) };
  return null;
}

/** 取引1件の残高の動き。給付エスクローの額は escrows の表（id は `<Owner>:<Sequence>`）から読む */
async function entriesOf(db: Database, world: World, tx: Tx): Promise<Entry[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = tx as any;
  const type = t.TransactionType as string;
  const escrow = async () => {
    const [row] = await db.query<{ amount: number; citizen_id: string }>("SELECT amount, citizen_id FROM escrows WHERE id = ?", [`${t.Owner}:${t.OfferSequence}`]);
    return row;
  };
  switch (type) {
    case "Payment": {
      const x = assetOf(world, t.Amount);
      return x ? [{ account: t.Account, asset: x.asset, amount: -x.value, txType: type }, { account: t.Destination, asset: x.asset, amount: x.value, txType: type }] : [];
    }
    case "EscrowCreate": {
      // 給付用からエスクローに移る（エスクローの中の額は escrows の表で数える）
      const x = assetOf(world, t.Amount);
      return x ? [{ account: t.Account, asset: x.asset, amount: -x.value, txType: type }] : [];
    }
    case "EscrowFinish": {
      const e = await escrow();
      const to = e && world.accounts.citizens[e.citizen_id];
      return e && to ? [{ account: to, asset: "city", amount: Number(e.amount), txType: type }] : [];
    }
    case "EscrowCancel": {
      const e = await escrow();
      return e ? [{ account: t.Owner, asset: "city", amount: Number(e.amount), txType: type }] : [];
    }
    case "Clawback": {
      const x = assetOf(world, t.Amount);
      return x ? [{ account: t.Holder, asset: x.asset, amount: -x.value, txType: type }] : [];
    }
    default:
      return [];
  }
}

const now = () => new Date().toISOString();

async function insert(db: Database, world: World, entries: Entry[], hash: string | null) {
  for (const e of entries) {
    await db.query("INSERT INTO journal (world, account, asset, amount, tx_type, tx_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [
      world.createdAt, e.account, e.asset, e.amount, e.txType, hash, now(),
    ]);
  }
}

/** 送った取引（tesSUCCESS のもの）を記録する */
export async function recordTxs(db: Database, world: World, txs: Tx[], hash: string | undefined): Promise<void> {
  for (const tx of txs) await insert(db, world, await entriesOf(db, world, tx), hash ?? null);
}

/**
 * この world（setup）の最初の残高がまだなければ入れる。setup が送った額は world.json にある。
 * 残高は並行に読まれるので、同じデータベースと world では1回だけ流す（同時に確かめて二重に入れないため）
 */
const opening = new WeakMap<Database, Map<string, Promise<void>>>();
function ensureOpening(db: Database, world: World): Promise<void> {
  let byWorld = opening.get(db);
  if (!byWorld) opening.set(db, (byWorld = new Map()));
  let p = byWorld.get(world.createdAt);
  if (!p) byWorld.set(world.createdAt, (p = insertOpening(db, world)));
  return p;
}

async function insertOpening(db: Database, world: World): Promise<void> {
  const [row] = await db.query<{ n: number }>("SELECT COUNT(*) AS n FROM journal WHERE world = ? AND tx_type = 'setup'", [world.createdAt]);
  if (Number(row?.n ?? 0) > 0) return;
  const sum = (k: "rlusd" | "fundMpt") => roundCents((world.donations ?? []).reduce((s, x) => s + (x[k] ?? 0), 0));
  const entries: Entry[] = [
    { account: world.accounts.ownFunds, asset: "rlusd", amount: world.demo.ownFundsRlusd ?? 0, txType: "setup" },
    { account: world.accounts.fundReceiver, asset: "rlusd", amount: sum("rlusd"), txType: "setup" },
    { account: world.accounts.fundReceiver, asset: "fund", amount: sum("fundMpt"), txType: "setup" },
    ...Object.entries(world.demo.refillUsd ?? {}).map(([sid, usd]) => ({
      account: world.accounts.shelters?.[sid as keyof World["accounts"]["shelters"]]?.benefit, asset: "city" as const, amount: usd, txType: "setup",
    })),
  ].filter((e): e is Entry => !!e.account && e.amount !== 0);
  // 記録がない world でも「入れた」ことが分かるように、0 の行を1つ入れる
  await insert(db, world, entries.length ? entries : [{ account: "-", asset: "city", amount: 0, txType: "setup" }], null);
}

/** 残高（仕訳の合計）。key は `<アドレス>:<資産>` */
export async function balances(db: Database, world: World): Promise<Map<string, number>> {
  await ensureOpening(db, world);
  const rows = await db.query<{ account: string; asset: string; total: number }>(
    "SELECT account, asset, SUM(amount) AS total FROM journal WHERE world = ? GROUP BY account, asset",
    [world.createdAt],
  );
  return new Map(rows.map((r) => [`${r.account}:${r.asset}`, roundCents(Number(r.total))]));
}

export async function balance(db: Database, world: World, account: string, asset: Asset): Promise<number> {
  return (await balances(db, world)).get(`${account}:${asset}`) ?? 0;
}

/** 残高を value にする（テストと手直し用）。差分の行を1つ足す */
export async function setBalance(db: Database, world: World, account: string, asset: Asset, value: number): Promise<void> {
  const cur = await balance(db, world, account, asset);
  if (cur !== value) await insert(db, world, [{ account, asset, amount: roundCents(value - cur), txType: "adjust" }], null);
}

/** 台帳の包みに仕訳の記録を足す。送った取引が通ったら（例外にならなければ）記録する */
export function withJournal(db: Database, ledger: Ledger): Ledger {
  const { world } = ledger;
  return {
    ...ledger,
    async submit(signer, tx, label) {
      const r = await ledger.submit(signer, tx, label);
      await recordTxs(db, world, [tx], r.hash);
      return r;
    },
    async batch(outer, inners, signers, label) {
      const r = await ledger.batch(outer, inners, signers, label);
      await recordTxs(db, world, inners, r.hash);
      return r;
    },
    async sendMany(outer, txs, label) {
      const out = await ledger.sendMany(outer, txs, label);
      // sendMany は8件ずつ送るので、i 件目の取引は out[i / 8] に入っている
      for (const [i, sent] of out.entries()) await recordTxs(db, world, txs.slice(i * 8, i * 8 + 8), sent.hash);
      return out;
    },
  };
}
