/**
 * Testnet で Batch を1回流して、xrpl-kit の送信と内側ごとの判定を確かめる（XRP だけ。RLUSD は使わない）。
 *
 * 1. ローカルフォーセットから新しいアカウント2つ（外側 A、共同署名 B）に XRP を送る
 * 2. A を外側、B を BatchSigners にして、XRP の Payment 2件（A→フォーセット、B→フォーセット）の Batch を送り、ok: true を確かめる
 * 3. 内側9件の Batch が、送る前に例外になることを確かめる
 *
 * 実行：FAUCET_KEY_PATH=<鍵のパス> node scripts/smoke-batch.ts（codes/packages/xrpl-kit で）
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Wallet, xrpToDrops } from "xrpl";
import { connect, explorerUrl, sendBatch, sendOrThrow, type Tx } from "../src/index.ts";

const faucetPath = process.env.FAUCET_KEY_PATH ?? resolve(import.meta.dirname, "../../../../.state/local-faucet.json");
const faucet = Wallet.fromSeed((JSON.parse(readFileSync(faucetPath, "utf8")) as { seed: string }).seed);

const client = await connect();
try {
  const A = Wallet.generate();
  const B = Wallet.generate();
  for (const [name, w] of [["A（外側）", A], ["B（共同署名）", B]] as const) {
    const r = await sendOrThrow(
      client,
      faucet,
      { TransactionType: "Payment", Account: faucet.address, Destination: w.address, Amount: xrpToDrops(5) },
      `${name}への XRP の送付`,
    );
    console.log(`${name} ${w.address} に 5 XRP：${r.code} ${r.hash}`);
  }

  const pay = (from: Wallet): Tx => ({ TransactionType: "Payment", Account: from.address, Destination: faucet.address, Amount: xrpToDrops(1) });
  const b = await sendBatch(client, A, [pay(A), pay(B)], [B]);
  console.log(`Batch 外側：${b.code} ${b.hash}`);
  for (const x of b.inner) console.log(`  内側 ${x.type} ${x.account}：${x.code} ${x.hash}`);
  console.log(`判定：ok=${b.ok} applied=${b.applied}/${b.inner.length}`);
  if (b.hash) console.log(explorerUrl(b.hash));
  if (!b.ok) throw new Error("Batch の内側がすべて成功しませんでした");

  try {
    await sendBatch(client, A, Array.from({ length: 9 }, () => pay(A)));
    throw new Error("内側9件の Batch が例外になりませんでした");
  } catch (e) {
    if ((e as Error).message.startsWith("内側9件")) throw e;
    console.log(`内側9件：送る前に例外（${(e as Error).message}）`);
  }
} finally {
  await client.disconnect();
}
