/**
 * Testnet の初期設定（setup）の入口。`pnpm --filter @bck2026/setup start [-- 引数]`
 *
 * 引数（args.ts）→ setup-state.json を読む → Testnet に接続 → 手順0〜9 → world.json のパスと寄付の Batch のハッシュを出す。
 * 途中で失敗したら結果コードの文言とエクスプローラーの URL を出して終了コード 1 で止まる。流し直すと済んだ取引は飛ばす。
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Donation, stateDir } from "@bck2026/config";
import { XrplTxError, connect, errorMessage, explorerUrl } from "@bck2026/xrpl-kit";
import { Wallet } from "xrpl";
import { demoAmounts, parseArgs } from "./args.ts";
import type { SetupContext, Step } from "./context.ts";
import { KEY } from "./keys.ts";
import { Progress } from "./progress.ts";
import { preflight } from "./steps/00-preflight.ts";
import { createAccounts } from "./steps/01-accounts.ts";
import { setupRlusd } from "./steps/02-rlusd.ts";
import { issueMpts } from "./steps/03-mpt.ts";
import { authorizeMpts } from "./steps/04-authorize.ts";
import { issueRoles } from "./steps/05-roles.ts";
import { delegate } from "./steps/06-delegate.ts";
import { refill } from "./steps/07-refill.ts";
import { donate } from "./steps/08-donations.ts";
import { writeOutputs } from "./steps/09-write.ts";
import { donationIds } from "./world-builder.ts";

const STEPS: Step[] = [preflight, createAccounts, setupRlusd, issueMpts, authorizeMpts, issueRoles, delegate, refill, donate, writeOutputs];

/** ローカルフォーセットの鍵。既定は hackathon/.state/local-faucet.json（{ "seed": "..." }） */
function loadFaucet(): Wallet {
  const path = process.env.FAUCET_KEY_PATH ?? resolve(import.meta.dirname, "../../../.state/local-faucet.json");
  const { seed } = JSON.parse(readFileSync(path, "utf8")) as { seed?: string };
  if (!seed) throw new Error(`ローカルフォーセットの鍵に seed がありません（${path}）`);
  return Wallet.fromSeed(seed);
}

function log(step: string, msg: string, hash?: string): void {
  console.log(`[${step}] ${msg}${hash ? ` ${hash} ${explorerUrl(hash)}` : ""}`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2), new Date());
  const progress = Progress.load(stateDir());
  // 記録が1件でもあれば、保存した受付の予定時刻と倍率を使う（記録がなければ今回の引数で上書きする）
  const init = progress.init({ receptionAt: args.receptionAt.toISOString(), amountScale: args.amountScale });
  if (init.ignored) {
    console.log(
      `保存した値（受付の予定時刻 ${init.receptionAt}、額の倍率 ${init.amountScale}）を使います。やり直すには codes/.state/ を消してください`,
    );
  }
  const faucet = loadFaucet();
  const client = await connect();
  try {
    const ctx: SetupContext = {
      client,
      progress,
      faucet,
      wallets: {},
      receptionAt: new Date(init.receptionAt),
      amounts: demoAmounts(init.amountScale),
      log,
    };
    console.log(`受付の予定時刻 ${init.receptionAt}、額の倍率 ${init.amountScale}`);
    for (const step of STEPS) await step(ctx);
    console.log(`world.json：${join(stateDir(), "world.json")}`);
    for (const id of donationIds()) {
      const d = progress.value<Donation>(KEY.donation(id));
      console.log(`寄付 ${id}：Batch ${d.hash}`);
    }
  } finally {
    await client.disconnect();
  }
}

try {
  await main();
} catch (e) {
  if (e instanceof XrplTxError) {
    console.error(`${e.label}に失敗しました：${errorMessage(e.code)}（${e.code}）`);
    if (e.hash) console.error(explorerUrl(e.hash));
  } else {
    console.error((e as Error).message ?? e);
  }
  console.error("setup を止めました。原因を直してから流し直すと、済んだ取引は飛ばして続きから進みます");
  process.exit(1);
}
