/**
 * Permission Delegation（委任）。取引の種類の単位で、自分の名前で送る権限を他のアカウントに渡す。
 */
import type { Client, Wallet } from "xrpl";
import { type SendOptions, type TxOutcome, sendOrThrow } from "./tx.ts";

/** from が to に、permissions（取引の種類の名前。例：Payment、CredentialCreate）の送信を委任する。空の配列で取り消し */
export function delegateSet(client: Client, from: Wallet, to: string, permissions: string[], opts?: SendOptions): Promise<TxOutcome> {
  return sendOrThrow(
    client,
    from,
    {
      TransactionType: "DelegateSet",
      Account: from.address,
      Authorize: to,
      Permissions: permissions.map((p) => ({ Permission: { PermissionValue: p } })),
    },
    "委任（DelegateSet）",
    opts,
  );
}
