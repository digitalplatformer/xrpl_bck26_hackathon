/**
 * RLUSD（トラストラインで持つ IOU）のトラストライン、送付、残高。
 */
import type { Client, Wallet } from "xrpl";
import { RLUSD_CURRENCY, RLUSD_ISSUER, rlusd } from "./amount.ts";
import type { MemoEntry } from "./memo.ts";
import { type SendOptions, type Tx, type TxOutcome, sendOrThrow } from "./tx.ts";

/** RLUSD のトラストラインを張る（上限 1000） */
export function trustRlusd(client: Client, w: Wallet, opts?: SendOptions): Promise<TxOutcome> {
  return sendOrThrow(client, w, { TransactionType: "TrustSet", Account: w.address, LimitAmount: rlusd(1000) }, "RLUSD のトラストライン", opts);
}

/** RLUSD を送る */
export function payRlusd(client: Client, from: Wallet, to: string, amount: number, memos?: MemoEntry[], opts?: SendOptions): Promise<TxOutcome> {
  const tx: Tx = { TransactionType: "Payment", Account: from.address, Destination: to, Amount: rlusd(amount) };
  if (memos?.length) tx.Memos = memos;
  return sendOrThrow(client, from, tx, "RLUSD の送付", opts);
}

/** RLUSD の残高（検証済みの台帳）。トラストラインがなければ 0 */
export async function rlusdBalance(client: Client, address: string): Promise<number> {
  const r = await client.request({ command: "account_lines", account: address, peer: RLUSD_ISSUER, ledger_index: "validated" });
  const line = r.result.lines.find((l) => l.currency === RLUSD_CURRENCY);
  return line ? Number(line.balance) : 0;
}
