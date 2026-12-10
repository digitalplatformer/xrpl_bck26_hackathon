import { expect, it } from "vitest";
import { KEY, isKeyOf } from "./keys.ts";

// 鍵の文字列は codes/.state/setup-state.json の記録と同じでなければならない（流し直しで済んだ手順を飛ばすため）
it("記録の鍵の文字列は前と同じ", () => {
  expect(KEY.wallet("donor")).toBe("wallet:donor");
  expect(KEY.fund("issuer")).toBe("fund:issuer");
  expect(KEY.trust("suppliers.W01")).toBe("trust:suppliers.W01");
  expect(KEY.rlusd("ownFunds")).toBe("rlusd:ownFunds");
  expect(KEY.mptCity).toBe("mpt:city");
  expect(KEY.mptFund).toBe("mpt:fund");
  expect(KEY.authHold("city", "shelters.S01.benefit")).toBe("authHold:city:shelters.S01.benefit");
  expect(KEY.auth("fund", "fundReceiver")).toBe("auth:fund:fundReceiver");
  expect(KEY.role("shelters.S01")).toBe("role:shelters.S01");
  expect(KEY.roleAccept("suppliers.W02")).toBe("roleAccept:suppliers.W02");
  expect(KEY.delegate("issuer", "shelters.S01.reception")).toBe("delegate:issuer->shelters.S01.reception");
  expect(KEY.refill("shelters.S03.benefit")).toBe("refill:shelters.S03.benefit");
  expect(KEY.donationBatch("DN-001")).toBe("donation-batch:DN-001");
  expect(KEY.donation("DN-002")).toBe("donation:DN-002");
});

it("isKeyOf：鍵がその種類か", () => {
  expect(isKeyOf(KEY.fund, "fund:issuer")).toBe(true);
  expect(isKeyOf(KEY.rlusd, "rlusd:donor")).toBe(true);
  expect(isKeyOf(KEY.fund, "refill:shelters.S01.benefit")).toBe(false);
  expect(isKeyOf(KEY.rlusd, "trust:donor")).toBe(false);
});
