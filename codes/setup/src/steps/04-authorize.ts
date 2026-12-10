import { SHELTERS, SUPPLIERS, type ShelterId, type SupplierId } from "@bck2026/config";
import { approveMptHolder, requestMptHold } from "@bck2026/xrpl-kit";
import type { Step } from "../context.ts";
import { KEY } from "../keys.ts";
import { txHash, walletOf } from "./wallet.ts";

const shelterIds = Object.keys(SHELTERS) as ShelterId[];
const supplierIds = Object.keys(SUPPLIERS) as SupplierId[];

/**
 * 初期設定で保有を許可する（MPT, 保有者）の組（spec/layers/01「保有の許可」）。
 * - 市分：給付用3つ、避難所3つ、事業者2つ
 * - 基金分：基金の受け取り用、避難所3つ、事業者2つ
 */
export function mptHolderPlan(): { mpt: "city" | "fund"; holder: string }[] {
  const shelters = shelterIds.map((id) => `shelters.${id}.shelter`);
  const suppliers = supplierIds.map((id) => `suppliers.${id}`);
  return [
    ...[...shelterIds.map((id) => `shelters.${id}.benefit`), ...shelters, ...suppliers].map((holder) => ({ mpt: "city" as const, holder })),
    ...["fundReceiver", ...shelters, ...suppliers].map((holder) => ({ mpt: "fund" as const, holder })),
  ];
}

/**
 * 手順4：保有の許可（RequireAuth）。組ごとに2件の取引を別々に記録する。
 * 1. `authHold:<mpt>:<holder>`：保有者が MPTokenAuthorize（requestMptHold。MPToken ができる）
 * 2. `auth:<mpt>:<holder>`：発行用が Holder を指定した MPTokenAuthorize（approveMptHolder。許可のフラグが立つ）
 * 1だけ済んで落ちたときに、流し直しで1を送り直さない（MPToken が既にあるので失敗する）よう、
 * xrpl-kit の authorizeMptHolder（2件を続けて送る）ではなく1件ずつ onceTx で送る。
 */
export const authorizeMpts: Step = async (ctx) => {
  const { client, progress } = ctx;
  const issuer = walletOf(ctx, "issuer");
  const ids = { city: progress.value<string>(KEY.mptCity), fund: progress.value<string>(KEY.mptFund) };
  const labels = { city: "市分MPT", fund: "基金分MPT" };
  for (const { mpt, holder } of mptHolderPlan()) {
    const w = walletOf(ctx, holder);
    const id = ids[mpt];
    await progress.onceTx(
      KEY.authHold(mpt, holder),
      client,
      async (onSigned) => {
        const r = await requestMptHold(client, w, id, { onSigned });
        ctx.log("手順4", `${holder} が${labels[mpt]}の保有を申し込んだ`, r.hash);
        return { value: txHash(r), hash: txHash(r) };
      },
      (o) => txHash(o),
    );
    await progress.onceTx(
      KEY.auth(mpt, holder),
      client,
      async (onSigned) => {
        const r = await approveMptHolder(client, issuer, id, w.address, { onSigned });
        ctx.log("手順4", `発行用が ${holder} に${labels[mpt]}の保有を許可した`, r.hash);
        return { value: txHash(r), hash: txHash(r) };
      },
      (o) => txHash(o),
    );
  }
};
