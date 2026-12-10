import { CITIZEN_IDS, SHELTERS, SUPPLIERS, type ShelterId, type SupplierId } from "@bck2026/config";

/**
 * 配る XRP（リザーブ：reserve_base 1 XRP、reserve_inc 0.2 XRP に手数料の余裕を足した額）。
 * - 発行用：MPTokenIssuance 2、Credential 5、委任 3 などで所有物が多い
 * - 避難所：受付端末への委任と、受付の Batch の外側の手数料
 * - 市民：1 + 0.2 ×（MPToken 1 + Credential 2 + 委任 2）= 2
 * - その他：1 + 0.2 × 数個（トラストライン、MPToken、Credential、委任）に手数料の余裕
 */
export const XRP_PER_ROLE = { issuer: 10, shelter: 4, citizen: 2, other: 3 } as const;

/** setup で作るアカウントの鍵の名前（World.accounts のパス）と配る XRP。ローカルフォーセットは含めない */
export function accountPlan(): { key: string; xrp: number }[] {
  const plan: { key: string; xrp: number }[] = [
    { key: "donor", xrp: XRP_PER_ROLE.other },
    { key: "issuer", xrp: XRP_PER_ROLE.issuer },
    { key: "ownFunds", xrp: XRP_PER_ROLE.other },
    { key: "fundReceiver", xrp: XRP_PER_ROLE.other },
    { key: "keeper", xrp: XRP_PER_ROLE.other },
    { key: "idBridge", xrp: XRP_PER_ROLE.other },
    { key: "damageOracle", xrp: XRP_PER_ROLE.other },
  ];
  for (const id of Object.keys(SHELTERS) as ShelterId[]) {
    plan.push(
      { key: `shelters.${id}.shelter`, xrp: XRP_PER_ROLE.shelter },
      { key: `shelters.${id}.reception`, xrp: XRP_PER_ROLE.other },
      { key: `shelters.${id}.benefit`, xrp: XRP_PER_ROLE.other },
    );
  }
  for (const id of Object.keys(SUPPLIERS) as SupplierId[]) {
    plan.push({ key: `suppliers.${id}`, xrp: XRP_PER_ROLE.other });
  }
  for (const id of CITIZEN_IDS) {
    plan.push({ key: `citizens.${id}`, xrp: XRP_PER_ROLE.citizen });
  }
  return plan;
}
