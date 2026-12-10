/**
 * Batch の組み立てと送信、内側ごとの成否の判定。
 *
 * - 内側には tfInnerBatchTxn を付ける（Fee 0・SigningPubKey 空は autofill が行う）
 * - 外側は tfAllOrNothing。内側の他のアカウントは BatchSigners で署名する
 * - 署名は xrpl.js で行う：autofill（BatchSigners の人数を渡し、1人ごとに基本手数料を上乗せ）→ signMultiBatch（BatchSigners 1人ずつ）
 *   → combineBatchSigners（まとめてアカウント ID の昇順に並べる）→ 外側の Wallet.sign
 * - 成否は外側の結果ではなく、内側のハッシュを1件ずつ tx で引いて判定する（B-5：外側が tesSUCCESS でも内側が1件も適用されないことがある）
 * - 内側は8件まで。超えるときは送らずに例外にする（B-4）
 */
import { type Client, type Wallet, combineBatchSigners, decode, hashes, signMultiBatch } from "xrpl";
import { type SendOptions, type Tx, type TxOutcome, signFailedCode, signedTx, submitBlob } from "./tx.ts";

export const tfInnerBatchTxn = 0x40000000;
export const tfAllOrNothing = 0x00010000;

/** 内側の件数の上限（B-4） */
export const MAX_BATCH_INNER = 8;

/** 内側の件数が 2〜8 件でなければ例外 */
export function assertInnerCount(n: number): void {
  if (n > MAX_BATCH_INNER) throw new Error(`Batch の内側は${MAX_BATCH_INNER}件までです（${n}件）`);
  if (n < 2) throw new Error(`Batch の内側は2件以上必要です（${n}件）`);
}

/** 内側の結果コードから成否を決める。外側の結果は見ない（B-5） */
export function judgeBatch(innerCodes: string[]): { ok: boolean; applied: number; total: number } {
  const applied = innerCodes.filter((c) => c === "tesSUCCESS").length;
  const total = innerCodes.length;
  return { ok: total > 0 && applied === total, applied, total };
}

/** 内側が外側と同じ台帳にない（その台帳を探し切って txnNotFound）。適用されなかった */
export const INNER_NOT_APPLIED = "未適用";
/** 内側の結果を引けなかった（通信の切断・タイムアウト、台帳を探し切れていないなど）。適用されたかどうか分からないので、送り直す前に台帳を確かめる */
export const INNER_UNVERIFIED = "確認できず";

/**
 * 内側1件の結果を tx で引く。内側は外側と同じ台帳に入るので、外側の台帳番号（ledgerIndex）だけを範囲にして引く。
 * txnNotFound で searched_all が true（その台帳を探し切った）のときだけ「未適用」。
 * 外側の台帳番号が分からない、searched_all が true でない、それ以外の失敗、未検証は「確認できず」。
 */
export async function innerCode(client: Client, hash: string, ledgerIndex: number | undefined): Promise<string> {
  if (ledgerIndex === undefined) return INNER_UNVERIFIED;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r: any = await client.request({ command: "tx", transaction: hash, min_ledger: ledgerIndex, max_ledger: ledgerIndex } as never);
    return r.result.validated ? r.result.meta.TransactionResult : INNER_UNVERIFIED;
  } catch (e) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = (e as any)?.data;
    return d?.error === "txnNotFound" && d.searched_all === true ? INNER_NOT_APPLIED : INNER_UNVERIFIED;
  }
}

export interface BatchOutcome extends TxOutcome {
  /** code は結果コード、INNER_NOT_APPLIED（未適用）、INNER_UNVERIFIED（確認できず）のどれか */
  inner: { type: string; account: string; code: string; hash: string }[];
  ok: boolean;
  applied: number;
  /** 結果を確認できなかった内側の件数。0 でなければ、送り直す前に台帳を確かめる（二重送金を防ぐ） */
  unverified: number;
}

/**
 * Batch を送る。outer が外側に署名し、signers が BatchSigners に署名する。
 * 送ったあと、内側1件ずつの結果を外側の台帳番号の範囲で tx で引く（その台帳にない内側は「未適用」、引けなかった内側は「確認できず」）。
 * opts.onSigned には外側のハッシュを、submit の前に渡す。
 */
export async function sendBatch(client: Client, outer: Wallet, inners: Tx[], signers: Wallet[] = [], opts?: SendOptions): Promise<BatchOutcome> {
  assertInnerCount(inners.length);
  const raw = inners.map((t) => ({ RawTransaction: { ...t, Flags: ((t.Flags as number) ?? 0) | tfInnerBatchTxn } }));
  const tx: Tx = { TransactionType: "Batch", Account: outer.address, Flags: tfAllOrNothing, RawTransactions: raw };
  const failed = (code: string, t: Tx): BatchOutcome => ({ code, tx: t, inner: [], ok: false, applied: 0, unverified: 0 });
  let prepared: Tx;
  try {
    // 第2引数（署名者の数）で、BatchSigners 1人ごとに基本手数料を上乗せする
    prepared = await client.autofill(tx as never, signers.length);
  } catch (e) {
    return failed(`autofill失敗：${(e as Error).message}`, tx);
  }
  let blob: string;
  try {
    let unsigned: Tx = prepared;
    if (signers.length > 0) {
      // signMultiBatch は渡した取引に BatchSigners を書き込むので、1人ごとに写しを作る
      const parts = signers.map((w) => {
        const copy = structuredClone(prepared);
        signMultiBatch(w, copy as never);
        return copy;
      });
      unsigned = decode(combineBatchSigners(parts as never));
    }
    blob = outer.sign(unsigned as never).tx_blob;
  } catch (e) {
    return failed(signFailedCode(e), prepared);
  }
  // 内側のハッシュは、送る blob の中の RawTransactions から求める
  const sent = decode(blob) as Tx;
  const txIDs: string[] = sent.RawTransactions.map((r: Tx) => hashes.hashSignedTx(r.RawTransaction));
  const signed = await signedTx(client, blob, prepared, tx.LastLedgerSequence !== undefined);
  opts?.onSigned?.(signed);
  const res = await submitBlob(client, blob, prepared, signed);
  const inner: BatchOutcome["inner"] = [];
  for (let i = 0; i < txIDs.length; i++) {
    const rt = sent.RawTransactions[i].RawTransaction as Tx;
    // 外側が台帳に入らなかった（meta なし）なら内側も適用されていない
    const code = res.meta ? await innerCode(client, txIDs[i], res.ledgerIndex) : INNER_NOT_APPLIED;
    inner.push({ type: rt.TransactionType, account: rt.Account, code, hash: txIDs[i] });
  }
  const { ok, applied } = judgeBatch(inner.map((x) => x.code));
  const unverified = inner.filter((x) => x.code === INNER_UNVERIFIED).length;
  return { ...res, inner, ok, applied, unverified };
}
