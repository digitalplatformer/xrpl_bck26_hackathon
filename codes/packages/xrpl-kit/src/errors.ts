/**
 * 結果コードと画面のエラー表示の対応表。
 */

export const ERROR_MESSAGES: Record<string, string> = {
  tecNO_PERMISSION: "この操作をする権限がありません",
  tecNO_AUTH: "このトークンを持つ許可がまだ出ていません",
  tecINSUFFICIENT_FUNDS: "残高が足りません",
  tecUNFUNDED_PAYMENT: "送るための残高が足りません",
  tecPATH_PARTIAL: "指定した額の全額を送れませんでした",
  tecNO_DST: "送り先のアカウントがありません",
  tecNO_LINE: "トラストラインがありません",
  tecDUPLICATE: "同じものがすでにあります",
  tecEXPIRED: "期限が過ぎています",
  tecNO_TARGET: "対象が見つかりません",
  tecINSUFFICIENT_RESERVE: "準備金（リザーブ）の XRP が足りません",
  tefPAST_SEQ: "この取引はすでに処理されたか、順番が古くなっています",
  temDISABLED: "この機能は台帳で有効になっていません",
  temBAD_AMOUNT: "額が正しくありません",
};

/** 結果コードを画面に出す日本語の文言にする。表にないコードは汎用の文言 */
export function errorMessage(code: string): string {
  return ERROR_MESSAGES[code] ?? `取引が失敗しました（${code}）`;
}

/** sendOrThrow が投げる例外。結果コード・ハッシュ・どの手順か（label）を持つ */
export class XrplTxError extends Error {
  readonly code: string;
  readonly hash?: string;
  readonly label: string;

  constructor(label: string, code: string, hash?: string) {
    super(`${label}に失敗しました：${code}（${errorMessage(code)}）${hash ? ` ${hash}` : ""}`);
    this.name = "XrplTxError";
    this.label = label;
    this.code = code;
    this.hash = hash;
  }
}
