import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Keys, World } from "./world.ts";

const MISSING = "world.json がありません。先に setup を流してください";

/** codes/.state の絶対パス */
export function stateDir(): string {
  return fileURLToPath(new URL("../../../.state", import.meta.url));
}

/** JSON のファイルを読む。JSON として読めなければ、パスと「壊れています」を含む例外 */
export function parseJsonFile<T>(path: string): T {
  const text = readFileSync(path, "utf8");
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new Error(`${path} が壊れています（JSON として読めません：${(e as Error).message}）`);
  }
}

function readJson<T>(path: string, missingMessage: string): T {
  if (!existsSync(path)) throw new Error(`${missingMessage}（${path}）`);
  return parseJsonFile<T>(path);
}

/**
 * `<path>.tmp` に書いてから rename で置き換える（書く途中で止まっても、元のファイルは壊れない）。
 * mode を渡すと tmp をその権限にする（既にある tmp には mode が効かないので chmod もする）
 */
function writeJsonAtomic(path: string, value: unknown, mode?: number): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, mode === undefined ? {} : { mode });
  if (mode !== undefined) chmodSync(tmp, mode);
  renameSync(tmp, path);
}

export function readWorld(dir: string = stateDir()): World {
  return readJson<World>(join(dir, "world.json"), MISSING);
}

export function writeWorld(w: World, dir: string = stateDir()): void {
  mkdirSync(dir, { recursive: true });
  writeJsonAtomic(join(dir, "world.json"), w);
}

export function readKeys(dir: string = stateDir()): Keys {
  return readJson<Keys>(join(dir, "keys.json"), "keys.json がありません。先に setup を流してください");
}

/** keys.json は所有者だけが読み書きできる（0600） */
export function writeKeys(k: Keys, dir: string = stateDir()): void {
  mkdirSync(dir, { recursive: true });
  writeJsonAtomic(join(dir, "keys.json"), k, 0o600);
}
