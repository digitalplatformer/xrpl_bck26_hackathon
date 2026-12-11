/**
 * 台帳への接続、鍵、Batch の送信の薄い包み。setup が書いた world.json と keys.json を使う。
 * デモ用なので、失敗はそのまま例外にして API の 500 で返す（CLAUDE.md）。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { readKeys, type Keys, type World } from "@bck2026/config";
import { type BatchOutcome, type Tx, type TxOutcome, connect, explorerUrl, send, sendBatch } from "@bck2026/xrpl-kit";
import { type Client, Wallet, convertHexToString } from "xrpl";

/** Ripple の時刻（2000-01-01 からの秒）と Unix の時刻の差 */
export const RIPPLE_EPOCH = 946684800;

export const toRippleTime = (d: Date) => Math.floor(d.getTime() / 1000) - RIPPLE_EPOCH;
export const fromRippleTime = (t: number) => new Date((t + RIPPLE_EPOCH) * 1000);

export class LedgerError extends Error {
  constructor(
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
  }
}

export interface Ledger {
  world: World;
  /** 鍵の名前（World.accounts のパス。例 `shelters.S01.reception`、`citizens.C01`）の Wallet */
  wallet(key: string): Wallet;
  /** 鍵の名前のアドレス */
  address(key: string): string;
  /** 鍵を足す（受付でその場で作った市民の鍵。people.ts） */
  register(key: string, seed: string): void;
  client(): Promise<Client>;
  /** 検証済みの台帳の閉じた時刻（Ripple の時刻） */
  now(): Promise<number>;
  /** その台帳の閉じた時刻 */
  closedAt(ledgerIndex: number): Promise<Date>;
  /** 1件送る。tesSUCCESS でなければ例外 */
  submit(signer: Wallet, tx: Tx, label: string): Promise<TxOutcome>;
  /** Batch を送る。内側がすべて入らなければ例外（B-5） */
  batch(outer: Wallet, inners: Tx[], signers: Wallet[], label: string): Promise<BatchOutcome>;
  /** 同じ人が外側になる取引を8件ずつの Batch にまとめて送る（1件だけなら単独で送る） */
  sendMany(outer: Wallet, txs: Tx[], label: string): Promise<{ hash: string; ledgerIndex?: number }[]>;
}

export function openLedger(world: World, keys: Keys = readKeys()): Ledger {
  const wallets = new Map<string, Wallet>();
  let client: Client | undefined;
  const wallet = (key: string) => {
    let w = wallets.get(key);
    if (!w) {
      // 「faucet」はローカルフォーセット（setup と同じ鍵）。その場で受け付けた市民のアカウントを作る XRP を送る
      const seed = keys[key] ?? (key === "faucet" ? faucetSeed() : undefined);
      if (!seed) throw new LedgerError(`${key} の鍵が keys.json にありません`);
      w = Wallet.fromSeed(seed);
      wallets.set(key, w);
    }
    return w;
  };
  const getClient = async () => {
    if (!client) client = await connect();
    if (!client.isConnected()) await client.connect();
    return client;
  };
  const ledger: Ledger = {
    world,
    wallet,
    address: (key) => wallet(key).address,
    register(key, seed) {
      keys[key] = seed;
      wallets.delete(key);
    },
    client: getClient,
    async now() {
      const c = await getClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r: any = await c.request({ command: "ledger", ledger_index: "validated" });
      return r.result.ledger.close_time as number;
    },
    async closedAt(ledgerIndex) {
      const c = await getClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r: any = await c.request({ command: "ledger", ledger_index: ledgerIndex });
      return fromRippleTime(r.result.ledger.close_time as number);
    },
    async submit(signer, tx, label) {
      const r = await send(await getClient(), signer, tx);
      if (r.code !== "tesSUCCESS") throw new LedgerError(`${label}が台帳に入りませんでした（${r.code}）`, { hash: r.hash });
      return r;
    },
    async batch(outer, inners, signers, label) {
      const r = await sendBatch(await getClient(), outer, inners, signers);
      if (!r.ok) {
        throw new LedgerError(`${label}の Batch が通りませんでした（外側 ${r.code}、内側 ${r.inner.map((x) => x.code).join("・")}）`, {
          hash: r.hash,
          inner: r.inner,
        });
      }
      return r;
    },
    async sendMany(outer, txs, label) {
      const out: { hash: string; ledgerIndex?: number }[] = [];
      for (let i = 0; i < txs.length; i += 8) {
        const chunk = txs.slice(i, i + 8);
        const r = chunk.length === 1 ? await ledger.submit(outer, chunk[0]!, label) : await ledger.batch(outer, chunk, [], label);
        out.push({ hash: r.hash!, ...(r.ledgerIndex === undefined ? {} : { ledgerIndex: r.ledgerIndex }) });
      }
      return out;
    },
  };
  return ledger;
}

/** ローカルフォーセットの seed。既定は リポジトリ直下の .state/local-faucet.json（setup の faucet.ts と同じ）。FAUCET_KEY_PATH で変えられる */
function faucetSeed(): string | undefined {
  const path = process.env.FAUCET_KEY_PATH ?? resolve(import.meta.dirname, "../../../.state/local-faucet.json");
  try {
    return (JSON.parse(readFileSync(path, "utf8")) as { seed?: string }).seed;
  } catch {
    return undefined;
  }
}

/** Batch の内側 i 番目の Sequence（autofill 後の値）。エスクローの OfferSequence に使う */
export function innerSequence(r: BatchOutcome, i: number): number {
  const seq = r.tx?.RawTransactions?.[i]?.RawTransaction?.Sequence;
  if (typeof seq !== "number") throw new LedgerError(`Batch の内側 ${i} の Sequence がありません`);
  return seq;
}

/** account の Credential（受諾前を含む） */
export async function credentialsOf(ledger: Ledger, account: string): Promise<{ issuer: string; type: string; accepted: boolean; expiration?: number }[]> {
  const c = await ledger.client();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r: any = await c.request({ command: "account_objects", account, type: "credential", ledger_index: "validated" } as never);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return r.result.account_objects.map((o: any) => ({
    issuer: o.Issuer,
    type: convertHexToString(o.CredentialType),
    accepted: (o.Flags & 0x00010000) !== 0,
    ...(o.Expiration === undefined ? {} : { expiration: o.Expiration }),
  }));
}

/** 応答に付ける取引のリンク */
export const txLink = (hash: string | undefined) => (hash ? { hash, url: explorerUrl(hash) } : undefined);
