/**
 * Testnet で取引の部品を一通り流して確かめる（RLUSD は 0.01 だけ動かし、最後にローカルフォーセットに戻す）。
 *
 * 1. ローカルフォーセットから新しいアカウント3つ（I 発行者、H 保有者、D 委任先）に XRP を送る
 * 2. RLUSD：H がトラストラインを張り、フォーセットが H に 0.01 を送る（Memo 付き）。残高を読む
 * 3. MPT：I が発行（0x6c）、H の保有の申し込みと I の許可、I → H に 1.5 を送る（Memo 付き）。OutstandingAmount と保有額を読む
 * 4. Credential：I が H 宛てに作り、H が受諾する
 * 5. 委任：I → D に Payment を委任する
 * 6. Price Oracle：I が被害スコアの形（地区のコード → スコア×10、Scale 1）を書き、readOracle で読む（#15 の部品の確認。setup は Oracle を使わない）
 * 7. H の RLUSD をフォーセットに戻す（途中で失敗しても戻す）
 *
 * 実行：FAUCET_KEY_PATH=<鍵のパス> node scripts/smoke-parts.ts（codes/packages/xrpl-kit で）
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Client, Wallet, dropsToXrp, xrpToDrops } from "xrpl";
import {
  MPT_FLAGS,
  acceptCredential,
  authorizeMptHolder,
  connect,
  createCredential,
  createMptIssuance,
  currencyCode,
  decodeMemo,
  delegateSet,
  explorerUrl,
  memo,
  mptBalance,
  mptOutstanding,
  oracleSet,
  payMpt,
  payRlusd,
  readOracle,
  rlusdBalance,
  sendOrThrow,
  trustRlusd,
  type TxOutcome,
} from "../src/index.ts";

const RLUSD_AMOUNT = 0.01;
const faucetPath = process.env.FAUCET_KEY_PATH ?? resolve(import.meta.dirname, "../../../../.state/local-faucet.json");
const faucet = Wallet.fromSeed((JSON.parse(readFileSync(faucetPath, "utf8")) as { seed: string }).seed);

const log = (label: string, r: TxOutcome) => console.log(`${label}：${r.code} ${r.hash}\n  ${r.hash ? explorerUrl(r.hash) : ""}`);
const check = (ok: boolean, msg: string) => {
  if (!ok) throw new Error(`確認に失敗しました：${msg}`);
  console.log(`  確認：${msg}`);
};

async function xrpBalance(client: Client, address: string): Promise<number> {
  const r = await client.request({ command: "account_info", account: address, ledger_index: "validated" });
  return Number(dropsToXrp(r.result.account_data.Balance));
}

const client = await connect();
const H = Wallet.generate();
try {
  // 1. アカウント
  if ((await xrpBalance(client, faucet.address)) < 40) {
    console.log("フォーセットの XRP が少ないので補充します");
    await client.fundWallet(faucet);
  }
  const I = Wallet.generate();
  const D = Wallet.generate();
  for (const [name, w, xrp] of [["I（発行者）", I, 8], ["H（保有者）", H, 4], ["D（委任先）", D, 2]] as const) {
    const r = await sendOrThrow(client, faucet, { TransactionType: "Payment", Account: faucet.address, Destination: w.address, Amount: xrpToDrops(xrp) }, `${name}への XRP の送付`);
    console.log(`${name} ${w.address} に ${xrp} XRP：${r.code} ${r.hash}`);
  }

  // 2. RLUSD
  log("RLUSD のトラストライン（H）", await trustRlusd(client, H));
  log(`RLUSD ${RLUSD_AMOUNT} の送付（フォーセット → H）`, await payRlusd(client, faucet, H.address, RLUSD_AMOUNT, [memo({ smoke: "rlusd" })]));
  const hr = await rlusdBalance(client, H.address);
  check(hr === RLUSD_AMOUNT, `H の RLUSD 残高 ${hr}`);

  // 3. MPT
  const flags = MPT_FLAGS.CanEscrow | MPT_FLAGS.CanTransfer | MPT_FLAGS.RequireAuth | MPT_FLAGS.CanClawback;
  const { id, outcome } = await createMptIssuance(client, I, { flags, metadata: { ticker: "SMOKE", name: "xrpl-kit smoke" } });
  log(`MPT の発行（Flags 0x${flags.toString(16)}、id ${id}）`, outcome);
  const [a, b] = await authorizeMptHolder(client, I, id, H);
  log("MPT の保有の申し込み（H）", a);
  log("MPT の保有の許可（I、Holder H）", b);
  const donation = { donation_id: "DN-SMOKE", purpose: "diaper", discount_rate: 50 };
  const p = await payMpt(client, I, H.address, id, 1.5, [memo(donation)]);
  log("MPT 1.5 の送付（I → H、Memo 付き）", p);
  check((await mptOutstanding(client, id)) === 1.5, "OutstandingAmount が 1.5");
  check((await mptBalance(client, id, H.address)) === 1.5, "H の保有額が 1.5");
  check((await mptBalance(client, id, D.address)) === undefined, "D は MPToken がないので undefined");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t: any = await client.request({ command: "tx", transaction: p.hash! });
  const memos = (t.result.tx_json ?? t.result).Memos;
  check(JSON.stringify(decodeMemo(memos[0])) === JSON.stringify(donation), `台帳の Memo を戻すと ${JSON.stringify(donation)}`);

  // 4. Credential
  log("Credential ROLE:SMOKE の作成（I → H）", await createCredential(client, I, H.address, "ROLE:SMOKE", "https://example.invalid/smoke"));
  log("Credential ROLE:SMOKE の受諾（H）", await acceptCredential(client, H, I.address, "ROLE:SMOKE"));

  // 5. 委任
  log("委任 Payment（I → D）", await delegateSet(client, I, D.address, ["Payment"]));

  // 6. Price Oracle（被害スコアの形）
  const o = { provider: "bck2026-smoke", assetClass: "disaster" };
  const series = [
    { PriceData: { BaseAsset: currencyCode("district1"), QuoteAsset: "USD", AssetPrice: 700, Scale: 1 } },
    { PriceData: { BaseAsset: currencyCode("district2"), QuoteAsset: "USD", AssetPrice: 250, Scale: 1 } },
  ];
  log("Price Oracle 1 に被害スコア", await oracleSet(client, I, 1, series, o));
  const scores = await readOracle(client, I.address, 1);
  check(scores[currencyCode("district1")] === 70 && scores[currencyCode("district2")] === 25, `被害スコア ${JSON.stringify(scores)}`);
} finally {
  // 7. RLUSD を戻す
  try {
    const bal = await rlusdBalance(client, H.address);
    if (bal > 0) log(`RLUSD ${bal} をフォーセットに戻す（H → フォーセット）`, await payRlusd(client, H, faucet.address, bal));
    console.log(`H の RLUSD 残高（戻したあと）：${await rlusdBalance(client, H.address)}`);
  } catch (e) {
    console.error(`RLUSD を戻せませんでした（H ${H.address}）：${(e as Error).message}`);
    process.exitCode = 1;
  }
  await client.disconnect();
}
