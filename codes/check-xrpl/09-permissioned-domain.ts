/**
 * 09 Permissioned Domains（10-xrpl-features.md の 9、09-testnet-checks.md の PD-1〜PD-3）
 *
 * 任意の項目。使えなくても設計は成り立つ。使えれば、受付から市町村側の MPTokenAuthorize を外し、
 * 「所在 Credential を持っている人だけが給付MPTを持てる」を台帳で強制できる（レビューC1）。
 *
 * 1. 市町村の所在 Credential を受け入れるドメインを作れるか（PD-1）
 * 2. MPT の発行にドメインを結び付けられるか。結び付けた場合、Credential を持つ市民には発行者の許可なしで送れるか（PD-2）
 * 3. Credential が期限切れになると、その市民には送れなくなるか（PD-3）
 *
 * 使うアカウント（毎回新しく作る）：MI 発行用、MB 給付用、C1 Credential を持つ市民、C2 持たない市民
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx 09-permissioned-domain.ts
 */
import { MPT, checkAmendments, createMpt, createdIndex, hex, ledgerTime, mpt, newAccounts, noteAccounts, run, send, waitUntil } from './lib.ts';

await run(import.meta.url, async (client, ck) => {
  await checkAmendments(client, ck, ['PermissionedDomains', 'MPTokensV1', 'Credentials']);

  const a = await newAccounts(client, { MI: 10, MB: 5, C1: 5, C2: 5 });
  noteAccounts(ck, a);
  const { MI, MB, C1, C2 } = a;
  const LOC = hex('FLOOD26:LOC:S07');

  // PD-1
  const pd = await send(client, MI, { TransactionType: 'PermissionedDomainSet', Account: MI.address, AcceptedCredentials: [{ Credential: { Issuer: MI.address, CredentialType: LOC } }] });
  ck.tx('PD-1', '所在 Credential を受け入れるドメインを作れる', 'success', pd);
  const domainId = createdIndex(pd.meta, 'PermissionedDomain');
  if (!domainId) return;

  // PD-2
  const { id, r } = await createMpt(client, MI, { DomainID: domainId, Flags: MPT.CanEscrow | MPT.CanTransfer | MPT.RequireAuth | MPT.CanClawback });
  ck.tx('PD-2', 'MPT の発行にドメインを結び付けられる', 'success', r);
  if (!id) return;

  const now = await ledgerTime(client);
  await send(client, MI, { TransactionType: 'CredentialCreate', Account: MI.address, Subject: C1.address, CredentialType: LOC, Expiration: now + 60 });
  await send(client, C1, { TransactionType: 'CredentialAccept', Account: C1.address, Issuer: MI.address, CredentialType: LOC });
  // 給付用は発行者が明示的に許可する。市民は申し込みだけ
  await send(client, MB, { TransactionType: 'MPTokenAuthorize', Account: MB.address, MPTokenIssuanceID: id });
  await send(client, MI, { TransactionType: 'MPTokenAuthorize', Account: MI.address, MPTokenIssuanceID: id, Holder: MB.address });
  await send(client, C1, { TransactionType: 'MPTokenAuthorize', Account: C1.address, MPTokenIssuanceID: id });
  await send(client, C2, { TransactionType: 'MPTokenAuthorize', Account: C2.address, MPTokenIssuanceID: id });
  await send(client, MI, { TransactionType: 'Payment', Account: MI.address, Destination: MB.address, Amount: mpt(id, 100) });

  ck.tx('PD-2', 'Credential を持つ市民には、発行者の許可なしで送れる', 'success',
    await send(client, MB, { TransactionType: 'Payment', Account: MB.address, Destination: C1.address, Amount: mpt(id, 10) }));
  ck.tx('PD-2', 'Credential を持たない市民には送れない', 'reject',
    await send(client, MB, { TransactionType: 'Payment', Account: MB.address, Destination: C2.address, Amount: mpt(id, 10) }));

  // PD-3
  await waitUntil(client, now + 60, '所在 Credential の Expiration');
  ck.tx('PD-3', 'Credential が期限切れになると送れない', 'reject',
    await send(client, MB, { TransactionType: 'Payment', Account: MB.address, Destination: C1.address, Amount: mpt(id, 10) }));
});
