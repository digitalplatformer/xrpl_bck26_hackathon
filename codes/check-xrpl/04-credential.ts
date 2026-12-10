/**
 * 04 Credential（10-xrpl-features.md の 4、09-testnet-checks.md の C-1〜C-6）
 *
 * 所在（市町村が発行）と居住・被害区分（IDブリッジが発行）を市民に持たせ、役割の証明にも使う、という前提を確かめる。
 *
 * 1. 発行して本人が受諾すると有効になり、account_objects で読めるか（C-1）
 * 2. 発行者の違う Credential（IDブリッジ発行）を、しばらくしてから受諾できるか（C-2）
 * 3. 発行者・宛先・種類が同じ Credential は重ねて作れないか（C-3）
 * 4. 発行者が取り消せるか（C-4）
 * 5. 期限前は第三者が消せず、期限切れは誰でも消せるか（C-5）
 * 6. 役割の証明（ROLE:ISSUER・ROLE:SHELTER・ROLE:SUPPLIER）を同じ仕組みで出せるか（C-6）
 *
 * 使うアカウント（毎回新しく作る）：P 県、MI 市町村の発行用、IB IDブリッジ、SH 避難所、SU 事業者、C1 市民、L ローカルフォーセット（第三者）
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx 04-credential.ts
 */
import { type Wallet } from 'xrpl';
import { checkAmendments, faucetWallet, hex, ledgerTime, lsfAccepted, newAccounts, noteAccounts, run, send, waitUntil } from './lib.ts';

await run(import.meta.url, async (client, ck) => {
  await checkAmendments(client, ck, ['Credentials']);

  const a = await newAccounts(client, { P: 5, MI: 5, IB: 5, SH: 5, SU: 5, C1: 5 });
  noteAccounts(ck, a);
  const { P, MI, IB, SH, SU, C1 } = a;
  const L = faucetWallet();

  const create = (issuer: Wallet, subject: Wallet, type: string, extra = {}) =>
    send(client, issuer, { TransactionType: 'CredentialCreate', Account: issuer.address, Subject: subject.address, CredentialType: hex(type), ...extra });
  const accept = (subject: Wallet, issuer: Wallet, type: string) =>
    send(client, subject, { TransactionType: 'CredentialAccept', Account: subject.address, Issuer: issuer.address, CredentialType: hex(type) });
  const del = (by: Wallet, issuer: Wallet, subject: Wallet, type: string) =>
    send(client, by, { TransactionType: 'CredentialDelete', Account: by.address, Issuer: issuer.address, Subject: subject.address, CredentialType: hex(type) });

  // C-1 所在
  const now = await ledgerTime(client);
  const loc = await create(MI, C1, 'FLOOD26:LOC:S07', { Expiration: now + 60 });
  ck.tx('C-1', '所在 Credential を発行', 'success', loc);
  ck.tx('C-1', '市民が受諾', 'success', await accept(C1, MI, 'FLOOD26:LOC:S07'));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const objs: any = await client.request({ command: 'account_objects', account: C1.address, type: 'credential', ledger_index: 'validated' });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const found = objs.result.account_objects.find((o: any) => o.Issuer === MI.address && o.CredentialType === hex('FLOOD26:LOC:S07'));
  ck.assert('C-1', 'account_objects で受諾済みとして読める', !!found && (found.Flags & lsfAccepted) !== 0, found ? `Flags 0x${found.Flags.toString(16)}` : '見つからない');

  // C-2 発行者の違う居住 Credential を後から受諾
  ck.tx('C-2', 'IDブリッジが居住 Credential を発行', 'success', await create(IB, C1, 'FLOOD26:RES:HIGH', { URI: hex('https://example.invalid/score') }));
  await waitUntil(client, (await ledgerTime(client)) + 10, '10秒後');
  ck.tx('C-2', 'しばらくしてから市民が受諾', 'success', await accept(C1, IB, 'FLOOD26:RES:HIGH'));

  // C-3 重複
  ck.tx('C-3', '同じ発行者・宛先・種類は重ねて作れない', { reject: 'tecDUPLICATE' }, await create(MI, C1, 'FLOOD26:LOC:S07'));

  // C-4 発行者による取り消し
  await create(MI, C1, 'FLOOD26:LOC:S08');
  ck.tx('C-4', '発行者が取り消せる', 'success', await del(MI, MI, C1, 'FLOOD26:LOC:S08'));

  // C-5 期限前は第三者が消せない／期限切れは誰でも消せる
  ck.tx('C-5', '期限前は第三者（L）が消せない', 'reject', await del(L, MI, C1, 'FLOOD26:LOC:S07'));
  await waitUntil(client, loc.tx?.Expiration as number, '所在 Credential の Expiration');
  ck.tx('C-5', '期限切れは第三者（L）が消せる', 'success', await del(L, MI, C1, 'FLOOD26:LOC:S07'));

  // C-6 役割の証明
  for (const [issuer, subject, type] of [[P, MI, 'ROLE:ISSUER'], [MI, SH, 'ROLE:SHELTER:S07'], [MI, SU, 'ROLE:SUPPLIER:W01']] as const) {
    const ok = ck.tx('C-6', `${type} を発行`, 'success', await create(issuer, subject, type));
    if (ok) ck.tx('C-6', `${type} を受諾`, 'success', await accept(subject, issuer, type));
  }
});
