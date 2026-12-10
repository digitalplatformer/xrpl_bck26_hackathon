import { ROLE_CREDENTIAL, SHELTERS, SUPPLIERS, type ShelterId, type SupplierId } from "@bck2026/config";
import { acceptCredential, createCredential } from "@bck2026/xrpl-kit";
import type { Step } from "../context.ts";
import { KEY } from "../keys.ts";
import { txHash, walletOf } from "./wallet.ts";

/** 役割の証明の一覧。target は記録の鍵の名前（`role:<target>`）、holder は受け手の鍵の名前 */
export function rolePlan(): { target: string; holder: string; type: string; uri?: string }[] {
  return [
    ...(Object.keys(SHELTERS) as ShelterId[]).map((id) => ({
      target: `shelters.${id}`,
      holder: `shelters.${id}.shelter`,
      type: ROLE_CREDENTIAL.shelterType(id),
      uri: ROLE_CREDENTIAL.districtUri(SHELTERS[id].district),
    })),
    ...(Object.keys(SUPPLIERS) as SupplierId[]).map((id) => ({ target: `suppliers.${id}`, holder: `suppliers.${id}`, type: ROLE_CREDENTIAL.supplierType(id) })),
  ];
}

/**
 * 手順5：役割の証明。発行用が CredentialCreate（`role:<target>`）、受け手が CredentialAccept（`roleAccept:<target>`）。
 * 受諾で Credential が有効になり、所有者のリザーブが発行用から受け手に移る。
 */
export const issueRoles: Step = async (ctx) => {
  const { client, progress } = ctx;
  const issuer = walletOf(ctx, "issuer");
  for (const { target, holder, type, uri } of rolePlan()) {
    const w = walletOf(ctx, holder);
    await progress.onceTx(
      KEY.role(target),
      client,
      async (onSigned) => {
        const r = await createCredential(client, issuer, w.address, type, uri, { onSigned });
        ctx.log("手順5", `発行用が ${holder} に ${type} を作った`, r.hash);
        return { value: txHash(r), hash: txHash(r) };
      },
      (o) => txHash(o),
    );
    await progress.onceTx(
      KEY.roleAccept(target),
      client,
      async (onSigned) => {
        const r = await acceptCredential(client, w, issuer.address, type, { onSigned });
        ctx.log("手順5", `${holder} が ${type} を受諾した`, r.hash);
        return { value: txHash(r), hash: txHash(r) };
      },
      (o) => txHash(o),
    );
  }
};
