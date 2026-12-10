/**
 * XRPL への接続とエクスプローラーのリンク。
 */
import { Client } from "xrpl";

export const TESTNET_WSS = "wss://s.altnet.rippletest.net:51233";
export const EXPLORER = "https://testnet.xrpl.org/transactions";

/**
 * 1件の取引に払う手数料の上限（XRP）の既定値。xrpl.js の既定（2 XRP）は大きすぎるので下げる。
 * Batch の手数料は 基本×(2＋内側の件数＋BatchSigners の人数) で、ふつうは数十 drops（0.0001 XRP 未満）なので収まる
 */
export const DEFAULT_MAX_FEE_XRP = "0.01";

type Env = Record<string, string | undefined>;

/** 手数料の上限。環境変数 XRPL_MAX_FEE_XRP で変えられる。正の数でなければ例外 */
export function maxFeeXrp(env: Env = process.env): string {
  const raw = env.XRPL_MAX_FEE_XRP;
  if (raw === undefined) return DEFAULT_MAX_FEE_XRP;
  const v = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(v) || !(Number(v) > 0)) {
    throw new Error(`XRPL_MAX_FEE_XRP は正の数（XRP）で指定してください（今の値：${JSON.stringify(raw)}）`);
  }
  return v;
}

/** Testnet の network_id（server_info の info.network_id） */
export const TESTNET_NETWORK_ID = 1;

/**
 * 接続先の URL を確かめる。wss://、または手元のノード（ws://localhost・ws://127.0.0.1）でなければ例外。
 * 暗号化しない ws:// で外部のノードにつなぐと、途中で応答を書き換えられても気づけない
 */
export function assertWssUrl(url: string): void {
  let u: URL | undefined;
  try {
    u = new URL(url);
  } catch {
    u = undefined;
  }
  const ok = u !== undefined && (u.protocol === "wss:" || (u.protocol === "ws:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")));
  if (!ok) throw new Error(`XRPL_WSS は wss://、または ws://localhost・ws://127.0.0.1 で指定してください（今の値：${JSON.stringify(url)}）`);
}

/** 接続先の URL を確かめ、手数料の上限を付けた Client を作る。接続はしない */
export function createClient(url: string, env: Env = process.env): Client {
  assertWssUrl(url);
  return new Client(url, { maxFeeXRP: maxFeeXrp(env) });
}

/** 接続先は環境変数 XRPL_WSS で変えられる。既定は Testnet。手数料の上限は XRPL_MAX_FEE_XRP（既定 0.01 XRP） */
export async function connect(url: string = process.env.XRPL_WSS ?? TESTNET_WSS): Promise<Client> {
  const client = createClient(url);
  await client.connect();
  return client;
}

/** 取引のハッシュから Testnet のエクスプローラーの URL を作る */
export function explorerUrl(hash: string): string {
  return `${EXPLORER}/${hash}`;
}
