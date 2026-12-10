/**
 * setup が書き出す codes/.state/world.json（公開してよい値）と keys.json（鍵）の型。
 * 設計：spec/specs/2026-12-08-setup-design.md「config」
 */

export type ShelterId = "S01" | "S02" | "S03";
export type SupplierId = "W01" | "W02";
export type DamageClass = "small" | "medium" | "large";
export type ItemCode = "water" | "food" | "diaper";

/** MPT のメタデータ（XLS-89 の形。MPTokenMetadata に入れる） */
export interface MptMetadata {
  ticker: string;
  name: string;
  issuer_name: string;
  asset_class: "other";
  additional_info: {
    donor: string;
    /** 市分だけ：所在 Credential を持つ人への給付 */
    condition?: "location";
    /** 基金分だけ：使途 */
    purpose?: ItemCode;
    /** 基金分だけ：割引率（%） */
    discount_rate?: number;
    /** 換金の締め切り（ISO 8601、UTC） */
    expires_at: string;
  };
}

export interface MptInfo {
  /** MPTokenIssuance の mpt_issuance_id */
  issuanceId: string;
  assetScale: 2;
  metadata: MptMetadata;
}

/** 寄付1件（寄付の Batch。Batch が入らなければ setup は止まるので、記録はいつも Batch で送れたもの） */
export interface Donation {
  id: string;
  rlusd: number;
  fundMpt: number;
  /** 外側（Batch）のハッシュ */
  hash: string;
  /** 内側の取引のハッシュ（RLUSD の Payment と基金分MPTの Payment） */
  innerHashes: { rlusd: string; fundMpt: string };
}

export interface World {
  network: string;
  /** setup を実行した時刻（ISO 8601） */
  createdAt: string;
  /** 受付の予定時刻（期限の起点。ISO 8601） */
  receptionAt: string;
  /** 役割ごとのアドレス */
  accounts: {
    faucet: string;
    donor: string;
    issuer: string;
    ownFunds: string;
    fundReceiver: string;
    keeper: string;
    idBridge: string;
    damageOracle: string;
    shelters: Record<ShelterId, { shelter: string; reception: string; benefit: string }>;
    suppliers: Record<SupplierId, string>;
    citizens: Record<string, string>;
  };
  rlusd: { issuer: string; currency: string };
  mpt: { city: MptInfo; fund: MptInfo };
  shelters: Record<ShelterId, { name: string; district: string; damageClass: DamageClass }>;
  suppliers: Record<SupplierId, { name: string }>;
  /** 品目の一覧（台帳には置かない。config の値をそのまま書く） */
  items: ItemCode[];
  /** 倍率の表（台帳には置かない。config の値をそのまま書く） */
  multipliers: Record<DamageClass, number>;
  /** プログラム全体の期限（ISO 8601、UTC） */
  deadlines: { discountEnd: string; fundRedeemDeadline: string; t2City: string; cityRedeemDeadline: string };
  donations: Donation[];
  /** デモの値（--amount-scale を掛けた後の値） */
  demo: { ownFundsRlusd: number; refillUsd: Record<ShelterId, number>; dailyBenefitUsd: number; amountScale: number };
}

/** 鍵の名前 → seed。鍵の名前は World.accounts のパス（`donor`、`shelters.S01.reception`、`citizens.C01` など） */
export type Keys = Record<string, string>;
