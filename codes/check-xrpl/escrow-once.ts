/**
 * エスクローを1件だけ作って完了させ、各段階の結果を表示する（Testnet）。
 *
 * - アカウント A（作成者）・B（宛先）を新しく作る（ローカルフォーセットから 10 XRP ずつ）
 * - A が B 宛てのエスクローを作る（EscrowCreate）。FinishAfter は台帳の時刻の 30 秒後、CancelAfter は 5 分後
 * - FinishAfter より前に完了を試み、拒否されることを確かめる
 * - FinishAfter を過ぎるまで待ち、B が完了させる（EscrowFinish）
 * - 作成と完了に Memos を付け、台帳から読み戻して表示する
 * - 各段階の結果コード、エスクローの有無、残高、エクスプローラの URL を表示する
 * - 処理ごとに開始時刻と所要時間をログに出し、最後に所要時間の一覧を表示する
 *
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx escrow-once.ts
 * 預ける資産は環境変数 ASSET で変えられる（既定は XRP）
 *   ASSET=XRP … 1 XRP を預ける
 *   ASSET=MPT … 発行用アカウント I を追加で作り、MPT を発行して A に渡し、そのうち 1.00 を預ける
 *   ASSET=RLUSD … A・B に RLUSD のトラストラインを張り、ローカルフォーセット L から A に 0.1 RLUSD を渡して預ける。
 *                 最後に（途中で失敗しても）A・B に残った RLUSD を L に戻す。
 *                 トラストライン型のトークンを預けるには、発行者で AllowTrustLineLocking が有効になっている必要がある
 */
import { type Client, type Wallet, convertHexToString, xrpToDrops } from 'xrpl';
import {
  type TxOutcome,
  EXPLORER, authorizeMpt, connect, createMpt, faucetWallet, hex, ledgerEntry, ledgerTime, mpt, mptBalance, newAccounts, returnRlusd, rlusd, rlusdBalance, send, trustRlusd, waitUntil, xrpBalance,
} from './lib.ts';

const asset = process.env.ASSET ?? 'XRP';
if (asset !== 'XRP' && asset !== 'MPT' && asset !== 'RLUSD') throw new Error('ASSET は XRP / MPT / RLUSD のいずれか');

/** RLUSD を渡したアカウント。最後に残りを L に戻す */
const rlusdHolders: Wallet[] = [];

/** テキストのメモを1件作る */
const memo = (text: string) => [{ Memo: { MemoType: hex('text/plain'), MemoData: hex(text) } }];

/** 台帳に残ったトランザクションのメモを文字列に戻す */
async function readMemos(client: Client, hash: string): Promise<string> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r: any = await client.request({ command: 'tx', transaction: hash });
    const memos = (r.result.tx_json ?? r.result).Memos as { Memo: { MemoData?: string } }[] | undefined;
    if (!memos?.length) return 'メモなし';
    return memos.map((m) => convertHexToString(m.Memo.MemoData ?? '')).join(' / ');
  } catch {
    return '台帳にない';
  }
}

// ---------------------------------------------------------------- 時間の計測

const timings: { label: string; ms: number }[] = [];
const startedAt = performance.now();
const clock = () => new Date().toLocaleTimeString('ja-JP', { hour12: false }) + '.' + String(new Date().getMilliseconds()).padStart(3, '0');
const sec = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

/** fn の前後で時刻を出し、所要時間を記録する */
async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  console.log(`  [${clock()}] ▶ ${label}`);
  const t0 = performance.now();
  try {
    return await fn();
  } finally {
    const ms = performance.now() - t0;
    timings.push({ label, ms });
    console.log(`  [${clock()}] ◀ ${label}（${sec(ms)}）`);
  }
}

/** 端末での表示幅（全角を2として数える） */
const displayWidth = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0xff ? 2 : 1), 0);
const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - displayWidth(s)));

/** 所要時間の一覧を表示する */
function printTimings(): void {
  const total = performance.now() - startedAt;
  const width = Math.max(...timings.map((t) => displayWidth(t.label)));
  console.log('\n--- 所要時間 ---');
  for (const t of timings) {
    console.log(`${pad(t.label, width)}  ${sec(t.ms).padStart(7)}  ${((t.ms / total) * 100).toFixed(0).padStart(3)}%`);
  }
  console.log(`${pad('合計', width)}  ${sec(total).padStart(7)}`);
}

/** 1段階の結果を表示する */
async function show(client: Client, label: string, r: TxOutcome): Promise<void> {
  console.log(`${label}  ${r.code}`);
  if (r.meta && r.hash) console.log(`      メモ：${await readMemos(client, r.hash)}`);
  if (r.hash) console.log(`      ${EXPLORER}/${r.hash}`);
}

