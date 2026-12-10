/**
 * 委任（Permission Delegation）を1件設定して使い、取り消すまでを表示する（Testnet）。
 *
 * - アカウント M（委任する人。市町村の発行用の役）・T（委任先。受付端末の役）・S（Credential の持ち主。市民の役）を新しく作る
 * - 1. M が T に CredentialCreate を委任する（DelegateSet）
 * - 2. T が M の名前で S 宛ての Credential を発行する（CredentialCreate、Account＝M・Delegate＝T）
 * - 3. T が委任されていない種類（CredentialDelete）を M の名前で送る → 拒否されるはず
 * - 4. M が委任を取り消す（Permissions を空にした DelegateSet）
 * - 5. 取り消し後に T が CredentialCreate を M の名前で送る → 拒否されるはず
 * - 各段階で、Delegate オブジェクトの有無、M・T の XRP 残高と OwnerCount を表示する（手数料を誰が払うかが分かる）
 * - 各 tx に Memos を付け、台帳から読み戻して表示する
 * - 処理ごとに開始時刻と所要時間をログに出し、最後に所要時間の一覧を表示する
 *
 * 実行：（hackathon/codes/check-xrpl で）pnpm exec tsx delegate-once.ts
 */
import { type Client, convertHexToString, dropsToXrp } from 'xrpl';
import { type Tx, type TxOutcome, EXPLORER, connect, hex, ledgerEntry, newAccounts, ownerCount, send } from './lib.ts';

/** テキストのメモを1件作る */
const memo = (text: string) => [{ Memo: { MemoType: hex('text/plain'), MemoData: hex(text) } }];

/** 台帳に残ったトランザクションを引く。なければ undefined */
async function lookup(client: Client, hash: string): Promise<Tx | undefined> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r: any = await client.request({ command: 'tx', transaction: hash });
    return r.result.tx_json ?? r.result;
  } catch {
    return undefined;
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

// ----------------------------------------------------------------

const client = await timed('接続', () => connect());
try {
  console.log('アカウントを作成します');
  const { M, T, S } = await timed('アカウント作成', () => newAccounts(client, { M: 10, T: 10, S: 10 }));
  const name = (a?: string) => (a === M.address ? 'M' : a === T.address ? 'T' : a === S.address ? 'S' : a ?? '-');
  const credType = hex('FLOOD26:LOC:S01');

  /** XRP 残高（drops）。手数料の差を見るため drops で読む */
  const drops = async (address: string): Promise<bigint> => {
    const r = await client.request({ command: 'account_info', account: address, ledger_index: 'validated' });
    return BigInt(r.result.account_data.Balance);
  };
  const snapshot = async () => ({ M: await drops(M.address), T: await drops(T.address) });

  /** 1つの tx を送り、結果・台帳上の Account と Delegate・メモ・手数料を払った人・委任の状態を表示する */
  /**
   * expectReject：拒否されるはずの tx。台帳に入らない ter のコードだと、send は有効期限（LastLedgerSequence）まで
   * 待つので、有効期限を2レジャー先に縮めて待ち時間を短くする
   */
  async function step(id: string, title: string, signer: typeof M, tx: Tx, expectReject = false): Promise<TxOutcome> {
    console.log(`\n--- ${id}. ${title} ---`);
    const before = await timed(`${id}. 残高の取得（前）`, snapshot);
    const extra: Tx = expectReject ? { LastLedgerSequence: (await client.getLedgerIndex()) + 2 } : {};
    const r = await timed(`${id}. ${tx.TransactionType} 送信〜検証`, () => send(client, signer, { ...tx, ...extra, Memos: memo(title) }));
    console.log(`結果  ${r.code}${r.meta ? '' : '（台帳に入っていない）'}`);
    if (r.meta && r.hash) {
      const t = await timed(`${id}. tx の読み戻し`, () => lookup(client, r.hash!));
      console.log(`      台帳上：Account ${name(t?.Account)} ／ Delegate ${name(t?.Delegate)} ／ 手数料 ${t?.Fee} drops`);
      console.log(`      メモ：${t?.Memos ? convertHexToString(t.Memos[0].Memo.MemoData) : 'なし'}`);
      console.log(`      ${EXPLORER}/${r.hash}`);
    }
    const after = await timed(`${id}. 残高の取得（後）`, snapshot);
    console.log(`      XRP の増減：M ${dropsToXrp(String(after.M - before.M))} ／ T ${dropsToXrp(String(after.T - before.T))}`);
    await timed(`${id}. 委任の確認`, async () => {
      const d = await ledgerEntry(client, { delegate: { account: M.address, authorize: T.address } });
      const perms = d?.Permissions?.map((p: Tx) => p.Permission.PermissionValue).join('、');
      console.log(`      委任（M → T）：${d ? `あり（${perms}）` : 'なし'}`);
      console.log(`      OwnerCount：M ${await ownerCount(client, M.address)} ／ T ${await ownerCount(client, T.address)}`);
    });
    return r;
  }

  // 1. 委任の設定
  await step('1', '委任の設定（M → T）', M, {
    TransactionType: 'DelegateSet',
    Account: M.address,                // 委任する人
    Authorize: T.address,              // 委任先
    Permissions: [{ Permission: { PermissionValue: 'CredentialCreate' } }],
  });

  // 2. 委任を使う
  const used = await step('2', 'T が M の名前で Credential を発行', T, {
    TransactionType: 'CredentialCreate',
    Account: M.address,                // 誰の名前で送るか
    Delegate: T.address,               // 実際に署名して送る人
    Subject: S.address,
    CredentialType: credType,
  });
  if (used.code === 'tesSUCCESS') {
    const c = await timed('2. Credential の確認', () =>
      ledgerEntry(client, { credential: { subject: S.address, issuer: M.address, credential_type: credType } }));
    console.log(`      Credential：${c ? `あり（Issuer ${name(c.Issuer)} ／ Subject ${name(c.Subject)}）` : 'なし'}`);
  }

  // 3. 委任していない種類
  await step('3', 'T が委任されていない種類を送る', T, {
    TransactionType: 'CredentialDelete',
    Account: M.address,
    Delegate: T.address,
    Subject: S.address,
    Issuer: M.address,
    CredentialType: credType,
  }, true);

  // 4. 委任の取り消し
  await step('4', '委任の取り消し（M）', M, {
    TransactionType: 'DelegateSet',
    Account: M.address,
    Authorize: T.address,
    Permissions: [],                   // 空にすると委任が消える
  });

  // 5. 取り消し後
  await step('5', '取り消し後に T が送る', T, {
    TransactionType: 'CredentialCreate',
    Account: M.address,
    Delegate: T.address,
    Subject: S.address,
    CredentialType: hex('FLOOD26:LOC:S02'),
  }, true);

  console.log('\n--- アカウント ---');
  console.log(`M（委任する人）  ${M.address}`);
  console.log(`T（委任先）      ${T.address}`);
  console.log(`S（持ち主）      ${S.address}`);
} finally {
  await client.disconnect();
  printTimings();
}
