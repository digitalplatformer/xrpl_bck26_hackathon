import { existsSync } from "node:fs";
import { join } from "node:path";
import { readWorld, stateDir, type World } from "@bck2026/config";

export interface LoadedWorld {
  /** 読めたときだけ入る */
  world: World | undefined;
  /** 起動時のログに出す文言 */
  message: string;
}

/**
 * setup が書いた world.json を読む。ない・壊れているときも例外にせず、
 * API は台帳を使わない範囲（/health など）で起動を続ける。
 */
export function loadWorld(dir: string = stateDir()): LoadedWorld {
  if (!existsSync(join(dir, "world.json"))) {
    return { world: undefined, message: "world.json がありません（setup の前は台帳を使う API は動きません）" };
  }
  try {
    const world = readWorld(dir);
    return { world, message: `台帳の設定を読みました（発行用 ${world.accounts.issuer}）` };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    return { world: undefined, message: `world.json を読めませんでした（${reason}）` };
  }
}
