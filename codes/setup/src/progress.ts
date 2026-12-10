import { chmodSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseJsonFile } from "@bck2026/config";
import { type SignedTx, type TxOutcome, lookupTx } from "@bck2026/xrpl-kit";
import type { Client } from "xrpl";

/** setup-state.json の中身 */
interface ProgressState {
  receptionAt?: string;
  amountScale?: number;
  /** 済んだ手順。キーは手順の名前、value は fn の戻り値、hash は取引のハッシュ */
  done: Record<string, { value: unknown; hash?: string }>;
  /** 署名して送ったが、結果をまだ記録していない取引。流し直しのときに台帳で引く */
  pending?: Record<string, SignedTx>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const FILE = "setup-state.json";

/**
 * 済んだ手順を `<dir>/setup-state.json` に記録し、流し直したときは飛ばす。
 * 取引1件ごとに onceTx で包む（取引でない記録は once）。成功したらすぐファイルに書く。
 * ファイルには seed も入るので 0600 で書く。
 */
export class Progress {
  /** pending を台帳で引き直すまでの間隔（ミリ秒）。テストで変える */
  static pollMs = 1000;
  /** 期限を過ぎても「分からない」が続いたときに諦める回数 */
  static maxUnknown = 10;

  private constructor(
    private readonly dir: string,
    private readonly state: ProgressState,
  ) {}

  /** setup-state.json を読む。なければ空。JSON として読めなければ、パスと「壊れています」を含む例外 */
  static load(dir: string): Progress {
    const path = join(dir, FILE);
    if (!existsSync(path)) return new Progress(dir, { done: {} });
    const state = parseJsonFile<ProgressState>(path);
    return new Progress(dir, { ...state, done: state.done ?? {} });
  }

  /** 初回に保存した受付の予定時刻（ISO 8601） */
  get receptionAt(): string | undefined {
    return this.state.receptionAt;
  }

  /** 初回に保存した額の倍率 */
  get amountScale(): number | undefined {
    return this.state.amountScale;
  }

  /**
   * 受付の予定時刻と額の倍率を決める。
   * - 記録（done・pending）が1件もないうち（手順0で止まった、初回）は、渡した値を保存して返す
   * - 1件でもあれば保存した値を返す（引数の値は使わない）。引数と違えば ignored が true
   */
  init(initial: { receptionAt: string; amountScale: number }): { receptionAt: string; amountScale: number; ignored: boolean } {
    const recorded = Object.keys(this.state.done).length > 0 || this.pendingKeys().length > 0;
    if (!recorded || this.state.receptionAt === undefined || this.state.amountScale === undefined) {
      this.state.receptionAt = initial.receptionAt;
      this.state.amountScale = initial.amountScale;
      this.save();
      return { ...initial, ignored: false };
    }
    const ignored = this.state.receptionAt !== initial.receptionAt || this.state.amountScale !== initial.amountScale;
    return { receptionAt: this.state.receptionAt, amountScale: this.state.amountScale, ignored };
  }

  /** 済んでいれば保存した value を返し、fn を呼ばない。fn が例外なら記録しない */
  async once<T>(key: string, fn: () => Promise<{ value: T; hash?: string }>): Promise<T> {
    const done = this.state.done[key];
    if (done) return done.value as T;
    const result = await fn();
    this.state.done[key] = result.hash === undefined ? { value: result.value } : { value: result.value, hash: result.hash };
    this.save();
    return result.value;
  }

  /**
   * 取引1件を送り、結果を記録する。送る前（署名の後、submit の前）に onSigned でハッシュと範囲を pending に書くので、
   * 検証を待つ間に止まっても、流し直しのときに台帳を引いて二重に送らない。
   * - 済んでいれば value を返し、fn を呼ばない
   * - pending があれば settlePending で台帳を引く。台帳に入っていれば recover(outcome) で value を作って済みにする。
   *   入っていなければ pending を消して送り直す。分からなければ例外（pending は残る）
   * - fn は受け取った onSigned を xrpl-kit の送信の opts に渡す。fn が例外なら done に記録しない（pending は残す）
   */
  async onceTx<T>(
    key: string,
    client: Client,
    fn: (onSigned: (s: SignedTx) => void) => Promise<{ value: T; hash: string }>,
    recover: (outcome: TxOutcome) => T,
  ): Promise<T> {
    const done = this.state.done[key];
    if (done) return done.value as T;
    const p = this.state.pending?.[key];
    if (p) {
      const r = await this.settlePending(key, client);
      if (r.applied) {
        const value = recover(r.outcome);
        this.finish(key, value, p.hash);
        return value;
      }
      delete this.state.pending![key];
      this.save();
    }
    const result = await fn((s) => {
      (this.state.pending ??= {})[key] = s;
      this.save();
    });
    this.finish(key, result.value, result.hash);
    return result.value;
  }

  /** 送ったが結果を記録していない（pending の）鍵 */
  pendingKeys(): string[] {
    return Object.keys(this.state.pending ?? {});
  }

  /**
   * pending の取引が台帳に入ったかを確かめる（記録は変えない）。
   * - lookupTx が success：applied true と結果
   * - failed（tec などで台帳に入ったが失敗）、または missing（期限を過ぎ、範囲をすべて探して見つからない）：applied false
   * - 検証済みの台帳番号が lastLedgerSequence 以下のうちは、まだ入りうるので待って引き直す
   * - 期限を過ぎても unknown（ノードの履歴の欠け）が Progress.maxUnknown 回続いたら例外
   */
  async settlePending(key: string, client: Client): Promise<{ applied: true; outcome: TxOutcome } | { applied: false }> {
    const p = this.state.pending?.[key];
    if (!p) throw new Error(`setup の記録に ${key} の送信中の取引がありません`);
    let unknown = 0;
    for (;;) {
      // 台帳番号を先に取る。引いた後に取ると、その間に検証された取引を「期限切れ」と取り違える
      const cur = await client.getLedgerIndex();
      const r = await lookupTx(client, p);
      if (r.state === "success") return { applied: true, outcome: r.outcome };
      if (r.state === "failed") return { applied: false };
      if (cur > p.lastLedgerSequence) {
        if (r.state === "missing") return { applied: false };
        if (++unknown >= Progress.maxUnknown) {
          throw new Error(
            `${key} の取引 ${p.hash} が台帳にあるか確かめられません（ノードが台帳 ${p.minLedger}〜${p.lastLedgerSequence} をすべて持っていない）。` +
              "履歴を持つノード（XRPL_WSS）で流し直してください",
          );
        }
      }
      await sleep(Progress.pollMs);
    }
  }

  private finish(key: string, value: unknown, hash: string): void {
    this.state.done[key] = { value, hash };
    if (this.state.pending) delete this.state.pending[key];
    this.save();
  }

  /** 済んだ取引の value を返す。まだ済んでいなければ例外（前の手順が終わっていない） */
  value<T>(key: string): T {
    const done = this.state.done[key];
    if (!done) throw new Error(`setup の記録に ${key} がありません。前の手順が終わっていません`);
    return done.value as T;
  }

  /** ハッシュのある手順を記録した順に返す */
  hashes(): { key: string; hash: string }[] {
    return Object.entries(this.state.done).flatMap(([key, d]) => (d.hash === undefined ? [] : [{ key, hash: d.hash }]));
  }

  private save(): void {
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, FILE);
    const tmp = `${path}.tmp`;
    // seed が入るので所有者だけが読み書きできる（0600）。既にある tmp には mode が効かないので chmod もする
    writeFileSync(tmp, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  }
}
