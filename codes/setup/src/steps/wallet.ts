import type { TxOutcome } from "@bck2026/xrpl-kit";
import type { Wallet } from "xrpl";
import type { SetupContext } from "../context.ts";

/** 鍵の名前の Wallet。なければ例外（手順1が終わっていない） */
export function walletOf(ctx: SetupContext, key: string): Wallet {
  const w = ctx.wallets[key];
  if (!w) throw new Error(`${key} の鍵がありません。手順1が終わっていません`);
  return w;
}

/** 送った取引のハッシュ。sendOrThrow が成功を返したなら必ずある */
export function txHash(r: TxOutcome): string {
  if (!r.hash) throw new Error("取引の結果にハッシュがありません");
  return r.hash;
}
