/**
 * 03 Check（RLUSD）（10-xrpl-features.md の 3、09-testnet-checks.md の R-1〜R-7）
 *
 * 県から市町村への配分を「期限つきの RLUSD の Check」で出す、という前提を確かめる。
 *
 * 1. Testnet RLUSD のトラストラインを張り、L から配れるか（R-1）
 * 2. RLUSD の Check を作れ、作っても県の残高が減らないか（R-2）
 * 3. 期限前の Check を第三者が消せないか（R-6）
 * 4. 一部だけ換金でき、その時点で Check が消え、残りが県に残るか（R-3）
 * 5. 期限切れの Check は換金できず、誰でも消せるか（R-4・R-5）
 * 6. （参考）RLUSD をエスクローに入れ、完了・取消できるか。Check のままにするかの判断材料（R-7）
 *
 * RLUSD は L（ローカルフォーセット）から 1 RLUSD だけ使い、最後に残りを L に戻す。
 * 使うアカウント（毎回新しく作る）：P 県、MR 市町村の県からの受け取り用、L ローカルフォーセット（第三者）
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx 03-check.ts
 */
import { createdIndex, faucetWallet, ledgerEntry, ledgerTime, newAccounts, noteAccounts, returnRlusd, rlusd, rlusdBalance, run, send, trustRlusd, waitUntil } from './lib.ts';

await run(import.meta.url, async (client, ck) => {
  const L = faucetWallet();
  const lBal = await rlusdBalance(client, L.address);
  ck.record('R-1', 'L の RLUSD 残高（開始時）', String(lBal));
  if (lBal < 1) throw new Error('L の RLUSD が 1 未満です。tryrlusd.com で L に RLUSD を入れてください');

  const a = await newAccounts(client, { P: 5, MR: 5 });
  noteAccounts(ck, a);
  const { P, MR } = a;

  try {
    // R-1
    ck.tx('R-1', '県のトラストライン', 'success', await trustRlusd(client, P));
    ck.tx('R-1', '受け取り用のトラストライン', 'success', await trustRlusd(client, MR));
    ck.tx('R-1', 'L → 県に 1 RLUSD', 'success', await send(client, L, { TransactionType: 'Payment', Account: L.address, Destination: P.address, Amount: rlusd('1') }));

    // R-2
    let now = await ledgerTime(client);
    const c1 = await send(client, P, { TransactionType: 'CheckCreate', Account: P.address, Destination: MR.address, SendMax: rlusd('0.5'), Expiration: now + 600 });
    ck.tx('R-2', 'RLUSD の Check を作れる', 'success', c1);
    const check1 = createdIndex(c1.meta, 'Check')!;
    ck.assert('R-2', '作っても県の残高は減らない', (await rlusdBalance(client, P.address)) === 1, `県の残高 ${await rlusdBalance(client, P.address)}`);

    // R-6
    ck.tx('R-6', '期限前の Check を第三者が消せない', { reject: 'tecNO_PERMISSION' },
      await send(client, L, { TransactionType: 'CheckCancel', Account: L.address, CheckID: check1 }));

    // R-3
    ck.tx('R-3', '一部（0.2）だけ換金できる', 'success',
      await send(client, MR, { TransactionType: 'CheckCash', Account: MR.address, CheckID: check1, Amount: rlusd('0.2') }));
    const gone = (await ledgerEntry(client, { check: check1 })) === undefined;
    ck.assert('R-3', '換金すると Check は消える', gone, gone ? 'Check なし' : 'Check が残っている');
    const pBal = await rlusdBalance(client, P.address);
    ck.assert('R-3', '残り（0.8）は県に残る', Math.abs(pBal - 0.8) < 1e-9, `県の残高 ${pBal}`);

    // R-4・R-5
    now = await ledgerTime(client);
    const c2 = await send(client, P, { TransactionType: 'CheckCreate', Account: P.address, Destination: MR.address, SendMax: rlusd('0.3'), Expiration: now + 20 });
    const check2 = createdIndex(c2.meta, 'Check')!;
    await waitUntil(client, c2.tx?.Expiration as number, 'Check の Expiration');
    ck.tx('R-4', '期限切れの Check は換金できない', { reject: 'tecEXPIRED' },
      await send(client, MR, { TransactionType: 'CheckCash', Account: MR.address, CheckID: check2, Amount: rlusd('0.1') }));
    ck.tx('R-5', '期限切れの Check を第三者（L）が消せる', 'success',
      await send(client, L, { TransactionType: 'CheckCancel', Account: L.address, CheckID: check2 }));

    // R-7 RLUSD のエスクロー
    now = await ledgerTime(client);
    const e1 = await send(client, P, { TransactionType: 'EscrowCreate', Account: P.address, Destination: MR.address, Amount: rlusd('0.1'), FinishAfter: now + 15, CancelAfter: now + 600 });
    ck.tx('R-7', 'RLUSD をエスクローに入れられる', 'success', e1);
    const e2 = await send(client, P, { TransactionType: 'EscrowCreate', Account: P.address, Destination: MR.address, Amount: rlusd('0.1'), FinishAfter: now + 15, CancelAfter: now + 35 });
    if (e1.code === 'tesSUCCESS') {
      await waitUntil(client, e1.tx?.FinishAfter as number, 'FinishAfter');
      ck.tx('R-7', 'RLUSD のエスクローを完了できる', 'success',
        await send(client, L, { TransactionType: 'EscrowFinish', Account: L.address, Owner: P.address, OfferSequence: e1.tx?.Sequence }));
    }
    if (e2.code === 'tesSUCCESS') {
      await waitUntil(client, e2.tx?.CancelAfter as number, 'CancelAfter');
      const before = await rlusdBalance(client, P.address);
      ck.tx('R-7', 'RLUSD のエスクローを取り消せる', 'success',
        await send(client, L, { TransactionType: 'EscrowCancel', Account: L.address, Owner: P.address, OfferSequence: e2.tx?.Sequence }));
      const after = await rlusdBalance(client, P.address);
      ck.assert('R-7', '取り消すと県に戻る', Math.abs(after - before - 0.1) < 1e-9, `${before} → ${after}`);
    }
  } finally {
    await returnRlusd(client, [P, MR]);
  }
});
