/**
 * setup で配った RLUSD をローカルフォーセットに戻す。`pnpm --filter @bck2026/setup reclaim [-- 引数]`
 *
 * keys.json の各アカウントの RLUSD の残高を読み、0 より多ければ全額をローカルフォーセットに Payment で送る。
 * 自主財源用・寄付用・基金の受け取り用・事業者など、RLUSD のトラストラインを持つアカウントが対象。XRP は戻さない。
 *
 * 引数
 *   --dry-run      残高を出すだけで送らない
 *   --state <dir>  keys.json のあるディレクトリ（既定は codes/.state）
 */
import { readKeys, stateDir } from "@bck2026/config";
import { connect, explorerUrl, payRlusd, rlusdBalance, roundCents } from "@bck2026/xrpl-kit";
import { Wallet } from "xrpl";
import { loadFaucet } from "./faucet.ts";

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const dryRun = args.includes("--dry-run");
  const i = args.indexOf("--state");
  const dir = i >= 0 ? args[i + 1]! : stateDir();

  const keys = readKeys(dir);
  const faucet = loadFaucet();
  const client = await connect();
  try {
    console.log(`ローカルフォーセット ${faucet.address}：${await rlusdBalance(client, faucet.address)} RLUSD`);
    let total = 0;
    for (const [key, seed] of Object.entries(keys)) {
      const w = Wallet.fromSeed(seed);
      const balance = await rlusdBalance(client, w.address);
      if (balance <= 0) continue;
      total = roundCents(total + balance);
      if (dryRun) {
        console.log(`${key}（${w.address}）：${balance} RLUSD`);
        continue;
      }
      const r = await payRlusd(client, w, faucet.address, balance);
      console.log(`${key} から ${balance} RLUSD を戻した ${r.hash} ${explorerUrl(r.hash!)}`);
    }
    console.log(dryRun ? `戻せる RLUSD：合計 ${total}（--dry-run なので送っていません）` : `合計 ${total} RLUSD を戻しました。ローカルフォーセット：${await rlusdBalance(client, faucet.address)} RLUSD`);
  } finally {
    await client.disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
