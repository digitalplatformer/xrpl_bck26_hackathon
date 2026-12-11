import type { DamageClass, ItemCode, ShelterId, SupplierId } from "./world.ts";

export const SHELTERS: Record<ShelterId, { name: string; district: string; damageClass: DamageClass }> = {
  // 区分はデザイン（design/dashboard/shelter-demo-data.js）に合わせる：S01（A市立第一小学校）が被害大
  S01: { name: "避難所A", district: "Z01", damageClass: "large" },
  S02: { name: "避難所B", district: "Z02", damageClass: "medium" },
  S03: { name: "避難所C", district: "Z03", damageClass: "small" },
};

export const SUPPLIERS: Record<SupplierId, { name: string }> = {
  W01: { name: "W01" },
  W02: { name: "W02" },
};

export const ITEMS: ItemCode[] = ["water", "food", "diaper"];

/** 被害区分ごとの倍率。発行上限はこの最大値（2）で見積もる */
export const MULTIPLIERS: Record<DamageClass, number> = { small: 1, medium: 1.5, large: 2 };

/** 受付の予定時刻からの期限のオフセット（分） */
export const DEADLINE_OFFSETS_MIN = { discountEnd: 6, fundRedeemDeadline: 8, t2City: 10, cityRedeemDeadline: 12 } as const;

/** デモの値（--amount-scale を掛ける前、倍率1のとき） */
export const DEMO = {
  /** 自主財源用に入れる RLUSD */
  ownFundsRlusd: 60,
  /**
   * 給付用ごとに補充する市分MPT（USD）。デザインの在所者（S01 4人・S02 1人・S03 1人）× 5日。
   * 合計30は自主財源の RLUSD 60 ÷ 最大の倍率2 の発行上限ちょうど
   */
  refillUsd: { S01: 20, S02: 5, S03: 5 } as Record<ShelterId, number>,
  /** 給付の基本量（1人1日、USD） */
  dailyBenefitUsd: 1,
  /** 寄付1件の RLUSD */
  donationRlusd: 20,
  /** 寄付1件で発行する基金分MPT（USD） */
  donationFundMpt: 10,
  /** 寄付の件数 */
  donationCount: 2,
} as const;

export const CITIZEN_IDS = ["C01", "C02", "C03", "C04", "C05", "C06"] as const;

/** Testnet の RLUSD */
export const RLUSD = {
  issuer: "rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG",
  currency: "524C555344000000000000000000000000000000",
} as const;

/**
 * 役割の証明（Credential）の CredentialType と URI の作り方。setup が作り、API が同じ形で読む。
 * - 避難所 Sn：CredentialType `ROLE:SHELTER:<id>`、URI `district:<地区>`
 * - 事業者 Wn：CredentialType `ROLE:SUPPLIER:<id>`（URI なし）
 */
export const ROLE_CREDENTIAL = {
  shelterType: (id: ShelterId) => `ROLE:SHELTER:${id}`,
  supplierType: (id: SupplierId) => `ROLE:SUPPLIER:${id}`,
  districtUri: (district: string) => `district:${district}`,
} as const;

/** 寄付の使途と割引率。寄付の Memo と基金分MPTのメタデータに入れる */
export const DONATION_MEMO = {
  purpose: "diaper",
  discountRate: 50,
} as const satisfies { purpose: ItemCode; discountRate: number };

/** 寄付の Memo の中身（MemoData の JSON）。キーは donation_id・purpose・discount_rate */
export interface DonationMemoFields {
  donation_id: string;
  purpose: ItemCode;
  discount_rate: number;
}

/** 寄付 id の Memo の中身 */
export function donationMemoFields(id: string): DonationMemoFields {
  return { donation_id: id, purpose: DONATION_MEMO.purpose, discount_rate: DONATION_MEMO.discountRate };
}

/** 委任（DelegateSet）する取引の種類 */
export const DELEGATED_TX_TYPES = {
  /** 発行用 → 受付端末 Sn（3つとも） */
  issuerToReception: ["CredentialCreate", "CredentialDelete", "MPTokenAuthorize"],
  /** 給付用 Sn → 受付端末 Sn */
  benefitToReception: ["EscrowCreate"],
} as const satisfies Record<string, readonly string[]>;