const client = await timed('接続', () => connect());
try {
  console.log('アカウントを作成します');
  const accounts = await timed('アカウント作成', () => newAccounts<'A' | 'B' | 'I'>(client, asset === 'MPT' ? { A: 10, B: 10, I: 10 } : ({ A: 10, B: 10 } as Record<'A' | 'B' | 'I', number>)));
  const { A, B } = accounts;

  // 預ける額と残高の読み方を資産ごとに決める
  let amount: string | ReturnType<typeof mpt> | ReturnType<typeof rlusd>;
  let balance: (w: Wallet) => Promise<string>;
  if (asset === 'MPT') {
    const I = accounts.I;
    console.log('\nMPT を発行して A に渡します');
    const { id } = await timed('MPT 発行', () => createMpt(client, I));
    if (!id) throw new Error('MPT の発行に失敗しました');
    await timed('MPT 保有の許可（A）', () => authorizeMpt(client, I, id, A));
    await timed('MPT 保有の許可（B）', () => authorizeMpt(client, I, id, B));
    const pay = await timed('MPT を A に送金', () =>
      send(client, I, { TransactionType: 'Payment', Account: I.address, Destination: A.address, Amount: mpt(id, 1000) }));
    if (pay.code !== 'tesSUCCESS') throw new Error(`MPT を A に渡せませんでした：${pay.code}`);
    console.log(`  MPT ${id}`);
    amount = mpt(id, 100); // AssetScale 2 なので 1.00
    balance = async (w) => `${((await mptBalance(client, id, w.address)) ?? 0) / 100} MPT`;
  } else if (asset === 'RLUSD') {
    console.log('\nRLUSD のトラストラインを張り、L から A に渡します');
    for (const [name, w] of [['A', A], ['B', B]] as const) {
      const t = await timed(`RLUSD トラストライン（${name}）`, () => trustRlusd(client, w));
      if (t.code !== 'tesSUCCESS') throw new Error(`${name} のトラストラインを張れませんでした：${t.code}`);
    }
    rlusdHolders.push(A, B);
    const L = faucetWallet();
    const pay = await timed('RLUSD を L から A に送金', () =>
      send(client, L, { TransactionType: 'Payment', Account: L.address, Destination: A.address, Amount: rlusd('0.1') }));
    if (pay.code !== 'tesSUCCESS') throw new Error(`RLUSD を A に渡せませんでした：${pay.code}`);
    amount = rlusd('0.1');
    balance = async (w) => `${await rlusdBalance(client, w.address)} RLUSD`;
  } else {
    amount = xrpToDrops(1);
    balance = async (w) => `${await xrpBalance(client, w.address)} XRP`;
  }

  const before = await timed('残高の取得（前）', async () => ({ A: await balance(A), B: await balance(B) }));

  // 1. 作成
  console.log('\n--- 1. 作成（A → B）---');
  const now = await timed('台帳の時刻の取得', () => ledgerTime(client));
  const finishAfter = now + 30;
  const created = await timed('EscrowCreate 送信〜検証', () => send(client, A, {
    TransactionType: 'EscrowCreate',
    Account: A.address,
    Destination: B.address,
    Amount: amount,
    FinishAfter: finishAfter,
    CancelAfter: now + 300,
    Memos: memo('A から B へのエスクロー'),
  }));
  await timed('結果とメモの読み戻し（作成）', () => show(client, '作成  ', created));
  const seq = created.tx?.Sequence as number;
  const exists = async () => (await ledgerEntry(client, { escrow: { owner: A.address, seq } })) ? 'あり' : 'なし';
  console.log(`      エスクロー（Owner A, Sequence ${seq}）：${await timed('エスクローの確認（作成後）', exists)}`);
  const mid = await timed('残高の取得（作成後）', async () => `A ${await balance(A)} ／ B ${await balance(B)}`);
  console.log(`      残高 ${mid}`);
  if (created.code !== 'tesSUCCESS') throw new Error('エスクローを作れなかったので終了します');

  const finish = (text: string) =>
    send(client, B, { TransactionType: 'EscrowFinish', Account: B.address, Owner: A.address, OfferSequence: seq, Memos: memo(text) });

  // 2. FinishAfter より前の完了（拒否されるはず）
  console.log('\n--- 2. FinishAfter より前に完了 ---');
  const early = await timed('EscrowFinish 送信〜検証（期限前）', () => finish('期限前の完了'));
  await timed('結果とメモの読み戻し（期限前）', () => show(client, '完了  ', early));
  console.log(`      エスクロー：${await timed('エスクローの確認（期限前）', exists)}`);

  // 3. FinishAfter の後の完了
  console.log('\n--- 3. FinishAfter の後に完了（B が送る）---');
  await timed('FinishAfter まで待機', () => waitUntil(client, finishAfter, 'FinishAfter'));
  const late = await timed('EscrowFinish 送信〜検証（期限後）', () => finish('期限後の完了'));
  await timed('結果とメモの読み戻し（期限後）', () => show(client, '完了  ', late));
  console.log(`      エスクロー：${await timed('エスクローの確認（期限後）', exists)}`);

  const after = await timed('残高の取得（後）', async () => ({ A: await balance(A), B: await balance(B) }));
  console.log(`\n--- 残高（${asset}） ---`);
  console.log(`A  ${before.A} → ${after.A}`);
  console.log(`B  ${before.B} → ${after.B}`);
} finally {
  if (rlusdHolders.length > 0) {
    console.log('\nRLUSD を L に戻します');
    await timed('RLUSD を L に返却', () => returnRlusd(client, rlusdHolders)).catch((e) => console.log(`  返却に失敗：${(e as Error).message}`));
  }
  await client.disconnect();
  printTimings();
}
