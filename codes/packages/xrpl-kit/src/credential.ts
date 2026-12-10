/**
 * Credential の作成（発行者）と受諾（宛先の本人）。CredentialType と URI は内部で hex にする。
 */
import { type Client, type Wallet, convertStringToHex } from "xrpl";
import { type SendOptions, type Tx, type TxOutcome, sendOrThrow } from "./tx.ts";

/** issuer が subject 宛てに Credential を作る */
export function createCredential(client: Client, issuer: Wallet, subject: string, type: string, uri?: string, opts?: SendOptions): Promise<TxOutcome> {
  const tx: Tx = { TransactionType: "CredentialCreate", Account: issuer.address, Subject: subject, CredentialType: convertStringToHex(type) };
  if (uri !== undefined) tx.URI = convertStringToHex(uri);
  return sendOrThrow(client, issuer, tx, `Credential（${type}）の作成`, opts);
}

/** subject が issuer の作った Credential を受諾する。受諾で有効になり、リザーブの持ち主が subject に移る */
export function acceptCredential(client: Client, subject: Wallet, issuer: string, type: string, opts?: SendOptions): Promise<TxOutcome> {
  return sendOrThrow(
    client,
    subject,
    { TransactionType: "CredentialAccept", Account: subject.address, Issuer: issuer, CredentialType: convertStringToHex(type) },
    `Credential（${type}）の受諾`,
    opts,
  );
}
