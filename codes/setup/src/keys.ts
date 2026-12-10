/**
 * setup の記録（Progress、setup-state.json）の鍵の名前。
 * 手順は前の手順が作った値を `ctx.progress.value(KEY)` で読む。
 * 鍵の文字列は codes/.state/setup-state.json の記録と同じでなければならない（変えると流し直しで同じ取引を送り直す）。
 */
export const KEY = {
  /** 手順1：鍵の名前（World.accounts のパス）ごとの seed */
  wallet: (account: string) => `wallet:${account}`,
  /** 手順1：鍵の名前ごとの XRP の送金 */
  fund: (account: string) => `fund:${account}`,
  /** 手順2：鍵の名前ごとの RLUSD のトラストライン */
  trust: (account: string) => `trust:${account}`,
  /** 手順2：ローカルフォーセットから鍵の名前（ownFunds・donor）への RLUSD の送金（value は送った額） */
  rlusd: (account: string) => `rlusd:${account}`,
  /** 手順3：市分MPT・基金分MPT の mpt_issuance_id（value は string） */
  mptCity: "mpt:city",
  mptFund: "mpt:fund",
  /** 手順4：保有者の MPTokenAuthorize（保有の申し込み） */
  authHold: (mpt: "city" | "fund", holder: string) => `authHold:${mpt}:${holder}`,
  /** 手順4：発行用の MPTokenAuthorize（保有の許可） */
  auth: (mpt: "city" | "fund", holder: string) => `auth:${mpt}:${holder}`,
  /** 手順5：発行用の CredentialCreate（役割の証明） */
  role: (target: string) => `role:${target}`,
  /** 手順5：受け手の CredentialAccept */
  roleAccept: (target: string) => `roleAccept:${target}`,
  /** 手順6：委任（DelegateSet） */
  delegate: (from: string, to: string) => `delegate:${from}->${to}`,
  /** 手順7：給付用への市分MPTの補充 */
  refill: (account: string) => `refill:${account}`,
  /** 手順8：寄付の Batch を送った記録（value は BatchRecord） */
  donationBatch: (id: string) => `donation-batch:${id}`,
  /** 手順8：寄付ごとの記録（value は config の Donation） */
  donation: (id: string) => `donation:${id}`,
} as const;

/** 鍵 key が、引数1つの鍵の関数 make（KEY.fund など）で作られた種類か */
export function isKeyOf(make: (arg: string) => string, key: string): boolean {
  return key.startsWith(make(""));
}
