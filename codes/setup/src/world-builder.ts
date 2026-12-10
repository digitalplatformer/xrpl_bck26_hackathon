import {
  CITIZEN_IDS,
  DEMO,
  ITEMS,
  MULTIPLIERS,
  RLUSD,
  SHELTERS,
  SUPPLIERS,
  type Donation,
  type MptMetadata,
  type ShelterId,
  type SupplierId,
  type World,
} from "@bck2026/config";
import type { Wallet } from "xrpl";
import { demoAmounts } from "./args.ts";
import { computeDeadlines } from "./deadlines.ts";
import { KEY } from "./keys.ts";
import type { Progress } from "./progress.ts";

/** 寄付の ID（DN-001、DN-002 …） */
export function donationIds(): string[] {
  return Array.from({ length: DEMO.donationCount }, (_, i) => `DN-${String(i + 1).padStart(3, "0")}`);
}

/** progress と wallets 以外に World に入れる値 */
export interface WorldExtra {
  /** ローカルフォーセットのアドレス */
  faucet: string;
  /** 接続先 */
  network: string;
  /** 台帳の MPTokenIssuance から読んだメタデータ */
  mptMetadata: { city: MptMetadata; fund: MptMetadata };
}

/**
 * setup の記録（progress）と鍵（wallets）から world.json の中身を組む。
 * MPT の ID と寄付の記録は progress から、アドレスは wallets（鍵の名前 → Wallet）から取る。
 */
export function buildWorld(progress: Progress, wallets: Record<string, Wallet>, receptionAt: Date, now: Date, extra: WorldExtra): World {
  const addr = (key: string): string => {
    const w = wallets[key];
    if (!w) throw new Error(`アカウント ${key} の鍵がありません。手順1が終わっていません`);
    return w.address;
  };
  const amountScale = progress.amountScale;
  if (amountScale === undefined) throw new Error("setup の記録に額の倍率がありません");
  const amounts = demoAmounts(amountScale);
  const deadlines = computeDeadlines(receptionAt);

  const shelterIds = Object.keys(SHELTERS) as ShelterId[];
  const supplierIds = Object.keys(SUPPLIERS) as SupplierId[];

  return {
    network: extra.network,
    createdAt: now.toISOString(),
    receptionAt: receptionAt.toISOString(),
    accounts: {
      faucet: extra.faucet,
      donor: addr("donor"),
      issuer: addr("issuer"),
      ownFunds: addr("ownFunds"),
      fundReceiver: addr("fundReceiver"),
      keeper: addr("keeper"),
      idBridge: addr("idBridge"),
      damageOracle: addr("damageOracle"),
      shelters: Object.fromEntries(
        shelterIds.map((id) => [
          id,
          { shelter: addr(`shelters.${id}.shelter`), reception: addr(`shelters.${id}.reception`), benefit: addr(`shelters.${id}.benefit`) },
        ]),
      ) as World["accounts"]["shelters"],
      suppliers: Object.fromEntries(supplierIds.map((id) => [id, addr(`suppliers.${id}`)])) as World["accounts"]["suppliers"],
      citizens: Object.fromEntries(CITIZEN_IDS.map((id) => [id, addr(`citizens.${id}`)])),
    },
    rlusd: { issuer: RLUSD.issuer, currency: RLUSD.currency },
    mpt: {
      city: { issuanceId: progress.value<string>(KEY.mptCity), assetScale: 2, metadata: extra.mptMetadata.city },
      fund: { issuanceId: progress.value<string>(KEY.mptFund), assetScale: 2, metadata: extra.mptMetadata.fund },
    },
    shelters: SHELTERS,
    suppliers: SUPPLIERS,
    items: ITEMS,
    multipliers: MULTIPLIERS,
    deadlines,
    donations: donationIds().map((id) => progress.value<Donation>(KEY.donation(id))),
    demo: {
      ownFundsRlusd: amounts.ownFundsRlusd,
      refillPerShelterUsd: amounts.refillPerShelterUsd,
      dailyBenefitUsd: amounts.dailyBenefitUsd,
      amountScale,
    },
  };
}
