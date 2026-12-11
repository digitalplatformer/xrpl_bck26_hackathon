import { DEMO, type ShelterId } from "@bck2026/config";
import { isWholeCents, roundCents } from "@bck2026/xrpl-kit";

/** 受付の予定時刻の余裕の既定（分） */
export const DEFAULT_LEAD_MINUTES = 30;

/**
 * setup の引数を読む。
 * - `--reception-at <ISO>`：受付の予定時刻（タイムゾーンつき）。`--lead-minutes` とは同時に使えない
 * - `--lead-minutes <正の整数>`：今から受付の予定時刻までの余裕（既定 30）
 * - `--amount-scale <正の数>`：デモの額に掛ける倍率（既定 1）
 * 先頭の `--` は読み飛ばす（`pnpm --filter @bck2026/setup start -- <引数>` では `--` もそのまま渡る）
 */
export function parseArgs(argv: string[], now: Date): { receptionAt: Date; amountScale: number } {
  let receptionAtArg: string | undefined;
  let leadMinutesArg: string | undefined;
  let amountScaleArg: string | undefined;

  if (argv[0] === "--") argv = argv.slice(1);
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    if (name !== "--reception-at" && name !== "--lead-minutes" && name !== "--amount-scale") {
      throw new Error(`知らない引数です：${name}`);
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${name} の値がありません`);
    i++;
    if (name === "--reception-at") receptionAtArg = value;
    else if (name === "--lead-minutes") leadMinutesArg = value;
    else amountScaleArg = value;
  }

  if (receptionAtArg !== undefined && leadMinutesArg !== undefined) {
    throw new Error("--reception-at と --lead-minutes は同時に指定できません");
  }

  let receptionAt: Date;
  if (receptionAtArg !== undefined) {
    receptionAt = new Date(receptionAtArg);
    if (Number.isNaN(receptionAt.getTime())) {
      throw new Error(`--reception-at の日時が読めません：${receptionAtArg}（例：2026-12-10T15:00+09:00）`);
    }
  } else {
    let lead = DEFAULT_LEAD_MINUTES;
    if (leadMinutesArg !== undefined) {
      if (!/^\d+$/.test(leadMinutesArg) || Number(leadMinutesArg) <= 0) {
        throw new Error(`--lead-minutes は正の整数で指定してください：${leadMinutesArg}`);
      }
      lead = Number(leadMinutesArg);
    }
    receptionAt = new Date(now.getTime() + lead * 60_000);
  }

  let amountScale = 1;
  if (amountScaleArg !== undefined) {
    amountScale = Number(amountScaleArg);
    if (amountScaleArg.trim() === "" || !Number.isFinite(amountScale) || amountScale <= 0) {
      throw new Error(`--amount-scale は正の数で指定してください：${amountScaleArg}`);
    }
  }

  return { receptionAt, amountScale };
}

/** 0.01 単位（AssetScale 2）に丸める。0.01 単位で表せない値や 0 以下なら例外 */
function toCents(name: string, value: number): number {
  const rounded = roundCents(value);
  if (rounded <= 0 || !isWholeCents(value)) {
    throw new Error(`${name} が 0.01 単位で表せません：${value}（--amount-scale を見直してください）`);
  }
  return rounded;
}

/** デモの額に倍率を掛ける。結果はすべて 0.01 単位で表せる正の値でなければ例外 */
export function demoAmounts(scale: number): {
  ownFundsRlusd: number;
  refillUsd: Record<ShelterId, number>;
  donationRlusd: number;
  donationFundMpt: number;
  dailyBenefitUsd: number;
} {
  return {
    ownFundsRlusd: toCents("自主財源の RLUSD", DEMO.ownFundsRlusd * scale),
    refillUsd: Object.fromEntries(Object.entries(DEMO.refillUsd).map(([id, v]) => [id, toCents(`給付用 ${id} の補充`, v * scale)])) as Record<ShelterId, number>,
    donationRlusd: toCents("寄付1件の RLUSD", DEMO.donationRlusd * scale),
    donationFundMpt: toCents("寄付1件の基金分MPT", DEMO.donationFundMpt * scale),
    dailyBenefitUsd: toCents("給付の基本量", DEMO.dailyBenefitUsd * scale),
  };
}
