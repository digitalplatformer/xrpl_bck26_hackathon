import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Donation, MptMetadata } from "@bck2026/config";
import { Wallet } from "xrpl";
import { afterEach, beforeEach, expect, it } from "vitest";
import { accountPlan } from "./accounts.ts";
import { KEY } from "./keys.ts";
import { Progress } from "./progress.ts";
import { buildWorld } from "./world-builder.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bck2026-world-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const receptionAt = new Date("2026-12-10T06:00:00.000Z");
const now = new Date("2026-12-10T05:30:00.000Z");

const meta = (ticker: string): MptMetadata => ({
  ticker,
  name: ticker,
  issuer_name: "市町村",
  asset_class: "other",
  additional_info: { donor: "市町村", expires_at: "2026-12-10T06:12:00.000Z" },
});

async function setupProgress(): Promise<{ progress: Progress; wallets: Record<string, Wallet> }> {
  const progress = Progress.load(dir);
  progress.init({ receptionAt: receptionAt.toISOString(), amountScale: 0.01 });
  await progress.once(KEY.mptCity, async () => ({ value: "CITYID", hash: "H-CITY" }));
  await progress.once(KEY.mptFund, async () => ({ value: "FUNDID", hash: "H-FUND" }));
  const d1: Donation = { id: "DN-001", rlusd: 0.2, fundMpt: 0.1, hash: "H1", innerHashes: { rlusd: "H2", fundMpt: "H3" } };
  const d2: Donation = { id: "DN-002", rlusd: 0.2, fundMpt: 0.1, hash: "H4", innerHashes: { rlusd: "H5", fundMpt: "H6" } };
  await progress.once(KEY.donation("DN-001"), async () => ({ value: d1 }));
  await progress.once(KEY.donation("DN-002"), async () => ({ value: d2 }));
  const wallets = Object.fromEntries(accountPlan().map((a) => [a.key, Wallet.generate()]));
  return { progress, wallets };
}

const extra = {
  faucet: "rFaucet",
  network: "wss://example.invalid",
  mptMetadata: { city: meta("CITY"), fund: meta("FUND") },
};

it("progress の値から World を組む", async () => {
  const { progress, wallets } = await setupProgress();
  const w = buildWorld(progress, wallets, receptionAt, now, extra);
  expect(w.shelters.S01.damageClass).toBe("large");
  expect(w.deadlines.fundRedeemDeadline).toBe("2026-12-10T06:08:00.000Z");
  expect(w.donations[0]).toEqual({ id: "DN-001", rlusd: 0.2, fundMpt: 0.1, hash: "H1", innerHashes: { rlusd: "H2", fundMpt: "H3" } });
  expect(w.donations.map((d) => d.id)).toEqual(["DN-001", "DN-002"]);
  expect(w.mpt.city.issuanceId).toBe("CITYID");
  expect(w.mpt.fund.issuanceId).toBe("FUNDID");
  expect(w.mpt.fund.metadata.ticker).toBe("FUND");
  expect(w.createdAt).toBe(now.toISOString());
  expect(w.receptionAt).toBe(receptionAt.toISOString());
  expect(w.network).toBe("wss://example.invalid");
});

it("アドレスは wallets から", async () => {
  const { progress, wallets } = await setupProgress();
  const w = buildWorld(progress, wallets, receptionAt, now, extra);
  expect(w.accounts.faucet).toBe("rFaucet");
  expect(w.accounts.issuer).toBe(wallets.issuer.address);
  expect(w.accounts.shelters.S02.reception).toBe(wallets["shelters.S02.reception"].address);
  expect(w.accounts.suppliers.W01).toBe(wallets["suppliers.W01"].address);
  expect(w.accounts.citizens.C06).toBe(wallets["citizens.C06"].address);
  expect("oracle" in w).toBe(false);
});

it("demo は倍率を掛けた額と倍率", async () => {
  const { progress, wallets } = await setupProgress();
  const w = buildWorld(progress, wallets, receptionAt, now, extra);
  expect(w.demo).toEqual({ ownFundsRlusd: 0.6, refillUsd: { S01: 0.2, S02: 0.05, S03: 0.05 }, dailyBenefitUsd: 0.01, amountScale: 0.01 });
});

it("足りない鍵があれば例外", async () => {
  const { progress, wallets } = await setupProgress();
  delete wallets["citizens.C03"];
  expect(() => buildWorld(progress, wallets, receptionAt, now, extra)).toThrow(/citizens\.C03/);
});
