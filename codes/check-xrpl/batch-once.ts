/**
 * Batch を1件だけ送って、外側と内側の結果を表示する（Testnet）。
 *
 * - アカウント A・B を新しく作る（ローカルフォーセットから 10 XRP ずつ）
 * - 外側は A が送る。内側は次の2件で、B の分は BatchSigners で B が共同署名する
 *     1. A → B に 1 XRP
 *     2. B → A に 0.5 XRP
 *   内側2件と外側に Memos を付け、台帳に残ったメモを読み戻して表示する
 * - 送る前後の残高、外側と内側の結果コード、手数料、エクスプローラの URL を表示する
 *
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx batch-once.ts
 * 内側の動作モードは環境変数 MODE で変えられる（既定は ALL）
 *   MODE=ALL | ONLY_ONE | UNTIL_FAILURE | INDEPENDENT
 */
import { convertHexToString, xrpToDrops } from 'xrpl';
import { EXPLORER, connect, hex, newAccounts, sendBatch, xrpBalance } from './lib.ts';

/** テキストのメモを1件作る */
const memo = (text: string) => [{ Memo: { MemoType: hex('text/plain'), MemoData: hex(text) } }];

/** 台帳に残ったトランザクションのメモを文字列に戻す */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readMemos(client: any, hash: string): Promise<string> {
  try {
    const r = await client.request({ command: 'tx', transaction: hash });
    const memos = (r.result.tx_json ?? r.result).Memos as { Memo: { MemoData?: string } }[] | undefined;
    if (!memos?.length) return 'メモなし';
    return memos.map((m) => convertHexToString(m.Memo.MemoData ?? '')).join(' / ');
  } catch {
    return '台帳にない';
  }
}

const MODES = {
  ALL: 0x00010000, // tfAllOrNothing
  ONLY_ONE: 0x00020000, // tfOnlyOne
  UNTIL_FAILURE: 0x00040000, // tfUntilFailure
  INDEPENDENT: 0x00080000, // tfIndependent
} as const;
const mode = (process.env.MODE ?? 'ALL') as keyof typeof MODES;
if (!(mode in MODES)) throw new Error(`MODE は ${Object.keys(MODES).join(' / ')} のいずれか`);

const client = await connect();
try {
  console.log('アカウントを作成します');
  const { A, B } = await newAccounts(client, { A: 10, B: 10 });

  const before = { A: await xrpBalance(client, A.address), B: await xrpBalance(client, B.address) };

  console.log(`\nBatch を送ります（MODE=${mode}）`);
  const r = await sendBatch(
    client,
    A,
    [
      { TransactionType: 'Payment', Account: A.address, Destination: B.address, Amount: xrpToDrops(1), Memos: memo('内側1：A から B へ 1 XRP') },
      { TransactionType: 'Payment', Account: B.address, Destination: A.address, Amount: xrpToDrops(0.5), Memos: memo('内側2：B から A へ 0.5 XRP') },
    ],
    [B],
    MODES[mode],
    memo('外側：A と B の送り合い'),
  );

  const after = { A: await xrpBalance(client, A.address), B: await xrpBalance(client, B.address) };

  console.log('\n--- 結果 ---');
  console.log(`外側  ${r.code}  手数料 ${r.fee} drops`);
  if (r.hash) {
    console.log(`      メモ：${await readMemos(client, r.hash)}`);
    console.log(`      ${EXPLORER}/${r.hash}`);
  }
  for (const [i, x] of r.inner.entries()) {
    console.log(`内側${i + 1} ${x.type} ${x.account === A.address ? 'A' : 'B'}  ${x.code}`);
    console.log(`      メモ：${await readMemos(client, x.hash)}`);
    console.log(`      ${EXPLORER}/${x.hash}`);
  }
  console.log('\n--- 残高（XRP） ---');
  console.log(`A  ${before.A} → ${after.A}`);
  console.log(`B  ${before.B} → ${after.B}`);
} finally {
  await client.disconnect();
}
