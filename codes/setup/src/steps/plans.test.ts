import { expect, it } from "vitest";
import { MPT_FLAGS } from "@bck2026/xrpl-kit";
import { RLUSD_HOLDERS, rlusdTransfers } from "./02-rlusd.ts";
import { CITY_MPT_FLAGS, FUND_MPT_FLAGS, cityMptMetadata, fundMptMetadata } from "./03-mpt.ts";
import { mptHolderPlan } from "./04-authorize.ts";
import { rolePlan } from "./05-roles.ts";
import { demoAmounts } from "../args.ts";
import { computeDeadlines } from "../deadlines.ts";

const receptionAt = new Date("2026-12-10T01:00:00.000Z");

it("RLUSD のトラストラインを張るのは寄付用・自主財源用・基金の受け取り用・事業者2つ", () => {
  expect(RLUSD_HOLDERS).toEqual(["donor", "ownFunds", "fundReceiver", "suppliers.W01", "suppliers.W02"]);
});

it("RLUSD の配り方：自主財源用 60・寄付用 40（倍率 0.01 で 0.6・0.4）", () => {
  expect(rlusdTransfers(demoAmounts(1))).toEqual([
    { key: "ownFunds", amount: 60 },
    { key: "donor", amount: 40 },
  ]);
  expect(rlusdTransfers(demoAmounts(0.01))).toEqual([
    { key: "ownFunds", amount: 0.6 },
    { key: "donor", amount: 0.4 },
  ]);
});

it("MPT のフラグ：市分は CanEscrow・CanTransfer・RequireAuth・CanClawback、基金分は CanEscrow なし", () => {
  expect(CITY_MPT_FLAGS).toBe(MPT_FLAGS.CanEscrow | MPT_FLAGS.CanTransfer | MPT_FLAGS.RequireAuth | MPT_FLAGS.CanClawback);
  expect(FUND_MPT_FLAGS).toBe(MPT_FLAGS.CanTransfer | MPT_FLAGS.RequireAuth | MPT_FLAGS.CanClawback);
  expect(CITY_MPT_FLAGS).toBe(0x6c);
  expect(FUND_MPT_FLAGS).toBe(0x64);
});

it("市分MPT のメタデータ：ticker CITY、donor 市町村、condition location、期限は市分の換金の締め切り", () => {
  const d = computeDeadlines(receptionAt);
  const m = cityMptMetadata(d);
  expect(m.ticker).toBe("CITY");
  expect(m.asset_class).toBe("other");
  expect(m.additional_info).toEqual({ donor: "市町村", condition: "location", expires_at: "2026-12-10T01:12:00.000Z" });
  expect(Buffer.byteLength(JSON.stringify(m))).toBeLessThanOrEqual(1024);
});

it("基金分MPT のメタデータ：ticker FUND、donor 子ども基金、purpose diaper、割引率 50、期限は基金分の換金の締め切り", () => {
  const d = computeDeadlines(receptionAt);
  const m = fundMptMetadata(d);
  expect(m.ticker).toBe("FUND");
  expect(m.additional_info).toEqual({ donor: "子ども基金", purpose: "diaper", discount_rate: 50, expires_at: "2026-12-10T01:08:00.000Z" });
  expect(Buffer.byteLength(JSON.stringify(m))).toBeLessThanOrEqual(1024);
});

it("保有の許可：市分は給付用3・避難所3・事業者2、基金分は基金の受け取り用・避難所3・事業者2", () => {
  const plan = mptHolderPlan();
  expect(plan.filter((p) => p.mpt === "city").map((p) => p.holder)).toEqual([
    "shelters.S01.benefit",
    "shelters.S02.benefit",
    "shelters.S03.benefit",
    "shelters.S01.shelter",
    "shelters.S02.shelter",
    "shelters.S03.shelter",
    "suppliers.W01",
    "suppliers.W02",
  ]);
  expect(plan.filter((p) => p.mpt === "fund").map((p) => p.holder)).toEqual([
    "fundReceiver",
    "shelters.S01.shelter",
    "shelters.S02.shelter",
    "shelters.S03.shelter",
    "suppliers.W01",
    "suppliers.W02",
  ]);
  expect(plan).toHaveLength(14);
});

it("役割の証明：避難所 Sn に ROLE:SHELTER:Sn（URI に地区）、事業者に ROLE:SUPPLIER:Wn", () => {
  expect(rolePlan()).toEqual([
    { target: "shelters.S01", holder: "shelters.S01.shelter", type: "ROLE:SHELTER:S01", uri: "district:Z01" },
    { target: "shelters.S02", holder: "shelters.S02.shelter", type: "ROLE:SHELTER:S02", uri: "district:Z02" },
    { target: "shelters.S03", holder: "shelters.S03.shelter", type: "ROLE:SHELTER:S03", uri: "district:Z03" },
    { target: "suppliers.W01", holder: "suppliers.W01", type: "ROLE:SUPPLIER:W01" },
    { target: "suppliers.W02", holder: "suppliers.W02", type: "ROLE:SUPPLIER:W02" },
  ]);
});
