/**
 * 06 Batch（10-xrpl-features.md の 6、09-testnet-checks.md の B-1〜B-9）
 *
 * 受付・注文・交換・換金を、それぞれ1件の Batch にまとめる、という前提を確かめる。
 *
 * 1. 複数アカウントの内側を BatchSigners の署名で1件にまとめられるか（受付①：保有の申し込みと許可）（B-1）
 * 2. 内側で委任（Delegate）を使えるか（受付端末が発行用の名前で許可を出す）（B-2）
 * 3. 受付②の内側8件（所在 Credential の発行、受諾×2、給付エスクロー×5）が通るか（B-3）
 * 4. 内側9件は拒否されるか（B-4）
 * 5. 全部か無しか：1件が失敗すると何も残らないか（B-5）
 * 6. 注文：同じ Batch の中で、EscrowFinish で入ったMPTを後ろの Payment（委任）で使えるか（B-6）
 * 7. 交換：給付MPT ⇄ 物資MPT を避難所と事業者で送り合えるか（B-7）
 * 8. 換金：4アカウントの Batch で、CheckCash で入った RLUSD を同じ Batch で払えるか（B-8）
 * 9. 手数料を記録する（B-9）
 *
 * RLUSD は L から 0.6 だけ使い、最後に残りを L に戻す。NO_RLUSD=1 を付けると B-8 を飛ばし RLUSD を使わない。全体で2〜3分かかる。
 * 使うアカウント（毎回新しく作る）：MI 発行用、MB 給付用、MR 受け取り用、MO 自主財源用、RT 受付端末、SH 避難所、
 *   SU 事業者、P 県、IB IDブリッジ、C1 市民、C2 市民（B-5 用）、L ローカルフォーセット
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx 06-batch.ts
 */
import { type Wallet } from 'xrpl';
import {
  type BatchOutcome, type Checker, type Tx,
  MPT, authorizeMpt, checkAmendments, createMpt, createdIndex, faucetWallet, hex, ledgerEntry, ledgerTime, mpt, mptBalance,
  newAccounts, noteAccounts, returnRlusd, rlusd, rlusdBalance, run, send, sendBatch, trustRlusd, waitUntil,
} from './lib.ts';

/** Batch の外側と内側の結果を記録する */
function recordBatch(ck: Checker, id: string, title: string, r: BatchOutcome, expectAll = true): boolean {
  const ok = ck.tx(id, title, 'success', r);
  const lines = r.inner.map((x, i) => `${i + 1}.${x.type}${x.delegate ? '(委任)' : ''}=${x.code}`).join(' ');
  if (expectAll) ck.assert(id, `${title}：内側がすべて成功`, r.inner.length > 0 && r.inner.every((x) => x.code === 'tesSUCCESS'), lines || '内側なし');
  return ok;
}

