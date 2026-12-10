/**
 * 02 MPTのエスクロー（10-xrpl-features.md の 2、09-testnet-checks.md の E-1〜E-11）
 *
 * 給付を「給付用アカウントから市民宛てのMPTのエスクロー」で出す、という前提を確かめる。
 *
 * 1. 発行者以外（給付用）がMPTをエスクローに入れられるか。リザーブは作成者が負担するか（E-1・E-11）
 * 2. 発行者は自分のMPTをエスクローに入れられないか（E-2）
 * 3. CancelAfter だけのエスクローは作れないか（E-3）
 * 4. FinishAfter より前は完了できず、その後は宛先以外（避難所）が完了でき、MPTが宛先に入るか（E-4・E-5）
 * 5. CancelAfter の後は完了できず、誰でも EscrowCancel で作成者に戻せるか（E-6・E-7）
 * 6. 保有を許可されていない宛先へのエスクローが拒否されるか（E-8）
 * 7. 完了前に宛先の許可を取り消すと完了できず、期限後に戻せるか（E-9）
 * 8. エスクロー中の額は Clawback されないか（E-10）
 *
 * 期限を台帳の時刻で待つので、全体で3〜4分かかる。
 * 使うアカウント（毎回新しく作る）：MI 発行用、MB 給付用、SH 避難所、C1 市民、C2 未許可の市民、L ローカルフォーセット（第三者）
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx 02-mpt-escrow.ts
 */
import { authorizeMpt, checkAmendments, createMpt, faucetWallet, ledgerEntry, ledgerTime, mpt, mptBalance, newAccounts, noteAccounts, ownerCount, run, send, tfMPTUnauthorize, waitUntil } from './lib.ts';

