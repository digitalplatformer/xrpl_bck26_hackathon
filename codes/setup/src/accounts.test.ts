import { expect, it } from "vitest";
import { accountPlan } from "./accounts.ts";

it("24件で、鍵の名前に重複がない", () => {
  const plan = accountPlan();
  expect(plan).toHaveLength(24);
  expect(new Set(plan.map((a) => a.key)).size).toBe(24);
  expect(plan.some((a) => a.key === "faucet")).toBe(false);
});

it("役割ごとの XRP", () => {
  const plan = accountPlan();
  const xrp = Object.fromEntries(plan.map((a) => [a.key, a.xrp]));
  expect(xrp.issuer).toBe(10);
  expect(plan.filter((a) => a.key.startsWith("citizens.")).every((a) => a.xrp === 2)).toBe(true);
  expect(plan.filter((a) => a.key.endsWith(".shelter")).map((a) => a.xrp)).toEqual([4, 4, 4]);
  for (const k of ["donor", "ownFunds", "fundReceiver", "keeper", "idBridge", "damageOracle", "shelters.S01.reception", "shelters.S02.benefit", "suppliers.W01", "suppliers.W02"]) {
    expect(xrp[k], k).toBe(3);
  }
  expect(plan.reduce((s, a) => s + a.xrp, 0)).toBe(76);
});
