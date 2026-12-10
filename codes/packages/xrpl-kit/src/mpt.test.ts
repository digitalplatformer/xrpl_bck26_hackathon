import { describe, expect, it } from "vitest";
import { type Client, Wallet, decode } from "xrpl";
import { MPT_FLAGS, approveMptHolder, requestMptHold } from "./mpt.ts";

describe("MPT のフラグ", () => {
  it("市分（CanEscrow・CanTransfer・RequireAuth・CanClawback）は 0x6c", () =>
    expect(MPT_FLAGS.CanEscrow | MPT_FLAGS.CanTransfer | MPT_FLAGS.RequireAuth | MPT_FLAGS.CanClawback).toBe(0x6c));
  it("基金分（CanTransfer・RequireAuth・CanClawback）は 0x64", () =>
    expect(MPT_FLAGS.CanTransfer | MPT_FLAGS.RequireAuth | MPT_FLAGS.CanClawback).toBe(0x64));
});

describe("保有の許可の2件（requestMptHold・approveMptHolder）", () => {
  const I = Wallet.generate();
  const H = Wallet.generate();
  const ID = "0000000100000000000000000000000000000000000000AA";
  /** submit した blob を取っておき、temMALFORMED を返す偽のクライアント */
  function fakeClient() {
    const submitted: string[] = [];
    const client = {
      autofill: async (tx: Record<string, unknown>) => ({ ...tx, Sequence: 1, Fee: "12", LastLedgerSequence: 100 }),
      request: async (req: { command: string; tx_blob?: string }) => {
        submitted.push(req.tx_blob!);
        return { result: { engine_result: "temMALFORMED" } };
      },
    } as unknown as Client;
    return { client, submitted };
  }

  it("requestMptHold：保有者が Holder なしの MPTokenAuthorize に署名する", async () => {
    const { client, submitted } = fakeClient();
    const hashes: string[] = [];
    await expect(requestMptHold(client, H, ID, { onSigned: (s) => hashes.push(s.hash) })).rejects.toThrow("temMALFORMED");
    const d = decode(submitted[0]!);
    expect(d).toMatchObject({ TransactionType: "MPTokenAuthorize", Account: H.address, MPTokenIssuanceID: ID, SigningPubKey: H.publicKey });
    expect(d.Holder).toBeUndefined();
    expect(hashes).toHaveLength(1);
  });

  it("approveMptHolder：発行者が Holder を指定した MPTokenAuthorize に署名する", async () => {
    const { client, submitted } = fakeClient();
    await expect(approveMptHolder(client, I, ID, H.address)).rejects.toThrow("temMALFORMED");
    expect(decode(submitted[0]!)).toMatchObject({ TransactionType: "MPTokenAuthorize", Account: I.address, MPTokenIssuanceID: ID, Holder: H.address, SigningPubKey: I.publicKey });
  });
});