await run(import.meta.url, async (client, ck) => {
  await checkAmendments(client, ck, ['MPTokensV1', 'TokenEscrow']);

  const a = await newAccounts(client, { MI: 5, MB: 10, SH: 5, C1: 5, C2: 5 });
  noteAccounts(ck, a);
  const { MI, MB, SH, C1, C2 } = a;
  const L = faucetWallet();

  const { id } = await createMpt(client, MI);
  if (!id) throw new Error('MPT の発行に失敗しました');
  await authorizeMpt(client, MI, id, MB);
  await authorizeMpt(client, MI, id, C1);
  await send(client, MI, { TransactionType: 'Payment', Account: MI.address, Destination: MB.address, Amount: mpt(id, 1000) });

  const escrow = (finishIn: number, cancelIn: number, now: number, dest = C1.address, amount = 100) => ({
    TransactionType: 'EscrowCreate', Account: MB.address, Destination: dest, Amount: mpt(id, amount),
    FinishAfter: now + finishIn, CancelAfter: now + cancelIn,
  });
  const finish = (by: string, seq: number) => ({ TransactionType: 'EscrowFinish', Account: by, Owner: MB.address, OfferSequence: seq });
  const cancel = (by: string, seq: number) => ({ TransactionType: 'EscrowCancel', Account: by, Owner: MB.address, OfferSequence: seq });

  // E-1・E-11
  let now = await ledgerTime(client);
  const oc0 = await ownerCount(client, MB.address);
  const e1 = await send(client, MB, escrow(30, 600, now));
  ck.tx('E-1', '給付用から市民宛てにMPTをエスクロー', 'success', e1);
  const oc1 = await ownerCount(client, MB.address);
  ck.assert('E-11', '作成者（給付用）の OwnerCount が1増える', oc1 - oc0 === 1, `${oc0} → ${oc1}`);
  const e1Seq = e1.tx?.Sequence as number;
  const e1Finish = (e1.tx?.FinishAfter as number) ?? now + 30;

  // E-2・E-3
  ck.tx('E-2', '発行者は自分のMPTをエスクローできない', 'reject',
    await send(client, MI, { ...escrow(30, 600, now), Account: MI.address }));
  ck.tx('E-3', 'CancelAfter だけのエスクローは作れない', { reject: 'temMALFORMED' },
    await send(client, MB, { TransactionType: 'EscrowCreate', Account: MB.address, Destination: C1.address, Amount: mpt(id, 10), CancelAfter: now + 600 }));

  // E-4 FinishAfter より前
  ck.tx('E-4', 'FinishAfter より前は完了できない', { reject: 'tecNO_PERMISSION' }, await send(client, SH, finish(SH.address, e1Seq)));

  // E-6・E-7 用：すぐ期限が来るエスクロー
  now = await ledgerTime(client);
  const e6 = await send(client, MB, escrow(10, 40, now));
  const e6Seq = e6.tx?.Sequence as number;
  const e6Cancel = e6.tx?.CancelAfter as number;

  // E-8 許可のない宛先（C2 は MPToken を持っていない）
  const e8 = await send(client, MB, escrow(10, 60, now, C2.address, 10));
  const e8Created = ck.tx('E-8', '許可のない宛先へのエスクローは作成時に拒否', 'reject', e8);

  // E-9 用：完了前に許可を取り消す
  const e9 = await send(client, MB, escrow(20, 120, now));
  const e9Seq = e9.tx?.Sequence as number;
  const e9Cancel = e9.tx?.CancelAfter as number;

  // E-5 FinishAfter の後、避難所が完了
  await waitUntil(client, e1Finish, 'E-1 の FinishAfter');
  const c1Before = (await mptBalance(client, id, C1.address)) ?? 0;
  ck.tx('E-5', '宛先以外（避難所）が完了できる', 'success', await send(client, SH, finish(SH.address, e1Seq)));
  const c1After = (await mptBalance(client, id, C1.address)) ?? 0;
  ck.assert('E-5', 'MPTは宛先（市民）に入る', c1After - c1Before === 100, `${c1Before} → ${c1After}`);

  if (e8Created) {
    // 作成できてしまった場合：完了時に拒否されるかを見る
    ck.tx('E-8', '（作成できた場合）完了時には拒否される', 'reject', await send(client, SH, finish(SH.address, e8.tx?.Sequence as number)));
  }

  // E-6・E-7 CancelAfter の後（C1 の許可はまだ有効。期限切れだけが拒否の理由になるようにする）
  await waitUntil(client, e6Cancel, 'E-6 の CancelAfter');
  ck.tx('E-6', 'CancelAfter の後は完了できない', { reject: 'tecNO_PERMISSION' }, await send(client, SH, finish(SH.address, e6Seq)));
  const mb0 = (await mptBalance(client, id, MB.address)) ?? 0;
  ck.tx('E-7', '期限切れを第三者（L）が戻せる', 'success', await send(client, L, cancel(L.address, e6Seq)));
  const mb1 = (await mptBalance(client, id, MB.address)) ?? 0;
  ck.assert('E-7', 'MPTは作成者（給付用）に戻る', mb1 - mb0 === 100, `${mb0} → ${mb1}`);

  // E-9 許可の取り消し → 完了できない（FinishAfter は過ぎ、CancelAfter の前）
  await send(client, MI, { TransactionType: 'MPTokenAuthorize', Account: MI.address, MPTokenIssuanceID: id, Holder: C1.address, Flags: tfMPTUnauthorize });
  ck.tx('E-9', '宛先の許可を取り消すと完了できない', 'reject', await send(client, SH, finish(SH.address, e9Seq)));

  await waitUntil(client, e9Cancel, 'E-9 の CancelAfter');
  ck.tx('E-9', '期限後は戻せる', 'success', await send(client, L, cancel(L.address, e9Seq)));

  // E-10 エスクロー中の額は回収されない（E-9 で取り消した C1 の許可を戻してから）
  await send(client, MI, { TransactionType: 'MPTokenAuthorize', Account: MI.address, MPTokenIssuanceID: id, Holder: C1.address });
  now = await ledgerTime(client);
  const e10 = await send(client, MB, escrow(600, 1200, now, C1.address, 50));
  const e10Seq = e10.tx?.Sequence as number;
  const mbBal = (await mptBalance(client, id, MB.address)) ?? 0;
  const claw = await send(client, MI, { TransactionType: 'Clawback', Account: MI.address, Amount: mpt(id, mbBal + 50), Holder: MB.address });
  ck.record('E-10', `給付用の全額（${mbBal}）＋エスクロー分（50）を回収しようとした`, claw.code, claw.hash);
  const after = (await mptBalance(client, id, MB.address)) ?? 0;
  const esc = await ledgerEntry(client, { escrow: { owner: MB.address, seq: e10Seq } });
  ck.assert('E-10', 'エスクローは残り、額も変わらない', !!esc && esc.Amount?.value === '50', `給付用の残高 ${mbBal} → ${after} ／ エスクロー ${esc ? esc.Amount?.value : 'なし'}`);
});
