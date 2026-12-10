import { MULTIPLIERS, SHELTERS, type ShelterId } from "@bck2026/config";
import { assertIssuanceLimit, mptOutstanding, payMpt, rlusdBalance } from "@bck2026/xrpl-kit";
import type { SetupContext, Step } from "../context.ts";
import { KEY } from "../keys.ts";
import { txHash, walletOf } from "./wallet.ts";

const STEP = "手順7 補充";

/**
 * 発行用 → 給付用3つに市分MPTを補充する。送る前に、1件ごとに市分の発行上限
 * （(未換金の市分 + 今回の額) × 最大の倍率 ≤ 自主財源用の RLUSD 残高）を確かめる。
 */
export const refill: Step = async (ctx: SetupContext) => {
  const cityId = ctx.progress.value<string>(KEY.mptCity);
  const amount = ctx.amounts.refillPerShelterUsd;
  const maxMultiplier = Math.max(...Object.values(MULTIPLIERS));
  for (const id of Object.keys(SHELTERS) as ShelterId[]) {
    const key = `shelters.${id}.benefit`;
    const issuer = walletOf(ctx, "issuer");
    const ownFunds = walletOf(ctx, "ownFunds").address;
    const to = walletOf(ctx, key).address;
    await ctx.progress.onceTx(
      KEY.refill(key),
      ctx.client,
      async (onSigned) => {
        assertIssuanceLimit(
          {
            outstanding: await mptOutstanding(ctx.client, cityId),
            amount,
            backing: await rlusdBalance(ctx.client, ownFunds),
            maxMultiplier,
          },
          `市分MPTの補充 ${key}`,
        );
        const r = await payMpt(ctx.client, issuer, to, cityId, amount, undefined, { onSigned });
        ctx.log(STEP, `${key} に市分MPT ${amount}`, r.hash);
        return { value: txHash(r), hash: txHash(r) };
      },
      (o) => txHash(o),
    );
  }
};
