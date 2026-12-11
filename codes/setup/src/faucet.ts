import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Wallet } from "xrpl";

/** ローカルフォーセットの鍵。既定は hackathon/.state/local-faucet.json（{ "seed": "..." }）。環境変数 FAUCET_KEY_PATH で変えられる */
export function loadFaucet(): Wallet {
  const path = process.env.FAUCET_KEY_PATH ?? resolve(import.meta.dirname, "../../../.state/local-faucet.json");
  const { seed } = JSON.parse(readFileSync(path, "utf8")) as { seed?: string };
  if (!seed) throw new Error(`ローカルフォーセットの鍵に seed がありません（${path}）`);
  return Wallet.fromSeed(seed);
}