await run(import.meta.url, async (client, ck) => {
  await checkAmendments(client, ck, ['BatchV1_1', 'fixBatchV1_2', 'PermissionDelegationV1_1', 'MPTokensV1', 'TokenEscrow', 'Credentials']);

  const a = await newAccounts(client, { MI: 10, MB: 10, MR: 5, MO: 5, RT: 5, SH: 5, SU: 10, P: 5, IB: 5, C1: 5, C2: 5 });
  noteAccounts(ck, a);
  const { MI, MB, MR, MO, RT, SH, SU, P, IB, C1, C2 } = a;
  const L = faucetWallet();

  const delegate = (from: Wallet, to: Wallet, perms: string[]) =>
    send(client, from, { TransactionType: 'DelegateSet', Account: from.address, Authorize: to.address, Permissions: perms.map((p) => ({ Permission: { PermissionValue: p } })) });

  // 準備：県分・市分の給付MPT、給付用・避難所・事業者の保有の許可、委任、居住 Credential
  const pref = (await createMpt(client, MI)).id;
  const muni = (await createMpt(client, MI)).id;
  if (!pref || !muni) throw new Error('MPT の発行に失敗しました');
  for (const id of [pref, muni]) {
    for (const w of [MB, SH, SU]) await authorizeMpt(client, MI, id, w);
    await send(client, MI, { TransactionType: 'Payment', Account: MI.address, Destination: MB.address, Amount: mpt(id, 1000) });
  }
  await delegate(MI, RT, ['CredentialCreate', 'MPTokenAuthorize']);
  await delegate(MB, RT, ['EscrowCreate']);
  await send(client, IB, { TransactionType: 'CredentialCreate', Account: IB.address, Subject: C1.address, CredentialType: hex('FLOOD26:RES:HIGH') });

  // B-1 受付①（委任なし）：外側 MI、内側 C1 の申し込みと MI の許可
  recordBatch(ck, 'B-1', '保有の申し込みと許可を1件で（共同署名 C1）', await sendBatch(client, MI, [
    { TransactionType: 'MPTokenAuthorize', Account: C1.address, MPTokenIssuanceID: pref },
    { TransactionType: 'MPTokenAuthorize', Account: MI.address, MPTokenIssuanceID: pref, Holder: C1.address },
  ], [C1]));

  // B-2 内側で委任：外側 RT、MI の許可は Delegate＝RT
  recordBatch(ck, 'B-2', '内側の許可を受付端末が委任で送る（外側 RT）', await sendBatch(client, RT, [
    { TransactionType: 'MPTokenAuthorize', Account: C1.address, MPTokenIssuanceID: muni },
    { TransactionType: 'MPTokenAuthorize', Account: MI.address, Delegate: RT.address, MPTokenIssuanceID: muni, Holder: C1.address },
  ], [C1]));

  // B-3 受付②（内側8件）
  const now = await ledgerTime(client);
  const esc = (id: string, value: number): Tx => ({
    TransactionType: 'EscrowCreate', Account: MB.address, Delegate: RT.address, Destination: C1.address,
    Amount: mpt(id, value), FinishAfter: now + 30, CancelAfter: now + 1200,
  });
  const b3 = await sendBatch(client, RT, [
    { TransactionType: 'CredentialCreate', Account: MI.address, Delegate: RT.address, Subject: C1.address, CredentialType: hex('FLOOD26:LOC:S07'), Expiration: now + 1200 },
    { TransactionType: 'CredentialAccept', Account: C1.address, Issuer: MI.address, CredentialType: hex('FLOOD26:LOC:S07') },
    { TransactionType: 'CredentialAccept', Account: C1.address, Issuer: IB.address, CredentialType: hex('FLOOD26:RES:HIGH') },
    esc(muni, 10), esc(muni, 10), esc(muni, 10), esc(muni, 10),
    esc(pref, 50),
  ], [C1]);
  recordBatch(ck, 'B-3', '受付②：所在の発行・受諾×2・給付エスクロー×5（内側8件）', b3);
  ck.record('B-9', '受付②の手数料（drops）', `${b3.fee}`, b3.hash);
  const seqOf = (r: BatchOutcome, i: number) => r.tx?.RawTransactions?.[i]?.RawTransaction?.Sequence as number;
  const muniSeq = seqOf(b3, 3);
  const prefSeq = seqOf(b3, 7);

  // B-4 内側9件
  const b4 = await sendBatch(client, RT, Array.from({ length: 9 }, () => esc(muni, 1)), []);
  ck.tx('B-4', '内側9件は拒否', 'reject', b4);

  // B-5 全部か無しか：C2 への所在 Credential と、残高を超えるエスクロー（必ず失敗）
  const b5 = await sendBatch(client, RT, [
    { TransactionType: 'CredentialCreate', Account: MI.address, Delegate: RT.address, Subject: C2.address, CredentialType: hex('FLOOD26:LOC:S07') },
    { ...esc(muni, 999999) },
  ], []);
  ck.record('B-5', '1件が必ず失敗する Batch の外側の結果', `${b5.code} ／ 内側 ${b5.inner.map((x) => x.code).join(', ')}`, b5.hash);
  const c2cred = await ledgerEntry(client, { credential: { subject: C2.address, issuer: MI.address, credential_type: hex('FLOOD26:LOC:S07') } });
  ck.assert('B-5', '何も残らない（C2 の Credential がない）', !c2cred && b5.inner.every((x) => x.code !== 'tesSUCCESS'), c2cred ? 'Credential が残った' : 'なし');

  // B-6 注文：EscrowFinish → 委任の Payment
  await waitUntil(client, now + 30, '給付エスクローの FinishAfter');
  await delegate(C1, SH, ['Payment']);
  const shPref0 = (await mptBalance(client, pref, SH.address)) ?? 0;
  const shMuni0 = (await mptBalance(client, muni, SH.address)) ?? 0;
  recordBatch(ck, 'B-6', '注文：完了した給付をそのまま代金として避難所へ', await sendBatch(client, SH, [
    { TransactionType: 'EscrowFinish', Account: SH.address, Owner: MB.address, OfferSequence: prefSeq },
    { TransactionType: 'Payment', Account: C1.address, Delegate: SH.address, Destination: SH.address, Amount: mpt(pref, 50) },
    { TransactionType: 'EscrowFinish', Account: SH.address, Owner: MB.address, OfferSequence: muniSeq },
    { TransactionType: 'Payment', Account: C1.address, Delegate: SH.address, Destination: SH.address, Amount: mpt(muni, 10) },
  ]));
  const shPref1 = (await mptBalance(client, pref, SH.address)) ?? 0;
  const shMuni1 = (await mptBalance(client, muni, SH.address)) ?? 0;
  ck.assert('B-6', '避難所に県分 50・市分 10 が入る', shPref1 - shPref0 === 50 && shMuni1 - shMuni0 === 10, `県分 ${shPref0}→${shPref1} ／ 市分 ${shMuni0}→${shMuni1}`);

  // B-7 交換：給付MPT ⇄ 物資MPT
  const goods = (await createMpt(client, SU, { Flags: MPT.CanTransfer | MPT.RequireAuth, AssetScale: 0 })).id;
  if (!goods) throw new Error('物資MPT の発行に失敗しました');
  await authorizeMpt(client, SU, goods, SH);
  recordBatch(ck, 'B-7', '交換：避難所 → 事業者に県分30・市分10、事業者 → 避難所に物資2（共同署名 SU）', await sendBatch(client, SH, [
    { TransactionType: 'Payment', Account: SH.address, Destination: SU.address, Amount: mpt(pref, 30) },
    { TransactionType: 'Payment', Account: SH.address, Destination: SU.address, Amount: mpt(muni, 10) },
    { TransactionType: 'Payment', Account: SU.address, Destination: SH.address, Amount: mpt(goods, 2) },
  ], [SU]));
  ck.assert('B-7', '避難所に物資MPTが 2 入る', (await mptBalance(client, goods, SH.address)) === 2, `${await mptBalance(client, goods, SH.address)}`);

  // B-8 換金：事業者が給付MPTを返し、県のCheckと自主財源から RLUSD を受け取る
  if (process.env.NO_RLUSD) {
    ck.record('B-8', 'NO_RLUSD が指定されたため実行しない', 'skip');
    return;
  }
  if ((await rlusdBalance(client, L.address)) < 0.6) {
    ck.record('B-8', 'L の RLUSD が 0.6 未満のため実行しない', 'skip');
    return;
  }
  try {
    for (const w of [P, MR, MO, SU]) await trustRlusd(client, w);
    await send(client, L, { TransactionType: 'Payment', Account: L.address, Destination: P.address, Amount: rlusd('0.4') });
    await send(client, L, { TransactionType: 'Payment', Account: L.address, Destination: MO.address, Amount: rlusd('0.2') });
    const ck1 = await send(client, P, { TransactionType: 'CheckCreate', Account: P.address, Destination: MR.address, SendMax: rlusd('0.4'), Expiration: (await ledgerTime(client)) + 1200 });
    const checkId = createdIndex(ck1.meta, 'Check');
    const b8 = await sendBatch(client, SU, [
      { TransactionType: 'Payment', Account: SU.address, Destination: MI.address, Amount: mpt(pref, 30) },
      { TransactionType: 'Payment', Account: SU.address, Destination: MI.address, Amount: mpt(muni, 10) },
      { TransactionType: 'CheckCash', Account: MR.address, CheckID: checkId, Amount: rlusd('0.36') },
      { TransactionType: 'Payment', Account: MR.address, Destination: SU.address, Amount: rlusd('0.36') },
      { TransactionType: 'Payment', Account: MO.address, Destination: SU.address, Amount: rlusd('0.12') },
    ], [MR, MO]);
    recordBatch(ck, 'B-8', '換金：MPT返却・CheckCash・RLUSD支払いを1件で（共同署名 MR・MO）', b8);
    ck.record('B-9', '換金の手数料（drops）', `${b8.fee}`, b8.hash);
    const suR = await rlusdBalance(client, SU.address);
    ck.assert('B-8', '事業者が RLUSD 0.48 を受け取る', Math.abs(suR - 0.48) < 1e-9, `${suR}`);
  } finally {
    await returnRlusd(client, [P, MR, MO, SU]);
  }
});
