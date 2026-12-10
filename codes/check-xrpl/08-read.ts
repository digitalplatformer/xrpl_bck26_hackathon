/**
 * 08 読み取り（10-xrpl-features.md の 8、09-testnet-checks.md の V-1〜V-3）
 *
 * 画面（ledger-view）が台帳を直接読んで集計する、という前提を確かめる。
 *
 * 1. 消えたオブジェクト（換金・失効した Check、完了・取消したエスクロー）を account_tx から額つきで再構成できるか（V-1）
 *    - 県 P が XRP の Check を2本出し、1本を一部換金、1本を期限切れで取消
 *    - 給付用 MB が XRP のエスクローを2本作り、1本を完了、1本を期限切れで取消
 *    - account_tx だけから「作った額・換金／完了した額・失効した額」を組み立て、実際に送ったものと比べる
 * 2. 公開サーバーを数秒ごとに読んで制限に当たらないか（既定：2秒ごとに60秒。READ_SECONDS・READ_INTERVAL で変更）（V-2）
 * 3. 送信から検証済みの台帳に入るまでの秒数（V-3）
 *
 * RLUSD を使わないよう、Check とエスクローは XRP で作る（台帳の扱いは同じ）。全体で2〜3分かかる。
 * 使うアカウント（毎回新しく作る）：P 県、MR 受け取り用、MB 給付用、C1 市民、L ローカルフォーセット（第三者）
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx 08-read.ts
 */
import { type Client } from 'xrpl';
import { type Tx, createdIndex, faucetWallet, ledgerTime, newAccounts, noteAccounts, run, send, waitUntil } from './lib.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
/** account_tx を古い順にすべて読む（作成 → 完了・取消の順で組み立てるため） */
async function allTx(client: Client, account: string): Promise<any[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: any[] = [];
  let marker: unknown;
  do {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r: any = await client.request({ command: 'account_tx', account, ledger_index_min: -1, ledger_index_max: -1, limit: 200, forward: true, marker } as never);
    out.push(...r.result.transactions);
    marker = r.result.marker;
  } while (marker);
  return out;
}

const txOf = (t: Tx) => t.tx_json ?? t.tx;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const deleted = (meta: Tx, type: string) => meta.AffectedNodes.find((n: any) => n.DeletedNode?.LedgerEntryType === type)?.DeletedNode;

