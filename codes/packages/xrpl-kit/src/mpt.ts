/**
 * MPT（Multi-Purpose Token）の発行、保有の許可、送付、発行の情報の読み取り。AssetScale は 2（1 USD = 100）。
 */
import { type Client, type Wallet, convertStringToHex } from "xrpl";
import { fromMptValue, mpt } from "./amount.ts";
import type { MemoEntry } from "./memo.ts";
import { type SendOptions, type Tx, type TxOutcome, sendOrThrow } from "./tx.ts";

/** MPTokenIssuanceCreate のフラグ */
export const MPT_FLAGS = { CanLock: 0x02, RequireAuth: 0x04, CanEscrow: 0x08, CanTrade: 0x10, CanTransfer: 0x20, CanClawback: 0x40 } as const;

/** MPT を発行する（AssetScale 2）。metadata は JSON を hex にして MPTokenMetadata に入れる。id は meta の mpt_issuance_id */
export async function createMptIssuance(
  client: Client,
  issuer: Wallet,
  o: { flags: number; metadata: object },
  opts?: SendOptions,
): Promise<{ id: string; outcome: TxOutcome }> {
  const outcome = await sendOrThrow(
    client,
    issuer,
    {
      TransactionType: "MPTokenIssuanceCreate",
      Account: issuer.address,
      Flags: o.flags,
      AssetScale: 2,
      MPTokenMetadata: convertStringToHex(JSON.stringify(o.metadata)),
    },
    "MPT の発行",
    opts,
  );
  const id: string | undefined = outcome.meta?.mpt_issuance_id;
  if (!id) throw new Error(`MPT の発行の結果に mpt_issuance_id がありません（${outcome.hash}）`);
  return { id, outcome };
}

/** 保有の許可の1件目：保有者が MPTokenAuthorize（Holder なし）で申し込む。保有者の MPToken ができる */
export function requestMptHold(client: Client, holder: Wallet, id: string, opts?: SendOptions): Promise<TxOutcome> {
  return sendOrThrow(
    client,
    holder,
    { TransactionType: "MPTokenAuthorize", Account: holder.address, MPTokenIssuanceID: id },
    "MPT の保有の申し込み",
    opts,
  );
}

/** 保有の許可の2件目：発行者が Holder を指定した MPTokenAuthorize で許可する（RequireAuth のとき） */
export function approveMptHolder(client: Client, issuer: Wallet, id: string, holder: string, opts?: SendOptions): Promise<TxOutcome> {
  return sendOrThrow(
    client,
    issuer,
    { TransactionType: "MPTokenAuthorize", Account: issuer.address, MPTokenIssuanceID: id, Holder: holder },
    "MPT の保有の許可",
    opts,
  );
}

/** 保有の許可。requestMptHold の後に approveMptHolder を送る */
export async function authorizeMptHolder(client: Client, issuer: Wallet, id: string, holder: Wallet): Promise<TxOutcome[]> {
  const a = await requestMptHold(client, holder, id);
  const b = await approveMptHolder(client, issuer, id, holder.address);
  return [a, b];
}

/** MPT を送る。usd は USD の額 */
export function payMpt(client: Client, from: Wallet, to: string, id: string, usd: number, memos?: MemoEntry[], opts?: SendOptions): Promise<TxOutcome> {
  const tx: Tx = { TransactionType: "Payment", Account: from.address, Destination: to, Amount: mpt(id, usd) };
  if (memos?.length) tx.Memos = memos;
  return sendOrThrow(client, from, tx, "MPT の送付", opts);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ledgerEntry(client: Client, req: Tx): Promise<any | undefined> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r: any = await client.request({ command: "ledger_entry", ledger_index: "validated", ...req } as never);
    return r.result.node;
  } catch (e) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((e as any)?.data?.error === "entryNotFound") return undefined;
    throw e;
  }
}

/** 発行済みで流通している額（MPTokenIssuance の OutstandingAmount）を USD で返す */
export async function mptOutstanding(client: Client, id: string): Promise<number> {
  const n = await ledgerEntry(client, { mpt_issuance: id });
  if (!n) throw new Error(`MPT の発行が見つかりません：${id}`);
  return fromMptValue(n.OutstandingAmount ?? "0");
}

/** account の MPT の保有額（USD）。MPToken がなければ（保有の申し込みをしていなければ）undefined */
export async function mptBalance(client: Client, id: string, account: string): Promise<number | undefined> {
  const n = await ledgerEntry(client, { mptoken: { mpt_issuance_id: id, account } });
  return n ? fromMptValue(n.MPTAmount ?? "0") : undefined;
}
