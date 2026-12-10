/**
 * 05 Permission Delegation（委任）（10-xrpl-features.md の 5、09-testnet-checks.md の D-1〜D-7）
 *
 * 受付端末が市町村の名前で、避難所が市民の名前でトランザクションを送る、という前提を確かめる。
 *
 * 1. 発行用 → 受付端末に CredentialCreate・MPTokenAuthorize を委任し、受付端末が Account＝発行用 で送れるか。
 *    台帳に送った人（Delegate）が残るか（D-1）
 * 2. 給付用 → 受付端末に EscrowCreate を委任し、MPTのエスクローを作れるか（D-2）
 * 3. 委任していない種類（MPTokenIssuanceCreate）は送れないか（D-5）
 * 4. 市民 → 避難所に Payment を委任し、避難所が市民のMPTを自分宛てに送れるか（D-3）
 * 5. Payment の委任で XRP も任意の宛先に送れてしまうか（種類の単位でしか絞れないことの記録）（D-4）
 * 6. 委任を取り消せるのは委任した本人だけか（D-6）
 * 7. 市民 → アプリに CredentialAccept を委任し、アプリが受諾できるか（D-7）
 *
 * 使うアカウント（毎回新しく作る）：MI 発行用、MB 給付用、RT 受付端末、SH 避難所、APP 受益者アプリ、C1 市民、L ローカルフォーセット
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx 05-delegation.ts
 */
import { type Wallet } from 'xrpl';
import { authorizeMpt, checkAmendments, createMpt, faucetWallet, hex, ledgerEntry, ledgerTime, mpt, mptBalance, newAccounts, noteAccounts, run, send, xrpBalance } from './lib.ts';

await run(import.meta.url, async (client, ck) => {
  await checkAmendments(client, ck, ['PermissionDelegationV1_1', 'MPTokensV1', 'TokenEscrow', 'Credentials']);

  const a = await newAccounts(client, { MI: 5, MB: 5, RT: 5, SH: 5, APP: 5, C1: 5 });
  noteAccounts(ck, a);
  const { MI, MB, RT, SH, APP, C1 } = a;
  const L = faucetWallet();

  const delegate = (from: Wallet, to: Wallet, perms: string[]) =>
    send(client, from, { TransactionType: 'DelegateSet', Account: from.address, Authorize: to.address, Permissions: perms.map((p) => ({ Permission: { PermissionValue: p } })) });

  const { id } = await createMpt(client, MI);
  if (!id) throw new Error('MPT の発行に失敗しました');
  await authorizeMpt(client, MI, id, MB);
  await authorizeMpt(client, MI, id, SH);
  await send(client, MI, { TransactionType: 'Payment', Account: MI.address, Destination: MB.address, Amount: mpt(id, 1000) });

  // D-1
  ck.tx('D-1', '発行用 → 受付端末に CredentialCreate・MPTokenAuthorize を委任', 'success', await delegate(MI, RT, ['CredentialCreate', 'MPTokenAuthorize']));
  const cc = await send(client, RT, { TransactionType: 'CredentialCreate', Account: MI.address, Delegate: RT.address, Subject: C1.address, CredentialType: hex('FLOOD26:LOC:S07') });
  ck.tx('D-1', '受付端末が発行用の名前で CredentialCreate', 'success', cc);
  if (cc.hash) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const t: any = await client.request({ command: 'tx', transaction: cc.hash });
    const txj = t.result.tx_json ?? t.result;
    ck.assert('D-1', '台帳に Account＝発行用・Delegate＝受付端末 が残る', txj.Account === MI.address && txj.Delegate === RT.address, `Account ${txj.Account} ／ Delegate ${txj.Delegate}`);
  }
  await send(client, C1, { TransactionType: 'MPTokenAuthorize', Account: C1.address, MPTokenIssuanceID: id });
  ck.tx('D-1', '受付端末が発行用の名前で MPTokenAuthorize（保有の許可）', 'success',
    await send(client, RT, { TransactionType: 'MPTokenAuthorize', Account: MI.address, Delegate: RT.address, MPTokenIssuanceID: id, Holder: C1.address }));

  // D-2
  ck.tx('D-2', '給付用 → 受付端末に EscrowCreate を委任', 'success', await delegate(MB, RT, ['EscrowCreate']));
  const now = await ledgerTime(client);
  ck.tx('D-2', '受付端末が給付用の名前でMPTのエスクローを作る', 'success',
    await send(client, RT, { TransactionType: 'EscrowCreate', Account: MB.address, Delegate: RT.address, Destination: C1.address, Amount: mpt(id, 10), FinishAfter: now + 30, CancelAfter: now + 600 }));

  // D-5
  ck.tx('D-5', '委任していない種類は送れない', { reject: 'terNO_DELEGATE_PERMISSION' },
    await send(client, RT, { TransactionType: 'MPTokenIssuanceCreate', Account: MI.address, Delegate: RT.address, AssetScale: 2 }));

  // D-3
  await send(client, MB, { TransactionType: 'Payment', Account: MB.address, Destination: C1.address, Amount: mpt(id, 50) });
  ck.tx('D-3', '市民 → 避難所に Payment を委任', 'success', await delegate(C1, SH, ['Payment']));
  const sh0 = (await mptBalance(client, id, SH.address)) ?? 0;
  ck.tx('D-3', '避難所が市民の名前でMPTを自分宛てに送る', 'success',
    await send(client, SH, { TransactionType: 'Payment', Account: C1.address, Delegate: SH.address, Destination: SH.address, Amount: mpt(id, 20) }));
  const sh1 = (await mptBalance(client, id, SH.address)) ?? 0;
  ck.assert('D-3', '避難所に 20 入る', sh1 - sh0 === 20, `${sh0} → ${sh1}`);

  // D-4
  const lx0 = await xrpBalance(client, L.address);
  const d4 = await send(client, SH, { TransactionType: 'Payment', Account: C1.address, Delegate: SH.address, Destination: L.address, Amount: '1000000' });
  ck.record('D-4', '避難所が市民の名前で XRP 1 を任意の宛先（L）に送れたか', `${d4.code}（L の XRP ${lx0} → ${await xrpBalance(client, L.address)}）`, d4.hash);

  // D-6
  const d6a = await delegate(MI, SH, []);
  ck.record('D-6', '発行用が「自分→避難所」の空の委任を送った結果', d6a.code, d6a.hash);
  const still = await ledgerEntry(client, { delegate: { account: C1.address, authorize: SH.address } });
  ck.assert('D-6', '市民 → 避難所の委任は発行用からは消えない', !!still, still ? '残っている' : '消えた');
  ck.tx('D-6', '市民本人が空の Permissions で取り消せる', 'success', await delegate(C1, SH, []));
  const gone = await ledgerEntry(client, { delegate: { account: C1.address, authorize: SH.address } });
  ck.assert('D-6', '取り消し後は委任オブジェクトがない', !gone, gone ? '残っている' : 'なし');
  ck.tx('D-6', '取り消し後は避難所が送れない', 'reject',
    await send(client, SH, { TransactionType: 'Payment', Account: C1.address, Delegate: SH.address, Destination: SH.address, Amount: mpt(id, 5) }));

  // D-7
  ck.tx('D-7', '市民 → アプリに CredentialAccept を委任', 'success', await delegate(C1, APP, ['CredentialAccept']));
  ck.tx('D-7', 'アプリが市民の名前で受諾', 'success',
    await send(client, APP, { TransactionType: 'CredentialAccept', Account: C1.address, Delegate: APP.address, Issuer: MI.address, CredentialType: hex('FLOOD26:LOC:S07') }));
});
