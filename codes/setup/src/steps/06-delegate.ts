import { DELEGATED_TX_TYPES, SHELTERS, type ShelterId } from "@bck2026/config";
import { delegateSet } from "@bck2026/xrpl-kit";
import type { SetupContext, Step } from "../context.ts";
import { KEY } from "../keys.ts";
import { txHash, walletOf } from "./wallet.ts";

const STEP = "手順6 委任";

/**
 * 委任（DelegateSet）。発行用 → 受付端末3つ、給付用 Sn → 受付端末 Sn。取引の種類は config の DELEGATED_TX_TYPES。
 * 委任は取引の種類の単位なので、額の上限は給付用の残高（手順7の補充）で決まる。
 */
export const delegate: Step = async (ctx: SetupContext) => {
  const plan: { from: string; to: string; permissions: string[] }[] = [];
  for (const id of Object.keys(SHELTERS) as ShelterId[]) {
    plan.push({ from: "issuer", to: `shelters.${id}.reception`, permissions: [...DELEGATED_TX_TYPES.issuerToReception] });
  }
  for (const id of Object.keys(SHELTERS) as ShelterId[]) {
    plan.push({ from: `shelters.${id}.benefit`, to: `shelters.${id}.reception`, permissions: [...DELEGATED_TX_TYPES.benefitToReception] });
  }
  for (const p of plan) {
    const from = walletOf(ctx, p.from);
    const to = walletOf(ctx, p.to).address;
    await ctx.progress.onceTx(
      KEY.delegate(p.from, p.to),
      ctx.client,
      async (onSigned) => {
        const r = await delegateSet(ctx.client, from, to, p.permissions, { onSigned });
        ctx.log(STEP, `${p.from} → ${p.to}（${p.permissions.join("、")}）`, r.hash);
        return { value: txHash(r), hash: txHash(r) };
      },
      (o) => txHash(o),
    );
  }
};
