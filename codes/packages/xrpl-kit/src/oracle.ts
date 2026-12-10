/**
 * Price Oracle（OracleSet）の書き込みと読み取り。被害オラクル（#15、spec/layers/07）が地区ごとの被害スコアを書くための部品。
 * setup は Price Oracle を使わない（品目の一覧と倍率の表は config と world.json に持つ）。
 *
 * - PriceDataSeries は1つの Oracle に10件まで
 * - LastUpdateTime は Unix 秒で、台帳の close_time から300秒以内でなければ拒否される。ここでは検証済みの台帳の close_time を使う
 * - AssetPrice は数で送り、台帳からは hex の文字列で返る。Scale は 0〜10
 * - xrpl.js の検査（Wallet.sign）は AssetPrice と Scale の両方を求める。一方 Scale 0 を明示すると台帳が拒否する（check_xrpl 07 の O-1）。
 *   そのため整数の値も Scale 1 で書く（値×10 を AssetPrice にする。例：スコア 70 → AssetPrice 700、Scale 1）
 */
import { type Client, type Wallet, convertStringToHex, rippleTimeToUnixTime } from "xrpl";
import { type SendOptions, type TxOutcome, sendOrThrow } from "./tx.ts";

export interface PriceDataEntry {
  PriceData: { BaseAsset: string; QuoteAsset: string; AssetPrice: number; Scale?: number };
}

/** PriceDataSeries の上限 */
export const MAX_PRICE_DATA = 10;

/** Oracle の通貨コード。3文字の ASCII はそのまま、それ以外は ASCII を hex にして右を0で埋めた40桁（大文字） */
export function currencyCode(code: string): string {
  if (!/^[\x20-\x7e]+$/.test(code)) throw new Error(`通貨コードは ASCII の文字だけにしてください：${code}`);
  if (code.length === 3) return code;
  if (code.length > 20) throw new Error(`通貨コードは20文字までです：${code}`);
  return convertStringToHex(code).padEnd(40, "0").toUpperCase();
}

/** 検証済みの台帳の close_time（Unix 秒） */
async function ledgerUnixTime(client: Client): Promise<number> {
  const r = await client.request({ command: "ledger", ledger_index: "validated" });
  return rippleTimeToUnixTime(r.result.ledger.close_time) / 1000;
}

/** owner の Oracle（docId）を作るか更新する。provider と assetClass は hex にする（assetClass は16バイトまで） */
export async function oracleSet(
  client: Client,
  owner: Wallet,
  docId: number,
  series: PriceDataEntry[],
  o: { provider: string; assetClass: string },
  opts?: SendOptions,
): Promise<TxOutcome> {
  if (series.length === 0 || series.length > MAX_PRICE_DATA) throw new Error(`PriceDataSeries は1〜${MAX_PRICE_DATA}件です（${series.length}件）`);
  return sendOrThrow(
    client,
    owner,
    {
      TransactionType: "OracleSet",
      Account: owner.address,
      OracleDocumentID: docId,
      Provider: convertStringToHex(o.provider),
      AssetClass: convertStringToHex(o.assetClass),
      LastUpdateTime: await ledgerUnixTime(client),
      PriceDataSeries: series,
    },
    `Price Oracle（${docId}）の書き込み`,
    opts,
  );
}

/** 台帳の Oracle の PriceDataSeries を BaseAsset → AssetPrice÷10^Scale にする。AssetPrice は hex の文字列。値のない組（古くなった組）は除く */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseOracle(node: any): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of node?.PriceDataSeries ?? []) {
    const d = p.PriceData;
    if (d.AssetPrice === undefined) continue;
    const raw = typeof d.AssetPrice === "number" ? d.AssetPrice : parseInt(String(d.AssetPrice), 16);
    out[d.BaseAsset] = raw / 10 ** (d.Scale ?? 0);
  }
  return out;
}

/** owner の Oracle（docId）を読む。キーは台帳の BaseAsset のまま（4文字以上のコードは currencyCode(コード) の40桁） */
export async function readOracle(client: Client, owner: string, docId: number): Promise<Record<string, number>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r: any = await client.request({
    command: "ledger_entry",
    ledger_index: "validated",
    oracle: { account: owner, oracle_document_id: docId },
  } as never);
  return parseOracle(r.result.node);
}
