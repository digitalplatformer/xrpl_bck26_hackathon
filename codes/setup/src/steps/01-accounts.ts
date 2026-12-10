import { type Keys, writeKeys } from "@bck2026/config";
import { sendOrThrow } from "@bck2026/xrpl-kit";
import { Wallet, xrpToDrops } from "xrpl";
import { accountPlan } from "../accounts.ts";
import type { Step } from "../context.ts";
import { KEY } from "../keys.ts";
import { txHash } from "./wallet.ts";

/**
 * 手順1：アカウントを作る。鍵の名前ごとに
 * 1. `wallet:<key>`：鍵を作り、seed を記録する（送金より先。送金のあとで落ちても鍵を失わない）
 * 2. `fund:<key>`：ローカルフォーセットから XRP を送る（受け取ったときにアカウントができる）。onceTx で送るので、
 *    検証を待つ間に止まっても、流し直しで台帳を引き、入っていれば送り直さない
 * 流し直したときは記録した seed から Wallet を作り直す。全部そろったら keys.json を書く。
 */
export const createAccounts: Step = async (ctx) => {
  const { client, faucet, progress } = ctx;
  const keys: Keys = {};
  for (const { key, xrp } of accountPlan()) {
    const seed = await progress.once(KEY.wallet(key), async () => {
      const seed = Wallet.generate().seed;
      if (!seed) throw new Error(`${key} の鍵の seed を作れませんでした`);
      return { value: seed };
    });
    const w = Wallet.fromSeed(seed);
    ctx.wallets[key] = w;
    keys[key] = seed;

    await progress.onceTx(
      KEY.fund(key),
      client,
      async (onSigned) => {
        const r = await sendOrThrow(
          client,
          faucet,
          { TransactionType: "Payment", Account: faucet.address, Destination: w.address, Amount: xrpToDrops(xrp) },
          `${key} への XRP の送付`,
          { onSigned },
        );
        ctx.log("手順1", `${key}（${w.address}）に ${xrp} XRP`, r.hash);
        return { value: w.address, hash: txHash(r) };
      },
      () => w.address,
    );
  }
  writeKeys(keys);
  ctx.log("手順1", `keys.json に ${Object.keys(keys).length} 件の鍵を書いた`);
};
