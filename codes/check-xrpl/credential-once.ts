/**
 * Credential を1件発行し、受諾、削除まで進めて、各段階の結果を表示する（Testnet）。
 *
 * - アカウント I（発行者）・S（Credential の持ち主＝subject）を新しく作る（ローカルフォーセットから 10 XRP ずつ）
 * - 1. I が S 宛てに Credential を発行する（CredentialCreate）。有効期限は台帳の時刻の 1 時間後、URI 付き
 * - 2. S が受諾する（CredentialAccept）。受諾して初めて有効になる
 * - 3. I が削除する（CredentialDelete）。発行者はいつでも取り消せる
 * - 各段階で、Credential の有無と受諾済みか、I・S の OwnerCount（リザーブを負担している数）を表示する
 * - 各 tx に Memos を付け、台帳から読み戻して表示する
 * - 処理ごとに開始時刻と所要時間をログに出し、最後に所要時間の一覧を表示する
 *
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx credential-once.ts
 * Credential の種類は環境変数 TYPE で変えられる（既定は FLOOD26:RES:HIGH）
 * 削除せずに残したいときは KEEP=1 を付ける（3 を飛ばす）
 */
import { type Client, convertHexToString } from 'xrpl';
import {
  type TxOutcome,
  EXPLORER, connect, hex, ledgerEntry, ledgerTime, lsfAccepted, newAccounts, ownerCount, send,
} from './lib.ts';

const credentialType = process.env.TYPE ?? 'FLOOD26:RES:HIGH';
const keep = process.env.KEEP === '1';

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
  const { I, S } = await timed('アカウント作成', () => newAccounts(client, { I: 10, S: 10 }));
  console.log(`  Credential の種類：${credentialType}`);

  const key = { subject: S.address, issuer: I.address, credential_type: hex(credentialType) };

  /** Credential の状態と、I・S の OwnerCount を表示する */
  const state = (label: string) =>
    timed(`状態の確認（${label}）`, async () => {
      const c = await ledgerEntry(client, { credential: key });
      const status = !c ? 'なし' : (c.Flags & lsfAccepted) ? 'あり（受諾済み＝有効）' : 'あり（未受諾＝まだ有効でない）';
      const oc = `OwnerCount I ${await ownerCount(client, I.address)} ／ S ${await ownerCount(client, S.address)}`;
      return { status, oc, c };
    }).then(({ status, oc, c }) => {
      console.log(`      Credential：${status}`);
      console.log(`      ${oc}`);
      return c;
    });

  // 1. 発行
  console.log('\n--- 1. 発行（I → S）---');
  const now = await timed('台帳の時刻の取得', () => ledgerTime(client));
  const created = await timed('CredentialCreate 送信〜検証', () => send(client, I, {
    TransactionType: 'CredentialCreate',
    Account: I.address,             // 発行者
    Subject: S.address,             // 持ち主
    CredentialType: hex(credentialType),
    Expiration: now + 3600,         // 有効期限（Ripple 時刻）。省略すると無期限
    URI: hex('https://example.com/credentials/sample'), // 詳細の置き場所（任意）
    Memos: memo('I から S への Credential の発行'),
  }));
  await timed('結果とメモの読み戻し（発行）', () => show(client, '発行  ', created));
  await state('発行後');
  if (created.code !== 'tesSUCCESS') throw new Error('Credential を発行できなかったので終了します');

  // 2. 受諾
  console.log('\n--- 2. 受諾（S が送る）---');
  const accepted = await timed('CredentialAccept 送信〜検証', () => send(client, S, {
    TransactionType: 'CredentialAccept',
    Account: S.address,             // 持ち主
    Issuer: I.address,
    CredentialType: hex(credentialType),
    Memos: memo('S による受諾'),
  }));
  await timed('結果とメモの読み戻し（受諾）', () => show(client, '受諾  ', accepted));
  const c = await state('受諾後');
  if (c) {
    console.log('      台帳上の Credential：');
    console.log(`        Issuer ${c.Issuer} ／ Subject ${c.Subject}`);
    console.log(`        CredentialType ${convertHexToString(c.CredentialType)} ／ Expiration ${c.Expiration} ／ URI ${c.URI ? convertHexToString(c.URI) : 'なし'}`);
  }

  // 3. 削除
  if (keep) {
    console.log('\nKEEP=1 なので削除しません');
  } else {
    console.log('\n--- 3. 削除（I が送る）---');
    const deleted = await timed('CredentialDelete 送信〜検証', () => send(client, I, {
      TransactionType: 'CredentialDelete',
      Account: I.address,           // 発行者として取り消す
      Subject: S.address,
      Issuer: I.address,
      CredentialType: hex(credentialType),
      Memos: memo('I による取り消し'),
    }));
    await timed('結果とメモの読み戻し（削除）', () => show(client, '削除  ', deleted));
    await state('削除後');
  }

  console.log('\n--- アカウント ---');
  console.log(`I（発行者）  ${I.address}`);
  console.log(`S（持ち主）  ${S.address}`);
} finally {
  await client.disconnect();
  printTimings();
}
