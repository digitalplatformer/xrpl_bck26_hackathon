import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadWorld } from "./world.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bck2026-api-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("loadWorld", () => {
  it("world.json があれば読み、発行用のアドレスを伝える", () => {
    writeFileSync(join(dir, "world.json"), JSON.stringify({ accounts: { issuer: "rISSUER" } }));
    const r = loadWorld(dir);
    expect(r.world?.accounts.issuer).toBe("rISSUER");
    expect(r.message).toBe("台帳の設定を読みました（発行用 rISSUER）");
  });

  it("world.json がなければ world なしで案内を返す", () => {
    const r = loadWorld(dir);
    expect(r.world).toBeUndefined();
    expect(r.message).toBe("world.json がありません（setup の前は台帳を使う API は動きません）");
  });

  it("world.json が壊れていても例外にせず、理由を返す", () => {
    writeFileSync(join(dir, "world.json"), "{ 壊れた");
    const r = loadWorld(dir);
    expect(r.world).toBeUndefined();
    expect(r.message).toMatch(/^world\.json を読めませんでした（.+）$/);
  });
});
