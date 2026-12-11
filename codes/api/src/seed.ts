/**
 * デモの前に、在所者を何人か先に受け付けておく（IDブリッジの本人確認と②受付）。
 * デモでは画面から1人を足すだけにする。受付の記録（給付エスクロー）は API のデータベースに入るので、
 * setup ではなく API と同じデータベースに向けて流す。
 *
 * あわせて、給付の期限がとても短い人を1人受け付け、デモの前に給付エスクローを期限切れにしておく。
 * デモでは市町村の「期限切れの給付を戻す」が最初から押せて、キーパーの EscrowCancel を見せられる。
 */
import type { Database } from "./db.ts";
import { withJournal } from "./journal.ts";
import { type Ledger, fromRippleTime } from "./ledger.ts";
import { ApiError, type ReceiveTiming, autoAllocate, receive, verifyIdentity } from "./services.ts";

export interface SeedReception {
  shelterId: string;
  citizenId: string;
  days?: number;
  /** 指定すると、給付エスクローの1日の長さと猶予をこの値にする（期限切れを作る人） */
  timing?: ReceiveTiming;
}

/** 先に受け付ける市民。C01 はデモで画面から受け付けるので外す */
export const SEED_RECEPTIONS: SeedReception[] = [
  { shelterId: "S01", citizenId: "C02" },
  { shelterId: "S01", citizenId: "C03" },
  // 割り振りのシナリオ（spec 11）は3つの避難所に発注がある前提なので、S02・S03 にも1人ずつ
  { shelterId: "S02", citizenId: "C05" },
  { shelterId: "S03", citizenId: "C06" },
  // 期限切れを作る人：1日 15秒・猶予 5秒 × 2日。受付から1分ほどで、所在も給付エスクロー2本も期限が切れる
  { shelterId: "S01", citizenId: "C04", days: 2, timing: { daySeconds: 15, graceSeconds: 5 } },
];

export interface SeedOptions {
  list?: SeedReception[];
  log?: (s: string) => void;
  /** 期限切れを作る人の給付エスクローが、台帳の時刻で期限を過ぎるまで待つ（Testnet 用） */
  waitExpiry?: boolean;
}

export async function seed(db: Database, ledger: Ledger, { list = SEED_RECEPTIONS, log = console.log, waitExpiry = false }: SeedOptions = {}): Promise<void> {
  const d = { db, ledger: withJournal(db, ledger) };
  let expireAt = 0;
  for (const { shelterId, citizenId, days, timing } of list) {
    await verifyIdentity(d, { ppid: `P-${citizenId}`, citizenId });
    try {
      const r = await receive(d, shelterId, { citizenId, ...(days ? { days } : {}) }, timing);
      log(`${shelterId} で ${citizenId} を受け付けました（${r.days}日、所在の期限 ${r.locationExpiresAt}）`);
      if (timing) expireAt = Math.max(expireAt, ...r.escrows.map((e) => Date.parse(e.cancelAfter)));
    } catch (e) {
      // すでに有効な所在があれば飛ばす（流し直したとき）
      if (e instanceof ApiError && e.status === 409) log(`${citizenId} はすでに受け付けています`);
      else throw e;
    }
  }
  if (waitExpiry && expireAt) {
    log(`給付エスクローの期限（${new Date(expireAt).toISOString()}）が過ぎるのを待ちます`);
    // EscrowCancel は台帳の閉じた時刻が CancelAfter を過ぎてから通るので、台帳の時刻で待つ
    while (fromRippleTime(await ledger.now()).getTime() <= expireAt) await new Promise((r) => setTimeout(r, 3000));
    log("期限切れの給付エスクローができました（市町村の「期限切れの給付を戻す」で戻せます）");
  }
  // 受付の後の基金分の配分（画面からの受付では app.ts が流す。seed は services を直接呼ぶのでここで流す）。
  // 期限切れを待った後に流すので、所在の切れた C04 は在所者に数えない
  await autoAllocate(d);
}
