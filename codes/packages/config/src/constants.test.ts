import { describe, expect, it } from "vitest";
import { DELEGATED_TX_TYPES, DONATION_MEMO, ROLE_CREDENTIAL, donationMemoFields } from "./constants.ts";

describe("API と setup の取り決め", () => {
  it("役割の証明：CredentialType は ROLE:SHELTER:<id>・ROLE:SUPPLIER:<id>、URI は district:<地区>", () => {
    expect(ROLE_CREDENTIAL.shelterType("S01")).toBe("ROLE:SHELTER:S01");
    expect(ROLE_CREDENTIAL.supplierType("W02")).toBe("ROLE:SUPPLIER:W02");
    expect(ROLE_CREDENTIAL.districtUri("Z03")).toBe("district:Z03");
  });

  it("寄付の Memo：キーは donation_id・purpose・discount_rate、使途 diaper、割引率 50", () => {
    expect(DONATION_MEMO).toEqual({ purpose: "diaper", discountRate: 50 });
    expect(donationMemoFields("DN-001")).toEqual({ donation_id: "DN-001", purpose: "diaper", discount_rate: 50 });
  });

  it("委任する取引の種類：発行用→受付端末、給付用→受付端末", () => {
    expect(DELEGATED_TX_TYPES.issuerToReception).toEqual(["CredentialCreate", "CredentialDelete", "MPTokenAuthorize"]);
    expect(DELEGATED_TX_TYPES.benefitToReception).toEqual(["EscrowCreate"]);
  });
});
