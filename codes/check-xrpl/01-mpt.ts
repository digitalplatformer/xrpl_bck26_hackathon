/**
 * 01 MPT（10-xrpl-features.md の 1、09-testnet-checks.md の M-1〜M-11）
 *
 * 給付MPTを市町村が発行し、許可した人だけが持てる、という前提を確かめる。
 *
 * 1. 給付MPTと同じ設定（CanEscrow・CanTransfer・RequireAuth・CanClawback、AssetScale 2、上限、メタデータ）で発行できるか（M-1）
 * 2. メタデータの上限が1024バイトか（M-2）
 * 3. 保有には本人の申し込みが先に要るか、申し込み→許可の2段で持てるか（M-3・M-4）
 * 4. 発行と送付で OutstandingAmount が増えるか（M-6）
 * 5. 許可のない人（市民・別の市町村の避難所）には送れないか（M-5・M-7）
 * 6. 発行者に送り返すと OutstandingAmount が減るか（M-8）
 * 7. RequireAuth と併用して Clawback できるか（M-9）
 * 8. 許可を取り消すと送れなくなるか（M-10）
 * 9. 発行上限（MaximumAmount）を超えて出せないか（M-11）
 *
 * 使うアカウント（毎回新しく作る）：MI 発行用、MB 給付用、SU 事業者、C1 市民、C2 未許可の市民、SH2 別の市町村の避難所
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx 01-mpt.ts
 */
import { MPT, authorizeMpt, checkAmendments, createMpt, hex, mpt, mptBalance, mptIssuance, newAccounts, noteAccounts, run, send, tfMPTUnauthorize } from './lib.ts';

