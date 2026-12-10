import { DONATION_MEMO, type MptMetadata, type World } from "@bck2026/config";
import { MPT_FLAGS, createMptIssuance } from "@bck2026/xrpl-kit";
import type { Step } from "../context.ts";
import { computeDeadlines } from "../deadlines.ts";
import { KEY } from "../keys.ts";
import { txHash, walletOf } from "./wallet.ts";

/** 市分MPT のフラグ：CanEscrow・CanTransfer・RequireAuth・CanClawback */
export const CITY_MPT_FLAGS = MPT_FLAGS.CanEscrow | MPT_FLAGS.CanTransfer | MPT_FLAGS.RequireAuth | MPT_FLAGS.CanClawback;

/** 基金分MPT のフラグ：CanTransfer・RequireAuth・CanClawback（エスクローに入れないので CanEscrow なし） */
export const FUND_MPT_FLAGS = MPT_FLAGS.CanTransfer | MPT_FLAGS.RequireAuth | MPT_FLAGS.CanClawback;

const ISSUER_NAME = "架空市";

/** 市分MPT のメタデータ（XLS-89 の形）。期限は市分の換金の締め切り */
export function cityMptMetadata(deadlines: World["deadlines"]): MptMetadata {
  return {
    ticker: "CITY",
    name: "市分MPT",
    issuer_name: ISSUER_NAME,
    asset_class: "other",
    additional_info: { donor: "市町村", condition: "location", expires_at: deadlines.cityRedeemDeadline },
  };
}

/** 基金分MPT のメタデータ（XLS-89 の形）。使途と割引率は寄付の Memo と同じ（config の DONATION_MEMO）、期限は基金分の換金の締め切り */
export function fundMptMetadata(deadlines: World["deadlines"]): MptMetadata {
  return {
    ticker: "FUND",
    name: "基金分MPT",
    issuer_name: ISSUER_NAME,
    asset_class: "other",
    additional_info: { donor: "子ども基金", purpose: DONATION_MEMO.purpose, discount_rate: DONATION_MEMO.discountRate, expires_at: deadlines.fundRedeemDeadline },
  };
}

/** 手順3：発行用が市分MPT（`mpt:city`）と基金分MPT（`mpt:fund`）を発行する。value は mpt_issuance_id */
export const issueMpts: Step = async (ctx) => {
  const { client, progress } = ctx;
  const issuer = walletOf(ctx, "issuer");
  const deadlines = computeDeadlines(ctx.receptionAt);
  const plan = [
    { key: KEY.mptCity, label: "市分MPT", flags: CITY_MPT_FLAGS, metadata: cityMptMetadata(deadlines) },
    { key: KEY.mptFund, label: "基金分MPT", flags: FUND_MPT_FLAGS, metadata: fundMptMetadata(deadlines) },
  ];
  for (const { key, label, flags, metadata } of plan) {
    await progress.onceTx(
      key,
      client,
      async (onSigned) => {
        const { id, outcome } = await createMptIssuance(client, issuer, { flags, metadata }, { onSigned });
        ctx.log("手順3", `${label}を発行した：${id}`, outcome.hash);
        return { value: id, hash: txHash(outcome) };
      },
      (o) => {
        // 流し直しで台帳に見つかった発行は、meta の mpt_issuance_id を使う（2つ目の発行を作らない）
        const id: string | undefined = o.meta?.mpt_issuance_id;
        if (!id) throw new Error(`${label}の発行の結果に mpt_issuance_id がありません（${o.hash}）`);
        return id;
      },
    );
  }
};