await run(import.meta.url, async (client, ck) => {
  const a = await newAccounts(client, { P: 10, MR: 5, MB: 10, C1: 5 });
  noteAccounts(ck, a);
  const { P, MR, MB, C1 } = a;
  const L = faucetWallet();

  // ---- 履歴を作る
  let now = await ledgerTime(client);
  const c1 = await send(client, P, { TransactionType: 'CheckCreate', Account: P.address, Destination: MR.address, SendMax: '1000000', Expiration: now + 600 });
  const c2 = await send(client, P, { TransactionType: 'CheckCreate', Account: P.address, Destination: MR.address, SendMax: '500000', Expiration: now + 20 });
  await send(client, MR, { TransactionType: 'CheckCash', Account: MR.address, CheckID: createdIndex(c1.meta, 'Check'), Amount: '400000' });
  now = await ledgerTime(client); // Check の操作で時間が過ぎるので取り直す（FinishAfter が過去だと tecNO_PERMISSION）
  const e1 = await send(client, MB, { TransactionType: 'EscrowCreate', Account: MB.address, Destination: C1.address, Amount: '300000', FinishAfter: now + 20, CancelAfter: now + 600 });
  const e2 = await send(client, MB, { TransactionType: 'EscrowCreate', Account: MB.address, Destination: C1.address, Amount: '200000', FinishAfter: now + 20, CancelAfter: now + 40 });
  await waitUntil(client, now + 40, 'Check と エスクローの期限');
  await send(client, MR, { TransactionType: 'CheckCancel', Account: MR.address, CheckID: createdIndex(c2.meta, 'Check') });
  await send(client, L, { TransactionType: 'EscrowFinish', Account: L.address, Owner: MB.address, OfferSequence: e1.tx?.Sequence });
  await send(client, L, { TransactionType: 'EscrowCancel', Account: L.address, Owner: MB.address, OfferSequence: e2.tx?.Sequence });

  // ---- V-1 account_tx だけから組み立てる
  // Check：作成（CheckCreate の SendMax）→ 換金（CheckCash の delivered_amount）／失効（CheckCancel）
  const checks: Record<string, { amount: number; cashed: number; cancelled: number }> = {};
  for (const t of await allTx(client, P.address)) {
    const tx = txOf(t);
    if (t.meta.TransactionResult !== 'tesSUCCESS') continue;
    if (tx.TransactionType === 'CheckCreate') checks[createdIndex(t.meta, 'Check')!] = { amount: Number(tx.SendMax), cashed: 0, cancelled: 0 };
  }
  for (const t of await allTx(client, MR.address)) {
    const tx = txOf(t);
    if (t.meta.TransactionResult !== 'tesSUCCESS') continue;
    const d = deleted(t.meta, 'Check');
    if (!d || !checks[d.LedgerIndex]) continue;
    if (tx.TransactionType === 'CheckCash') checks[d.LedgerIndex].cashed = Number(t.meta.delivered_amount);
    if (tx.TransactionType === 'CheckCancel') checks[d.LedgerIndex].cancelled = checks[d.LedgerIndex].amount;
  }
  const cs = Object.values(checks);
  const sum = (xs: number[]) => xs.reduce((x, y) => x + y, 0);
  const allot = sum(cs.map((c) => c.amount)), cashed = sum(cs.map((c) => c.cashed)), lapsed = sum(cs.map((c) => c.cancelled));
  ck.assert('V-1', 'Check：配分 1.5・換金 0.4・失効 0.5 を履歴から組み立てられる', allot === 1500000 && cashed === 400000 && lapsed === 500000,
    `配分 ${allot / 1e6} ／ 換金 ${cashed / 1e6} ／ 失効 ${lapsed / 1e6}（XRP）`);

  // エスクロー：作成（Account＋Sequence）→ 完了／取消（Owner＋OfferSequence）。完了・取消は第三者 L が送るので、作成者 MB の履歴に載るかも見る
  const escrows: Record<number, { amount: number; state: string }> = {};
  for (const t of await allTx(client, MB.address)) {
    const tx = txOf(t);
    if (t.meta.TransactionResult !== 'tesSUCCESS') continue;
    if (tx.TransactionType === 'EscrowCreate') escrows[tx.Sequence] ??= { amount: Number(tx.Amount), state: '未完了' };
    if (tx.TransactionType === 'EscrowFinish' && escrows[tx.OfferSequence]) escrows[tx.OfferSequence].state = '完了';
    if (tx.TransactionType === 'EscrowCancel' && escrows[tx.OfferSequence]) escrows[tx.OfferSequence].state = '取消';
  }
  const es = Object.values(escrows);
  const ok = es.length === 2 && es.some((e) => e.amount === 300000 && e.state === '完了') && es.some((e) => e.amount === 200000 && e.state === '取消');
  ck.assert('V-1', 'エスクロー：作成者の履歴だけで完了 0.3・取消 0.2 を組み立てられる（第三者が送った完了・取消も載る）', ok,
    es.map((e) => `${e.amount / 1e6} ${e.state}`).join(' ／ '));

  // ---- V-3 送信から検証済みまで
  const t0 = Date.now();
  await send(client, P, { TransactionType: 'AccountSet', Account: P.address });
  ck.record('V-3', '送信から検証済みの台帳に入るまで', `${((Date.now() - t0) / 1000).toFixed(1)} 秒`);

  // ---- V-2 繰り返し読む
  const seconds = Number(process.env.READ_SECONDS ?? 60);
  const interval = Number(process.env.READ_INTERVAL ?? 2);
  let okCount = 0;
  const errors: string[] = [];
  const end = Date.now() + seconds * 1000;
  console.log(`  account_tx を ${interval} 秒ごとに ${seconds} 秒間読みます`);
  while (Date.now() < end) {
    try {
      await client.request({ command: 'account_tx', account: P.address, limit: 50 } as never);
      okCount++;
    } catch (e) {
      errors.push((e as Error).message);
    }
    await new Promise((r) => setTimeout(r, interval * 1000));
  }
  ck.assert('V-2', `${interval} 秒ごとに ${seconds} 秒間 account_tx を読んで制限に当たらない`, errors.length === 0,
    `成功 ${okCount} 回 ／ エラー ${errors.length} 回${errors.length ? `（${[...new Set(errors)].join('、')}）` : ''}`);
});