await run(import.meta.url, async (client, ck) => {
  await checkAmendments(client, ck, ['MPTokensV1']);

  const a = await newAccounts(client, { MI: 15, MB: 5, SU: 5, C1: 5, C2: 5, SH2: 5 });
  noteAccounts(ck, a);
  const { MI, MB, SU, C1, C2, SH2 } = a;

  // M-1 発行
  const metadata = JSON.stringify({ donor: 'pref', cond: 'RES:MID|HIGH', exp: 'T2pref' });
  const { id, r: created } = await createMpt(client, MI, { MaximumAmount: '1000', MPTokenMetadata: hex(metadata) });
  ck.tx('M-1', '給付MPTを発行できる', 'success', created);
  if (!id) throw new Error('MPT の発行に失敗したので以降を中止します');
  const iss = await mptIssuance(client, id);
  const want = MPT.CanEscrow | MPT.CanTransfer | MPT.RequireAuth | MPT.CanClawback;
  ck.assert('M-1', 'フラグ・AssetScale・上限が設定どおり', (iss.Flags & want) === want && iss.AssetScale === 2 && iss.MaximumAmount === '1000',
    `Flags 0x${iss.Flags.toString(16)} ／ AssetScale ${iss.AssetScale} ／ MaximumAmount ${iss.MaximumAmount}`);

  // M-2 メタデータの上限
  ck.tx('M-2', 'メタデータ 1024 バイトは通る', 'success', (await createMpt(client, MI, { MPTokenMetadata: 'AB'.repeat(1024) })).r);
  ck.tx('M-2', 'メタデータ 1025 バイトは拒否', 'reject', (await createMpt(client, MI, { MPTokenMetadata: 'AB'.repeat(1025) })).r);

  // M-3 申し込み前の許可
  ck.tx('M-3', '申し込み前に発行者が許可を出せない', 'reject',
    await send(client, MI, { TransactionType: 'MPTokenAuthorize', Account: MI.address, MPTokenIssuanceID: id, Holder: C1.address }));

  // M-4 申し込み→許可
  ck.tx('M-4', '市民の申し込み', 'success', await send(client, C1, { TransactionType: 'MPTokenAuthorize', Account: C1.address, MPTokenIssuanceID: id }));
  ck.tx('M-4', '発行者の許可', 'success',
    await send(client, MI, { TransactionType: 'MPTokenAuthorize', Account: MI.address, MPTokenIssuanceID: id, Holder: C1.address }));
  await authorizeMpt(client, MI, id, MB);
  await authorizeMpt(client, MI, id, SU);
  // C2・SH2 は申し込みだけして、許可は出さない
  await send(client, C2, { TransactionType: 'MPTokenAuthorize', Account: C2.address, MPTokenIssuanceID: id });
  await send(client, SH2, { TransactionType: 'MPTokenAuthorize', Account: SH2.address, MPTokenIssuanceID: id });

  // M-6 発行と送付
  const out0 = Number((await mptIssuance(client, id)).OutstandingAmount ?? 0);
  ck.tx('M-6', '発行用 → 給付用（発行）', 'success', await send(client, MI, { TransactionType: 'Payment', Account: MI.address, Destination: MB.address, Amount: mpt(id, 500) }));
  ck.tx('M-6', '給付用 → 市民', 'success', await send(client, MB, { TransactionType: 'Payment', Account: MB.address, Destination: C1.address, Amount: mpt(id, 100) }));
  const out1 = Number((await mptIssuance(client, id)).OutstandingAmount ?? 0);
  ck.assert('M-6', 'OutstandingAmount が 500 増える', out1 - out0 === 500, `${out0} → ${out1}`);

  // M-5・M-7 許可のない相手
  ck.tx('M-5', '許可のない市民に送れない', { reject: 'tecNO_AUTH' },
    await send(client, MB, { TransactionType: 'Payment', Account: MB.address, Destination: C2.address, Amount: mpt(id, 10) }));
  ck.tx('M-7', '別の市町村の避難所に送れない', { reject: 'tecNO_AUTH' },
    await send(client, C1, { TransactionType: 'Payment', Account: C1.address, Destination: SH2.address, Amount: mpt(id, 10) }));

  // M-8 発行者に返す
  await send(client, C1, { TransactionType: 'Payment', Account: C1.address, Destination: SU.address, Amount: mpt(id, 30) });
  ck.tx('M-8', '事業者 → 発行用（返却）', 'success', await send(client, SU, { TransactionType: 'Payment', Account: SU.address, Destination: MI.address, Amount: mpt(id, 30) }));
  const out2 = Number((await mptIssuance(client, id)).OutstandingAmount ?? 0);
  ck.assert('M-8', 'OutstandingAmount が 30 減る', out1 - out2 === 30, `${out1} → ${out2}`);

  // M-9 回収
  const c1a = await mptBalance(client, id, C1.address);
  ck.tx('M-9', 'RequireAuth と併用して Clawback', 'success',
    await send(client, MI, { TransactionType: 'Clawback', Account: MI.address, Amount: mpt(id, 20), Holder: C1.address }));
  const c1b = await mptBalance(client, id, C1.address);
  ck.assert('M-9', '市民の残高が 20 減る', (c1a ?? 0) - (c1b ?? 0) === 20, `${c1a} → ${c1b}`);

  // M-10 許可の取り消し
  ck.tx('M-10', '発行者が許可を取り消せる', 'success',
    await send(client, MI, { TransactionType: 'MPTokenAuthorize', Account: MI.address, MPTokenIssuanceID: id, Holder: C1.address, Flags: tfMPTUnauthorize }));
  ck.tx('M-10', '取り消し後は送れない', 'reject',
    await send(client, MB, { TransactionType: 'Payment', Account: MB.address, Destination: C1.address, Amount: mpt(id, 10) }));

  // M-11 発行上限（MaximumAmount 1000）
  const out3 = Number((await mptIssuance(client, id)).OutstandingAmount ?? 0);
  ck.tx('M-11', `上限を超える発行は拒否（発行済み ${out3}、上限 1000 に対して ${1001 - out3}）`, 'reject',
    await send(client, MI, { TransactionType: 'Payment', Account: MI.address, Destination: MB.address, Amount: mpt(id, 1001 - out3) }));
});
