import { type Keys, type MptMetadata, stateDir, writeKeys, writeWorld } from "@bck2026/config";
import { TESTNET_WSS } from "@bck2026/xrpl-kit";
import { type Client, convertHexToString } from "xrpl";
import { accountPlan } from "../accounts.ts";
import type { SetupContext, Step } from "../context.ts";
import { KEY } from "../keys.ts";
import { buildWorld } from "../world-builder.ts";

const STEP = "手順9 書き出し";

/** 台帳の MPTokenIssuance の MPTokenMetadata（JSON を hex にしたもの）を読む */
async function readMptMetadata(client: Client, id: string): Promise<MptMetadata> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r: any = await client.request({ command: "ledger_entry", ledger_index: "validated", mpt_issuance: id } as never);
  const hex: string | undefined = r.result.node?.MPTokenMetadata;
  if (!hex) throw new Error(`MPT の発行 ${id} に MPTokenMetadata がありません`);
  return JSON.parse(convertHexToString(hex)) as MptMetadata;
}

/** world.json と keys.json を書き出す。各取引のハッシュは setup-state.json に残っている */
export const writeOutputs: Step = async (ctx: SetupContext) => {
  const mptMetadata = {
    city: await readMptMetadata(ctx.client, ctx.progress.value<string>(KEY.mptCity)),
    fund: await readMptMetadata(ctx.client, ctx.progress.value<string>(KEY.mptFund)),
  };
  const world = buildWorld(ctx.progress, ctx.wallets, ctx.receptionAt, new Date(), {
    faucet: ctx.faucet.address,
    network: process.env.XRPL_WSS ?? TESTNET_WSS,
    mptMetadata,
  });
  const keys: Keys = {};
  for (const { key } of accountPlan()) {
    const seed = ctx.wallets[key]?.seed;
    if (!seed) throw new Error(`アカウント ${key} の seed がありません`);
    keys[key] = seed;
  }
  writeWorld(world);
  writeKeys(keys);
  ctx.log(STEP, `world.json・keys.json を ${stateDir()} に書きました（取引のハッシュは setup-state.json）`);
};
