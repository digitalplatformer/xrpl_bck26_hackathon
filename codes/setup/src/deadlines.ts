import { DEADLINE_OFFSETS_MIN, type World } from "@bck2026/config";

/** 受付の予定時刻に DEADLINE_OFFSETS_MIN を足した期限（ISO 8601、UTC） */
export function computeDeadlines(receptionAt: Date): World["deadlines"] {
  const at = (min: number) => new Date(receptionAt.getTime() + min * 60_000).toISOString();
  return {
    discountEnd: at(DEADLINE_OFFSETS_MIN.discountEnd),
    fundRedeemDeadline: at(DEADLINE_OFFSETS_MIN.fundRedeemDeadline),
    t2City: at(DEADLINE_OFFSETS_MIN.t2City),
    cityRedeemDeadline: at(DEADLINE_OFFSETS_MIN.cityRedeemDeadline),
  };
}
