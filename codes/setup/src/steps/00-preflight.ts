import { TESTNET_NETWORK_ID, rlusdBalance, roundCents } from "@bck2026/xrpl-kit";
import { accountPlan } from "../accounts.ts";
import type { demoAmounts } from "../args.ts";
import type { Step } from "../context.ts";
import type { Progress } from "../progress.ts";
import type { Client } from "xrpl";
import { KEY, isKeyOf } from "../keys.ts";
import { rlusdTransfers } from "./02-rlusd.ts";

/** 配る XRP の合計に足す余裕（ローカルフォーセットのリザーブ 1 XRP、トラストライン 0.2 XRP、手数料） */
export const XRP_MARGIN = 5;

/** XRP のフォーセットで補う回数の上限 */
const MAX_FAUCET_FUNDINGS = 5;

/** 手順1で配る XRP の合計に余裕を足した額。記録のある送金（`fund:<key>`）の分は差し引く */
export function xrpNeeded(done: Set<string>): number {
  return accountPlan().reduce((s, a) => (done.has(KEY.fund(a.key)) ? s : s + a.xrp), XRP_MARGIN);
}

/** 手順2で配る RLUSD（rlusdTransfers の合計）。記録のある送金（`rlusd:ownFunds`・`rlusd:donor`）の分は差し引く */
export function rlusdNeeded(amounts: ReturnType<typeof demoAmounts>, done: Set<string>): number {
  return roundCents(rlusdTransfers(amounts).reduce((s, t) => (done.has(KEY.rlusd(t.key)) ? s : s + t.amount), 0));
}

/**
 * ローカルフォーセットの残高 b が必要な額 need に足りるかを見る。
 * RLUSD が足りなければ、必要な額・今の額と、tryrlusd.com で受け取る手順の案内文を返す。
 * 足りれば null。XRP だけが足りないときも null（手順0が Testnet のフォーセットで補う）。
 */
export function preflightShortfall(
  b: { xrp: number; rlusd: number },
  need: { xrp: number; rlusd: number },
  faucetAddress = "（ローカルフォーセットのアドレス）",
): string | null {
  if (b.rlusd >= need.rlusd) return null;
  const short = roundCents(need.rlusd - b.rlusd);
  return [
    "ローカルフォーセットの RLUSD が足りません。",
    `  必要な額：${need.rlusd} RLUSD`,
    `  今の額　：${b.rlusd} RLUSD`,
    `  足りない：${short} RLUSD`,
    "次の手順で RLUSD を入れてから、setup を流し直してください。",
    "  1. https://tryrlusd.com/ を開き、ネットワークに Testnet を選ぶ",
    `  2. 受け取るアドレスにローカルフォーセット ${faucetAddress} を入れて RLUSD を受け取る`,
    `  3. 足りない ${short} RLUSD に届くまで繰り返す`,
  ].join("\n");
}

/**
 * 前回の setup で台帳に入った送金の記録の鍵。済んだもの（done）に加え、送ったが結果を記録していない（pending の）
 * `fund:`・`rlusd:` は台帳で引き、入っていたものだけを含める（入っていなければ手順1・2が送り直すので、必要な額に数える）。
 * 台帳にあるか分からなければ settlePending が例外を投げる。
 */
export async function sentKeys(progress: Progress, client: Client): Promise<Set<string>> {
  const keys = new Set(progress.hashes().map((h) => h.key));
  for (const key of progress.pendingKeys()) {
    if (!isKeyOf(KEY.fund, key) && !isKeyOf(KEY.rlusd, key)) continue;
    if ((await progress.settlePending(key, client)).applied) keys.add(key);
  }
  return keys;
}

/**
 * 接続先が Testnet か確かめる。server_info の info.network_id が 1 でなければ例外。
 * network_id を返さないノードは、どのネットワークか分からないので止める
 */
export async function assertTestnet(client: Client): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r: any = await client.request({ command: "server_info" });
  const id: unknown = r.result?.info?.network_id;
  if (id !== TESTNET_NETWORK_ID) {
    throw new Error(`接続先が Testnet ではありません（network_id ${id ?? "なし"}、XRPL_WSS ${client.url}）`);
  }
}

/**
 * 手順0：まず接続先が Testnet か確かめる（違えば何も送らずに止まる）。次にローカルフォーセットの XRP と RLUSD の残高を確かめる。
 * RLUSD が足りなければ案内文を例外にして止まる。XRP だけが足りなければ Testnet のフォーセットで補う。
 * 前回の setup で台帳に入った送金の分は、必要な額から差し引く（sentKeys）。
 */
export const preflight: Step = async (ctx) => {
  const { client, faucet, progress } = ctx;
  await assertTestnet(client);
  ctx.log("手順0", `接続先は Testnet（network_id ${TESTNET_NETWORK_ID}）：${client.url}`);
  const done = await sentKeys(progress, client);
  const need = { xrp: xrpNeeded(done), rlusd: rlusdNeeded(ctx.amounts, done) };
  const balance = async () => ({
    xrp: await client.getXrpBalance(faucet.address, { ledger_index: "validated" }),
    rlusd: await rlusdBalance(client, faucet.address),
  });

  let b = await balance();
  ctx.log("手順0", `ローカルフォーセット ${faucet.address}：XRP ${b.xrp}（必要 ${need.xrp}）、RLUSD ${b.rlusd}（必要 ${need.rlusd}）`);
  const msg = preflightShortfall(b, need, faucet.address);
  if (msg) throw new Error(msg);

  for (let i = 0; b.xrp < need.xrp; i++) {
    if (i >= MAX_FAUCET_FUNDINGS) {
      throw new Error(`ローカルフォーセットの XRP が足りません（必要 ${need.xrp}、今 ${b.xrp}）。Testnet のフォーセットで ${MAX_FAUCET_FUNDINGS} 回補っても届きませんでした`);
    }
    await client.fundWallet(faucet);
    b = await balance();
    ctx.log("手順0", `Testnet のフォーセットで XRP を補った：XRP ${b.xrp}`);
  }
};
