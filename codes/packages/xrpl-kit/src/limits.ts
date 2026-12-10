/**
 * 発行上限の計算（spec/layers/03「発行上限」）。
 *
 * 市分：  (未換金の市分 + 今回の額) × 最大の倍率 ≤ 自主財源用の RLUSD 残高
 * 基金分：(未換金の基金分 + 今回の額) × 最大の倍率 ≤ 基金の受け取り用の RLUSD 残高 + 今回の寄付の額
 *
 * 額はすべて USD 建て（MPT は AssetScale 2）。浮動小数の誤差で判定を誤らないよう、
 * セント単位の整数にしてから計算する。セント未満の端数は上限を超えない側に丸める：
 * 裏付け（backing・incomingBacking）は切り捨て、未換金（outstanding）と今回の額（amount）は切り上げ。
 */

export interface IssuanceLimitInput {
  /** 未換金の額（MPTokenIssuance の OutstandingAmount を USD にしたもの） */
  outstanding: number;
  /** 今回出す額 */
  amount: number;
  /** 裏付けの RLUSD 残高 */
  backing: number;
  /** 同じ取引の中で先に入る裏付け（寄付の Batch での今回の寄付の額）。既定 0 */
  incomingBacking?: number;
  /** 倍率の最大値（config の multipliers の最大値） */
  maxMultiplier: number;
}

export interface IssuanceLimitResult {
  ok: boolean;
  /** 今回出せる最大の額（0未満は0、セント未満は切り捨て） */
  maxAmount: number;
}

export class IssuanceLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IssuanceLimitError";
  }
}

/** 浮動小数の誤差（0.29 * 100 = 28.999999999999996 など）として無視する幅（セント） */
const EPSILON_CENTS = 1e-6;
/** 裏付けをセントにする（切り捨て） */
const floorCents = (usd: number): number => Math.floor(usd * 100 + EPSILON_CENTS);
/** 未換金・今回の額をセントにする（切り上げ） */
const ceilCents = (usd: number): number => Math.ceil(usd * 100 - EPSILON_CENTS);
const fromCents = (cents: number): number => cents / 100;

export function checkIssuanceLimit(i: IssuanceLimitInput): IssuanceLimitResult {
  if (!(i.maxMultiplier > 0)) throw new Error(`倍率の最大値が正の数ではありません：${i.maxMultiplier}`);
  const outstanding = ceilCents(i.outstanding);
  const amount = ceilCents(i.amount);
  const totalBacking = floorCents(i.backing) + floorCents(i.incomingBacking ?? 0);
  const ok = (outstanding + amount) * i.maxMultiplier <= totalBacking;
  const maxCents = Math.max(0, Math.floor(totalBacking / i.maxMultiplier) - outstanding);
  return { ok, maxAmount: fromCents(maxCents) };
}

/** 上限を超えるなら IssuanceLimitError を投げる。送る前に呼ぶ */
export function assertIssuanceLimit(i: IssuanceLimitInput, label: string): void {
  const r = checkIssuanceLimit(i);
  if (!r.ok) {
    throw new IssuanceLimitError(`発行上限を超えます（${label}：今回 ${fromCents(ceilCents(i.amount))}、上限 ${r.maxAmount}）`);
  }
}
