import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readKeys, readWorld, stateDir, writeKeys, writeWorld } from "./io.ts";
import { CITIZEN_IDS, DEMO, DONATION_MEMO, ITEMS, MULTIPLIERS, RLUSD, SHELTERS, SUPPLIERS } from "./constants.ts";
import { worldFixture as fixture } from "./fixtures/world.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bck2026-config-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("io", () => {
  it("world を書いて読むと同じ", () => {
    writeWorld(fixture, dir);
    expect(readWorld(dir)).toEqual(fixture);
  });

  it("keys を書いて読むと同じ", () => {
    const keys = { donor: "sEdTEST1", "shelters.S01.reception": "sEdTEST2" };
    writeKeys(keys, dir);
    expect(readKeys(dir)).toEqual(keys);
  });

  it("keys.json は 0600", () => {
    writeKeys({ donor: "sEdTEST1" }, dir);
    expect(statSync(join(dir, "keys.json")).mode & 0o777).toBe(0o600);
  });

  it("tmp に書いて rename する（前回の tmp が残っていても、tmp は残らず keys.json は 0600）", () => {
    writeFileSync(join(dir, "keys.json.tmp"), "古い", { mode: 0o644 });
    writeFileSync(join(dir, "world.json.tmp"), "古い", { mode: 0o644 });
    writeKeys({ donor: "sEdTEST1" }, dir);
    writeWorld(fixture, dir);
    expect(existsSync(join(dir, "keys.json.tmp"))).toBe(false);
    expect(existsSync(join(dir, "world.json.tmp"))).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(["keys.json", "world.json"]);
    expect(statSync(join(dir, "keys.json")).mode & 0o777).toBe(0o600);
    expect(readKeys(dir)).toEqual({ donor: "sEdTEST1" });
  });

  it("JSON が壊れていれば、パスと「壊れています」を含む例外", () => {
    writeFileSync(join(dir, "world.json"), "{");
    writeFileSync(join(dir, "keys.json"), "");
    expect(() => readWorld(dir)).toThrow(/world\.json が壊れています/);
    expect(() => readWorld(dir)).toThrow(dir);
    expect(() => readKeys(dir)).toThrow(/keys\.json が壊れています/);
  });

  it("world.json がないと案内つきで例外", () => expect(() => readWorld(dir)).toThrow(/先に setup/));

  it("ないディレクトリにも書ける", () => {
    const sub = join(dir, "nested", ".state");
    writeWorld(fixture, sub);
    expect(readWorld(sub)).toEqual(fixture);
  });

  it("stateDir は codes/.state", () => expect(stateDir()).toMatch(/[/\\]codes[/\\]\.state$/));
});

describe("fixtures/world.ts", () => {
  it("定数とそろっている", () => {
    expect(fixture.shelters).toEqual(SHELTERS);
    expect(fixture.suppliers).toEqual(SUPPLIERS);
    expect(fixture.items).toEqual(ITEMS);
    expect(fixture.multipliers).toEqual(MULTIPLIERS);
    expect(fixture.rlusd).toEqual(RLUSD);
    expect(Object.keys(fixture.accounts.citizens)).toEqual([...CITIZEN_IDS]);
  });

  it("setup が書く形にそろっている（寄付 ID、倍率、内側のハッシュ、基金分の使途と割引率）", () => {
    expect(fixture.donations.map((d) => d.id)).toEqual(["DN-001", "DN-002"]);
    expect(fixture.donations.every((d) => d.innerHashes.rlusd && d.innerHashes.fundMpt)).toBe(true);
    expect(fixture.demo.amountScale).toBe(1);
    expect(fixture.demo.ownFundsRlusd).toBe(DEMO.ownFundsRlusd);
    expect(fixture.donations.every((d) => d.rlusd === DEMO.donationRlusd && d.fundMpt === DEMO.donationFundMpt)).toBe(true);
    expect(fixture.mpt.fund.metadata.additional_info).toMatchObject({ purpose: DONATION_MEMO.purpose, discount_rate: DONATION_MEMO.discountRate });
  });
});
