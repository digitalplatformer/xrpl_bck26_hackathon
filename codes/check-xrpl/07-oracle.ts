/**
 * 07 Price Oracle（10-xrpl-features.md の 7、09-testnet-checks.md の O-1〜O-4）
 *
 * 被害スコアを地区ごとに Price Oracle に書き、IDブリッジが読む、という前提を確かめる。
 *
 * 1. 地区コード（Z01 など）を BaseAsset、スコアを AssetPrice として書けるか（O-1）。Scale は既定値 0 を明示すると拒否されるので省く
 * 2. 1オブジェクトの PriceDataSeries は10件まで、11件は拒否されるか（O-2）
 * 3. LastUpdateTime が台帳の時刻から300秒を超えてずれると拒否されるか（過去・未来の両方）（O-3）
 * 4. 書いた値を ledger_entry で読めるか。get_aggregate_price で読めるか（O-4）
 *
 * 使うアカウント（毎回新しく作る）：OR 被害オラクル
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx 07-oracle.ts
 */
import { checkAmendments, hex, ledgerEntry, ledgerUnixTime, newAccounts, noteAccounts, run, send } from './lib.ts';

const SCORES: Record<string, number> = { Z01: 82, Z02: 55, Z03: 18, Z04: 61 };

await run(import.meta.url, async (client, ck) => {
  await checkAmendments(client, ck, ['PriceOracle']);

  const a = await newAccounts(client, { OR: 10 });
  noteAccounts(ck, a);
  const { OR } = a;

  const series = (entries: [string, number][]) => entries.map(([base, score]) => ({ PriceData: { BaseAsset: base, QuoteAsset: 'USD', AssetPrice: score } }));
  const oracleSet = (docId: number, entries: [string, number][], lastUpdate: number) => send(client, OR, {
    TransactionType: 'OracleSet', Account: OR.address, OracleDocumentID: docId,
    Provider: hex('damage-oracle'), AssetClass: hex('disaster'), URI: hex('sha256:inputs-and-method'),
    LastUpdateTime: lastUpdate, PriceDataSeries: series(entries),
  });

  // O-1
  let t = await ledgerUnixTime(client);
  ck.tx('O-1', '地区コードを BaseAsset にしてスコアを書ける', 'success', await oracleSet(1, Object.entries(SCORES), t));

  // O-2
  const ten = Array.from({ length: 10 }, (_, i) => [`Z${String(i + 1).padStart(2, '0')}`, i * 10] as [string, number]);
  ck.tx('O-2', '10件は通る', 'success', await oracleSet(2, ten, t));
  const eleven = Array.from({ length: 11 }, (_, i) => [`Z${String(i + 1).padStart(2, '0')}`, i * 10] as [string, number]);
  ck.tx('O-2', '11件は拒否', 'reject', await oracleSet(3, eleven, t));

  // O-3
  t = await ledgerUnixTime(client);
  ck.tx('O-3', 'LastUpdateTime が台帳の時刻より 400 秒前なら拒否', 'reject', await oracleSet(1, [['Z01', 83]], t - 400));
  ck.tx('O-3', 'LastUpdateTime が台帳の時刻より 400 秒後なら拒否', 'reject', await oracleSet(1, [['Z01', 83]], t + 400));

  // O-4
  const node = await ledgerEntry(client, { oracle: { account: OR.address, oracle_document_id: 1 } });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const read: Record<string, number> = Object.fromEntries((node?.PriceDataSeries ?? []).map((p: any) => [p.PriceData.BaseAsset, parseInt(p.PriceData.AssetPrice, 16)]));
  const same = Object.entries(SCORES).every(([k, v]) => read[k] === v);
  ck.assert('O-4', 'ledger_entry で書いたスコアと LastUpdateTime が読める', same && !!node?.LastUpdateTime,
    `${JSON.stringify(read)} ／ LastUpdateTime ${node?.LastUpdateTime}`);
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const agg: any = await client.request({ command: 'get_aggregate_price', base_asset: 'Z01', quote_asset: 'USD', oracles: [{ account: OR.address, oracle_document_id: 1 }] } as never);
    ck.record('O-4', 'get_aggregate_price（Z01/USD）', JSON.stringify(agg.result.entire_set));
  } catch (e) {
    ck.record('O-4', 'get_aggregate_price（Z01/USD）', `エラー：${(e as Error).message}`);
  }
});
