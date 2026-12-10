/**
 * 取引の署名と送信。
 *
 * 署名は xrpl.js の Wallet.sign で行う。Wallet.sign は署名する前に xrpl.js の検査（validate）を通すので、
 * 形の誤った取引は送らずに「署名失敗」として返す。送った取引は、台帳の返す結果コードをそのまま返す。
 */
import { type Client, RippledError, type Wallet, hashes } from "xrpl";
import { XrplTxError } from "./errors.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Tx = Record<string, any>;

export interface TxOutcome {
  code: string;
  hash?: string;
  /** 送った取引（autofill 後） */
  tx?: Tx;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  meta?: any;
  /** 取引が入った検証済みの台帳の番号（台帳から引いたときだけ） */
  ledgerIndex?: number;
}

/** xrpl.js の検査や署名で弾かれたときの結果コードの頭 */
export const SIGN_FAILED = "署名失敗";

/** 署名で例外になったときの結果コード */
export function signFailedCode(e: unknown): string {
  return `${SIGN_FAILED}：${(e as Error).message}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 検証を待つ間の間隔（ミリ秒）と、続けて起きてよい通信エラー・「分からない」の回数。テストで変える */
export const WAIT = { pollMs: 1000, maxErrors: 30 };

/** xrpl.js の autofill が LastLedgerSequence に足す数（検証済みの台帳番号 ＋ 20） */
export const LEDGER_OFFSET = 20;

/**
 * 署名した取引のハッシュと、台帳に入りうる台帳番号の範囲。
 * - minLedger：署名した時点の検証済みの台帳番号（これより前の台帳には入らない）
 * - lastLedgerSequence：LastLedgerSequence（これを過ぎたら、もう台帳に入らない）
 */
export interface SignedTx {
  hash: string;
  minLedger: number;
  lastLedgerSequence: number;
}

/** send・sendOrThrow・sendBatch の省略できる引数 */
export interface SendOptions {
  /**
   * 署名した後、submit の前に呼ぶ。ここでハッシュと範囲を記録しておけば、検証を待つ間に止まっても
   * 流し直しのときに lookupTx で台帳を引ける。例外を投げたら送らない。
   */
  onSigned?: (s: SignedTx) => void;
}

/**
 * 署名済みの blob の SignedTx を作る。LastLedgerSequence を autofill に任せた取引は、その値から
 * 署名した時点の検証済みの台帳番号を逆算する。呼び出し側が LastLedgerSequence を入れていたときは台帳番号を問い合わせる。
 */
export async function signedTx(client: Client, blob: string, prepared: Tx, givenLastLedger: boolean): Promise<SignedTx> {
  const lastLedgerSequence = Number(prepared.LastLedgerSequence);
  if (!Number.isInteger(lastLedgerSequence)) throw new Error("署名した取引に LastLedgerSequence がありません");
  const minLedger = givenLastLedger ? await client.getLedgerIndex() : lastLedgerSequence - LEDGER_OFFSET;
  return { hash: hashes.hashSignedTx(blob), minLedger, lastLedgerSequence };
}

/** サーバーが応答して要求を拒否した例外か（RippledError、または data.error に rippled のエラー名がある） */
export function isServerRejection(e: unknown): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return e instanceof RippledError || typeof (e as any)?.data?.error === "string";
}

/**
 * 署名済みの blob を送り、検証済みになるまで待つ。
 * submit の仮の結果が tem（取引の形が誤り）なら、どのサーバーでも台帳に入らないのでそのまま返す。
 * tel（このサーバーだけの事情）・tef（今の台帳の状態では通らない）は暫定の結果で、取引は他のサーバーへ中継され、
 * 後から台帳に入りうる（tefPAST_SEQ も、同じ取引が先に入って Sequence が進んだだけのことがある）。
 * そのため ter と同じく LastLedgerSequence を過ぎるまで台帳を引き、範囲をすべて探して見つからないと確かめてから、
 * 仮の結果コードを返す（meta なし）。台帳にあればその結果を返す。確かめられなければ例外。
 * submit の要求が例外になったとき：
 * - サーバーが応答して拒否した（isServerRejection）なら、その内容を code にして返す
 * - それ以外（TimeoutError・DisconnectedError など、応答が届かなかった）は、届いた可能性があるので台帳を引く待ちに入る
 * signed を省くと、LastLedgerSequence を autofill に任せた取引とみなして範囲を逆算する。
 */
export async function submitBlob(client: Client, blob: string, tx: Tx, signed?: SignedTx): Promise<TxOutcome> {
  const s = signed ?? (await signedTx(client, blob, tx, false));
  const hash = s.hash;
  /** submit の仮の結果。応答が届かなかったときは undefined */
  let prelim: string | undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sub: any = await client.request({ command: "submit", tx_blob: blob });
    prelim = sub.result.engine_result;
  } catch (e) {
    if (isServerRejection(e)) {
      // invalidTransaction など、サーバーが受け付けなかった場合も結果として返す
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = (e as any).data;
      return { code: `${d.error}：${d.error_exception ?? d.error_message ?? ""}`, hash, tx };
    }
  }
  if (prelim !== undefined && prelim.startsWith("tem")) return { code: prelim, hash, tx };
  return waitValidated(client, s, tx, prelim);
}

/**
 * ハッシュで台帳を引き、検証済みになるまで待つ。LastLedgerSequence を過ぎ、範囲をすべて探して見つからなければ「未取り込み」と確定する。
 * 待ちの間の通信エラー（切断なら再接続を試みる）と、期限の後の「分からない」（ノードの履歴の欠け）は
 * WAIT.maxErrors 回まで続けて再試行し、超えたら例外を投げる。
 */
async function waitValidated(client: Client, s: SignedTx, tx: Tx, prelim: string | undefined): Promise<TxOutcome> {
  let errors = 0;
  let unknown = 0;
  for (;;) {
    await sleep(WAIT.pollMs);
    let cur: number;
    let r: LookupResult;
    try {
      if (!client.isConnected()) await client.connect();
      // 台帳番号を先に取る。引いた後に取ると、その間に検証された取引を「期限切れで未取り込み」と取り違える
      cur = await client.getLedgerIndex();
      r = await lookupTx(client, s);
      errors = 0;
    } catch (e) {
      if (++errors > WAIT.maxErrors) {
        throw new Error(`取引 ${s.hash} の結果を確かめられません（通信エラーが ${WAIT.maxErrors} 回を超えた）：${(e as Error).message}`);
      }
      continue;
    }
    if (r.state === "success" || r.state === "failed") return { ...r.outcome, tx };
    if (cur <= s.lastLedgerSequence) continue;
    if (r.state === "missing") {
      // 仮の結果が ter・tel・tef のまま期限が来たものは、送信時のコードを結果とする（台帳には入っていない）
      return { code: prelim !== undefined && /^(ter|tel|tef)/.test(prelim) ? prelim : `未取り込み（送信時 ${prelim ?? "応答なし"}）`, hash: s.hash, tx };
    }
    if (++unknown > WAIT.maxErrors) {
      throw new Error(`取引 ${s.hash} が台帳にあるか確かめられません（ノードが台帳 ${s.minLedger}〜${s.lastLedgerSequence} をすべて持っていない）`);
    }
  }
}

/** 1件送り、検証済みになるまで待つ。signer が署名する（委任なら tx.Account＝委任した人、tx.Delegate＝signer） */
export async function send(client: Client, signer: Wallet, tx: Tx, opts?: SendOptions): Promise<TxOutcome> {
  let prepared: Tx;
  try {
    prepared = await client.autofill(structuredClone(tx) as never);
  } catch (e) {
    return { code: `autofill失敗：${(e as Error).message}`, tx };
  }
  let blob: string;
  try {
    blob = signer.sign(prepared as never).tx_blob;
  } catch (e) {
    return { code: signFailedCode(e), tx: prepared };
  }
  const signed = await signedTx(client, blob, prepared, tx.LastLedgerSequence !== undefined);
  opts?.onSigned?.(signed);
  return submitBlob(client, blob, prepared, signed);
}

/** send と同じ。結果が tesSUCCESS 以外なら XrplTxError を投げる */
export async function sendOrThrow(client: Client, signer: Wallet, tx: Tx, label: string, opts?: SendOptions): Promise<TxOutcome> {
  const r = await send(client, signer, tx, opts);
  if (r.code !== "tesSUCCESS") throw new XrplTxError(label, r.code, r.hash);
  return r;
}

/**
 * lookupTx の結果。
 * - success：検証済みで tesSUCCESS。failed：検証済みでそれ以外（outcome に meta）
 * - missing：範囲（minLedger〜lastLedgerSequence）をすべて探して見つからない（searched_all: true）
 * - unknown：見つからないが、ノードが範囲の台帳をすべて持っていない（まだ検証されていない台帳を含む）か、見つかったが未検証
 */
export type LookupResult =
  | { state: "success"; outcome: TxOutcome }
  | { state: "failed"; code: string; outcome: TxOutcome }
  | { state: "missing" }
  | { state: "unknown" };

/** 署名した取引を、入りうる台帳の範囲に限って台帳から引く。通信エラーなどは例外のまま投げる */
export async function lookupTx(client: Client, s: SignedTx): Promise<LookupResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let r: any;
  try {
    r = await client.request({ command: "tx", transaction: s.hash, min_ledger: s.minLedger, max_ledger: s.lastLedgerSequence } as never);
  } catch (e) {
    if (isServerRejection(e)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = (e as any).data;
      if (d.error === "txnNotFound") return d.searched_all === true ? { state: "missing" } : { state: "unknown" };
    }
    throw e;
  }
  if (!r.result.validated) return { state: "unknown" };
  const code: string = r.result.meta.TransactionResult;
  const outcome: TxOutcome = { code, hash: s.hash, tx: r.result.tx_json ?? r.result.tx, meta: r.result.meta };
  if (Number.isInteger(r.result.ledger_index)) outcome.ledgerIndex = r.result.ledger_index;
  return code === "tesSUCCESS" ? { state: "success", outcome } : { state: "failed", code, outcome };
}
