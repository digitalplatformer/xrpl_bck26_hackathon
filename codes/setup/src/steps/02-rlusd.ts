import { DEMO } from "@bck2026/config";
import { payRlusd, roundCents, trustRlusd } from "@bck2026/xrpl-kit";
import type { demoAmounts } from "../args.ts";
import type { Step } from "../context.ts";
import { KEY } from "../keys.ts";
import { txHash, walletOf } from "./wallet.ts";

/** RLUSD のトラストラインを張るアカウント（ローカルフォーセットは張ってある） */
export const RLUSD_HOLDERS = ["donor", "ownFunds", "fundReceiver", "suppliers.W01", "suppliers.W02"] as const;

/** ローカルフォーセットから配る RLUSD：自主財源用に自主財源の額、寄付用に寄付1件の額 × 件数 */
export function rlusdTransfers(amounts: ReturnType<typeof demoAmounts>): { key: "ownFunds" | "donor"; amount: number }[] {
  return [
    { key: "ownFunds", amount: amounts.ownFundsRlusd },
    { key: "donor", amount: roundCents(amounts.donationRlusd * DEMO.donationCount) },
  ];
}

/** 手順2：RLUSD のトラストラインを張り（`trust:<key>`）、ローカルフォーセットから RLUSD を配る（`rlusd:<key>`） */
export const setupRlusd: Step = async (ctx) => {
  const { client, faucet, progress } = ctx;
  for (const key of RLUSD_HOLDERS) {
    const w = walletOf(ctx, key);
    await progress.onceTx(
      KEY.trust(key),
      client,
      async (onSigned) => {
        const r = await trustRlusd(client, w, { onSigned });
        ctx.log("手順2", `${key} が RLUSD のトラストラインを張った`, r.hash);
        return { value: txHash(r), hash: txHash(r) };
      },
      (o) => txHash(o),
    );
  }
  for (const { key, amount } of rlusdTransfers(ctx.amounts)) {
    const w = walletOf(ctx, key);
    await progress.onceTx(
      KEY.rlusd(key),
      client,
      async (onSigned) => {
        const r = await payRlusd(client, faucet, w.address, amount, undefined, { onSigned });
        ctx.log("手順2", `${key} に ${amount} RLUSD`, r.hash);
        return { value: amount, hash: txHash(r) };
      },
      () => amount,
    );
  }
};
