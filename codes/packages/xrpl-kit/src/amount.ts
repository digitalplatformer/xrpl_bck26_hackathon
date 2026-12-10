/**
 * 金額の変換。MPT は AssetScale 2（1 USD = 100）で扱う。
 */

/** Testnet RLUSD */
export const RLUSD_ISSUER = "rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG";
export const RLUSD_CURRENCY = "524C555344000000000000000000000000000000";

/**
 * USD の額を AssetScale の MPT の値（整数の文字列）にする。
 * 浮動小数点の掛け算をせず、10進数の文字列を整数部と小数部に分けて計算する。
 * 負の値、数でない値、scale 桁より細かい値は例外。
 */
export function toMptValue(usd: number | string, scale = 2): string {
  const s = String(usd).trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`MPT の値にできない額です：${s}`);
  const frac = (m[2] ?? "").replace(/0+$/, "");
  if (frac.length > scale) throw new Error(`小数${scale}桁より細かい額は表せません：${s}`);
  const v = BigInt(m[1]) * 10n ** BigInt(scale) + BigInt(frac.padEnd(scale, "0") || "0");
  return v.toString();
}

/**
 * 額を 0.01 単位に四捨五入する。足し算・掛け算でできた浮動小数の端数（0.1 + 0.2 など）を消すためのもの。
 * 発行上限の判定には使わない（limits.ts が上限を超えない側に切り上げ・切り捨てする）
 */
export function roundCents(v: number): number {
  return Math.round(v * 100) / 100;
}

/** 額が 0.01 単位で表せるか。浮動小数の誤差（1e-6 セントまで）は許す */
export function isWholeCents(v: number): boolean {
  const cents = v * 100;
  return Math.abs(cents - Math.round(cents)) <= 1e-6;
}

/** AssetScale の MPT の値を USD の額にする */
export function fromMptValue(value: string | number, scale = 2): number {
  const s = String(value).trim();
  if (!/^\d+$/.test(s)) throw new Error(`MPT の値ではありません：${s}`);
  return Number(s) / 10 ** scale;
}

/** RLUSD の Amount */
export function rlusd(value: string | number) {
  return { currency: RLUSD_CURRENCY, issuer: RLUSD_ISSUER, value: String(value) };
}

/** MPT の Amount。usd は USD の額で、値は toMptValue で変換する */
export function mpt(issuanceId: string, usd: number) {
  return { mpt_issuance_id: issuanceId, value: toMptValue(usd) };
}
