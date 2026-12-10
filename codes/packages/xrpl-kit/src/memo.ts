/**
 * 取引に付ける Memo。MemoType と MemoData は hex で入れる決まりなので、JSON を UTF-8 の hex にして入れる。
 */
import { convertHexToString, convertStringToHex } from "xrpl";

export interface MemoEntry {
  Memo: { MemoType?: string; MemoData?: string; MemoFormat?: string };
}

/** data を JSON にして Memo を作る。MemoType は既定で bck2026/json */
export function memo(data: object, type = "bck2026/json"): MemoEntry {
  return { Memo: { MemoType: convertStringToHex(type), MemoData: convertStringToHex(JSON.stringify(data)) } };
}

/** memo で作った Memo（台帳から読んだものも同じ形）の MemoData を JSON として読む */
export function decodeMemo(m: MemoEntry): object {
  const d = m.Memo.MemoData;
  if (!d) throw new Error("Memo に MemoData がありません");
  return JSON.parse(convertHexToString(d)) as object;
}
