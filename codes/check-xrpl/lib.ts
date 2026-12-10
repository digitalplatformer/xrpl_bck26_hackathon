/**
 * check_xrpl の共通部品。
 *
 * - Testnet への接続、ローカルフォーセット（hackathon/.state/local-faucet.json）からのアカウント作成と RLUSD の配布
 * - トランザクションの署名と送信。xrpl.js の Wallet.sign は送信前に手元で中身を検査するため、
 *   「台帳が拒否するはず」の不正なトランザクションが台帳に届かない。ここでは検査を通さずに
 *   ripple-binary-codec と ripple-keypairs で直接署名し、台帳の返す結果コードをそのまま受け取る
 * - Batch の組み立てと、BatchSigners（共同署名）の付与
 * - 台帳の時刻（検証済みの台帳の close_time）を基準にした待ち合わせ
 * - 検証結果の記録（Checker）。最後に一覧を表示し、results/<スクリプト名>.json に書き出す
 *
 * 期待と判定：
 *   success      … tesSUCCESS なら ✅
 *   reject       … tesSUCCESS 以外なら ✅（台帳が拒否した）
 *   {reject: X}  … 結果コードが X なら ✅、別のコードで拒否なら ⚠️、成功してしまったら ❌
 *   record       … 判定せず値を記録する（手数料、所要時間など）
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { encodeForSigningBatch } from 'ripple-binary-codec';
import { sign } from 'ripple-keypairs';
import {
  Client,
  Wallet,
  convertStringToHex,
  decodeAccountID,
  isoTimeToRippleTime,
  dropsToXrp,
  encode,
  encodeForSigning,
  hashes,
  rippleTimeToUnixTime,
  xrpToDrops,
} from 'xrpl';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Tx = Record<string, any>;

export const TESTNET_WSS = 'wss://s.altnet.rippletest.net:51233';
export const EXPLORER = 'https://testnet.xrpl.org/transactions';

/** Testnet RLUSD（01-setup-and-packages.md） */
export const RLUSD_ISSUER = 'rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG';
export const RLUSD_CURRENCY = '524C555344000000000000000000000000000000';
export const rlusd = (value: string) => ({ currency: RLUSD_CURRENCY, issuer: RLUSD_ISSUER, value });
export const mpt = (mpt_issuance_id: string, value: string | number) => ({ mpt_issuance_id, value: String(value) });
export const hex = (s: string) => convertStringToHex(s);

/** フラグ */
export const tfInnerBatchTxn = 0x40000000;
export const tfAllOrNothing = 0x00010000;
export const MPT = { CanLock: 0x02, RequireAuth: 0x04, CanEscrow: 0x08, CanTrade: 0x10, CanTransfer: 0x20, CanClawback: 0x40 };
export const tfMPTUnauthorize = 0x01;
export const lsfAccepted = 0x00010000;

const FAUCET_PATH = resolve(import.meta.dirname, '../../.state/local-faucet.json');
const RESULTS_DIR = resolve(import.meta.dirname, 'results');

// ---------------------------------------------------------------- 接続とアカウント

export async function connect(): Promise<Client> {
  const client = new Client(TESTNET_WSS);
  await client.connect();
  return client;
}

/** ローカルフォーセット L（RLUSD を持つ親アカウント） */
export function faucetWallet(): Wallet {
  const k = JSON.parse(readFileSync(FAUCET_PATH, 'utf8')) as { seed: string };
  return Wallet.fromSeed(k.seed);
}

export async function xrpBalance(client: Client, address: string): Promise<number> {
  const r = await client.request({ command: 'account_info', account: address, ledger_index: 'validated' });
  return Number(dropsToXrp(r.result.account_data.Balance));
}

export async function ownerCount(client: Client, address: string): Promise<number> {
  const r = await client.request({ command: 'account_info', account: address, ledger_index: 'validated' });
  return r.result.account_data.OwnerCount;
}

/** L の XRP が足りなければ XRP のフォーセットで補充する（XRP のフォーセットを叩くのは L だけ） */
async function ensureFaucetXrp(client: Client, L: Wallet, need: number): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const bal = await xrpBalance(client, L.address);
    if (bal >= need + 20) return;
    console.log(`  L の XRP 残高 ${bal} → フォーセットで補充します`);
    await client.fundWallet(L);
  }
  throw new Error('L の XRP を補充できませんでした');
}

/**
 * 検証用のアカウントを新しく作る。L から XRP を送って有効化する。
 * spec は 名前 → 入れる XRP の額。
 */
export async function newAccounts<K extends string>(client: Client, spec: Record<K, number>): Promise<Record<K, Wallet>> {
  const L = faucetWallet();
  const total = Object.values<number>(spec).reduce((a, b) => a + b, 0);
  await ensureFaucetXrp(client, L, total);
  const out = {} as Record<K, Wallet>;
  for (const [name, xrp] of Object.entries(spec) as [K, number][]) {
    const w = Wallet.generate();
    const r = await send(client, L, { TransactionType: 'Payment', Account: L.address, Destination: w.address, Amount: xrpToDrops(xrp) });
    if (r.code !== 'tesSUCCESS') throw new Error(`アカウント ${name} の作成に失敗：${r.code}`);
    out[name] = w;
    console.log(`  ${name.padEnd(4)} ${w.address}（${xrp} XRP）`);
  }
  return out;
}

/** RLUSD のトラストラインを張る */
export async function trustRlusd(client: Client, w: Wallet): Promise<TxOutcome> {
  return send(client, w, { TransactionType: 'TrustSet', Account: w.address, LimitAmount: rlusd('1000') });
}

export async function rlusdBalance(client: Client, address: string): Promise<number> {
  const r = await client.request({ command: 'account_lines', account: address, peer: RLUSD_ISSUER, ledger_index: 'validated' });
  const line = r.result.lines.find((l) => l.currency === RLUSD_CURRENCY);
  return line ? Number(line.balance) : 0;
}

/** 検証で配った RLUSD を L に戻す（L の残高は手作業でしか増やせないため） */
export async function returnRlusd(client: Client, ws: Wallet[]): Promise<void> {
  const L = faucetWallet();
  for (const w of ws) {
    const bal = await rlusdBalance(client, w.address);
    if (bal <= 0) continue;
    const r = await send(client, w, { TransactionType: 'Payment', Account: w.address, Destination: L.address, Amount: rlusd(String(bal)) });
    console.log(`  RLUSD ${bal} を ${w.address} → L に戻しました（${r.code}）`);
  }
}

// ---------------------------------------------------------------- 送信

export interface TxOutcome {
  code: string;
  hash?: string;
  /** 送ったトランザクション（autofill 後） */
  tx?: Tx;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  meta?: any;
  /** 検証済みの台帳の close_time（Ripple 時刻） */
  closeTime?: number;
}

function rawSign(tx: Tx, w: Wallet): string {
  tx.SigningPubKey = w.publicKey;
  delete tx.TxnSignature;
  tx.TxnSignature = sign(encodeForSigning(tx as never), w.privateKey);
  return encode(tx as never);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 署名済みの blob を送り、検証済みになるまで待つ。tem/tef/tel は台帳に入らないのでそのまま返す */
async function submitBlob(client: Client, blob: string, tx: Tx): Promise<TxOutcome> {
  const hash = hashes.hashSignedTx(blob);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sub: any;
  try {
    sub = await client.request({ command: 'submit', tx_blob: blob });
  } catch (e) {
    // invalidTransaction など、サーバーが受け付けなかった場合も結果として返す
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = (e as any).data;
    return { code: d ? `${d.error}：${d.error_exception ?? d.error_message ?? ''}` : String((e as Error).message), hash, tx };
  }
  const prelim: string = sub.result.engine_result;
  if (/^(tem|tef|tel)/.test(prelim)) return { code: prelim, hash, tx };
  const lastLedger: number = tx.LastLedgerSequence ?? Infinity;
  for (;;) {
    await sleep(1000);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r: any = await client.request({ command: 'tx', transaction: hash });
      if (r.result.validated) {
        const meta = r.result.meta;
        const closeTime = r.result.close_time_iso ? isoTimeToRippleTime(r.result.close_time_iso) : r.result.date;
        return { code: meta.TransactionResult, hash, tx, meta, closeTime };
      }
    } catch {
      /* txnNotFound：まだ */
    }
    const cur = await client.getLedgerIndex();
    // ter…（再試行待ち）のまま期限が来たものは、送信時のコードを結果とする（台帳には入っていない）
    if (cur > lastLedger) return { code: prelim.startsWith('ter') ? prelim : `未取り込み（送信時 ${prelim}）`, hash, tx };
  }
}

/**
 * 1件送る。signer が署名する（委任なら tx.Account＝委任した人、tx.Delegate＝signer）。
 */
export async function send(client: Client, signer: Wallet, tx: Tx): Promise<TxOutcome> {
  let prepared: Tx;
  try {
    prepared = await client.autofill(structuredClone(tx) as never);
  } catch (e) {
    return { code: `autofill失敗：${(e as Error).message}`, tx };
  }
  return submitBlob(client, rawSign(prepared, signer), prepared);
}

export interface BatchOutcome extends TxOutcome {
  inner: { type: string; account: string; delegate?: string; code: string; hash: string }[];
  fee?: string;
}

/**
 * Batch を送る。outer が外側を送り、signers が BatchSigners に署名する。
 * 内側には tfInnerBatchTxn を付け、Fee 0・SigningPubKey 空にする（autofill が行う）。
 * 送ったあと、内側1件ずつの結果を tx で引く（適用されなかった内側は台帳にない）。
 * outerMemos を渡すと外側に Memos として付ける。
 */
export async function sendBatch(
  client: Client,
  outer: Wallet,
  inners: Tx[],
  signers: Wallet[] = [],
  flags = tfAllOrNothing,
  outerMemos?: Tx[],
): Promise<BatchOutcome> {
  const raw = inners.map((t) => ({ RawTransaction: { ...t, Flags: ((t.Flags as number) ?? 0) | tfInnerBatchTxn } }));
  const tx: Tx = { TransactionType: 'Batch', Account: outer.address, Flags: flags, RawTransactions: raw };
  if (outerMemos?.length) tx.Memos = outerMemos;
  let prepared: Tx;
  try {
    prepared = await client.autofill(tx as never);
  } catch (e) {
    return { code: `autofill失敗：${(e as Error).message}`, tx, inner: [] };
  }
  // BatchSigners 1人ごとに基本手数料を上乗せする
  if (signers.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const f: any = await client.request({ command: 'fee' });
    prepared.Fee = String(BigInt(prepared.Fee) + BigInt(f.result.drops.base_fee) * BigInt(signers.length));
  }
  const txIDs = prepared.RawTransactions.map((r: Tx) => hashes.hashSignedTx(r.RawTransaction));
  const batchSigners = signers.map((w) => {
    const fields = {
      account: prepared.Account,
      sequence: prepared.Sequence ?? prepared.TicketSequence ?? 0,
      flags: prepared.Flags,
      txIDs,
      batchAccount: w.address,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sig = sign(encodeForSigningBatch(fields as any), w.privateKey);
    return { BatchSigner: { Account: w.address, SigningPubKey: w.publicKey, TxnSignature: sig } };
  });
  if (batchSigners.length > 0) {
    batchSigners.sort((a, b) => {
      const x = BigInt('0x' + Buffer.from(decodeAccount(a.BatchSigner.Account)).toString('hex'));
      const y = BigInt('0x' + Buffer.from(decodeAccount(b.BatchSigner.Account)).toString('hex'));
      return x < y ? -1 : x > y ? 1 : 0;
    });
    prepared.BatchSigners = batchSigners;
  }
  const res = await submitBlob(client, rawSign(prepared, outer), prepared);
  const inner: BatchOutcome['inner'] = [];
  for (let i = 0; i < txIDs.length; i++) {
    const rt = prepared.RawTransactions[i].RawTransaction as Tx;
    let code = '未適用';
    if (res.meta) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r: any = await client.request({ command: 'tx', transaction: txIDs[i] });
        if (r.result.validated) code = r.result.meta.TransactionResult;
      } catch {
        /* 台帳にない＝適用されなかった */
      }
    }
    inner.push({ type: rt.TransactionType, account: rt.Account, delegate: rt.Delegate, code, hash: txIDs[i] });
  }
  return { ...res, inner, fee: prepared.Fee };
}

const decodeAccount = (a: string) => decodeAccountID(a);

// ---------------------------------------------------------------- 台帳の読み取り

/** 検証済みの最新の台帳の close_time（Ripple 時刻・秒） */
export async function ledgerTime(client: Client): Promise<number> {
  const r = await client.request({ command: 'ledger', ledger_index: 'validated' });
  return r.result.ledger.close_time;
}

/** 台帳の時刻が t（Ripple 時刻）を過ぎるまで待つ */
export async function waitUntil(client: Client, t: number, label = ''): Promise<void> {
  process.stdout.write(`  台帳の時刻が ${label || t} を過ぎるのを待っています`);
  for (;;) {
    const now = await ledgerTime(client);
    if (now > t) break;
    process.stdout.write('.');
    await sleep(3000);
  }
  process.stdout.write('\n');
}

/** 台帳の時刻（Unix 秒）。Price Oracle の LastUpdateTime は Unix 時刻 */
export async function ledgerUnixTime(client: Client): Promise<number> {
  return rippleTimeToUnixTime(await ledgerTime(client)) / 1000;
}

/** meta から作られたオブジェクトの LedgerIndex を探す */
export function createdIndex(meta: Tx | undefined, type: string): string | undefined {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const n = meta?.AffectedNodes?.find((x: any) => x.CreatedNode?.LedgerEntryType === type);
  return n?.CreatedNode?.LedgerIndex;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function ledgerEntry(client: Client, req: Tx): Promise<any | undefined> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r: any = await client.request({ command: 'ledger_entry', ledger_index: 'validated', ...req } as never);
    return r.result.node;
  } catch {
    return undefined;
  }
}

/** MPT の保有額（基本単位）。MPToken がなければ undefined */
export async function mptBalance(client: Client, issuanceId: string, account: string): Promise<number | undefined> {
  const n = await ledgerEntry(client, { mptoken: { mpt_issuance_id: issuanceId, account } });
  return n ? Number(n.MPTAmount ?? 0) : undefined;
}

export async function mptIssuance(client: Client, issuanceId: string) {
  return ledgerEntry(client, { mpt_issuance: issuanceId });
}

/** 給付MPTと同じ形の MPT を発行する（CanEscrow・CanTransfer・RequireAuth・CanClawback、AssetScale 2） */
export async function createMpt(client: Client, issuer: Wallet, extra: Tx = {}): Promise<{ id: string; r: TxOutcome }> {
  const r = await send(client, issuer, {
    TransactionType: 'MPTokenIssuanceCreate',
    Account: issuer.address,
    Flags: MPT.CanEscrow | MPT.CanTransfer | MPT.RequireAuth | MPT.CanClawback,
    AssetScale: 2,
    MaximumAmount: '100000',
    MPTokenMetadata: hex(JSON.stringify({ donor: 'test', cond: 'check_xrpl' })),
    ...extra,
  });
  return { id: r.meta?.mpt_issuance_id, r };
}

/** 保有の申し込み（holder）と許可（issuer）の2段 */
export async function authorizeMpt(client: Client, issuer: Wallet, id: string, holder: Wallet): Promise<void> {
  const a = await send(client, holder, { TransactionType: 'MPTokenAuthorize', Account: holder.address, MPTokenIssuanceID: id });
  const b = await send(client, issuer, { TransactionType: 'MPTokenAuthorize', Account: issuer.address, MPTokenIssuanceID: id, Holder: holder.address });
  if (a.code !== 'tesSUCCESS' || b.code !== 'tesSUCCESS') throw new Error(`保有の許可に失敗：${a.code} / ${b.code}`);
}

// ---------------------------------------------------------------- amendment とリザーブ（T0）

/** amendment の ID は名前の SHA-512Half */
const amendmentId = (name: string) => createHash('sha512').update(name).digest('hex').slice(0, 64).toUpperCase();
const AMENDMENTS_INDEX = '7DB0788C020F02780A673DC74757F23823FA3014C1866E72CC4CD8B226CD6EF4';

export async function checkAmendments(client: Client, ck: Checker, names: string[]): Promise<void> {
  const node = await ledgerEntry(client, { index: AMENDMENTS_INDEX });
  const enabled = new Set<string>(node?.Amendments ?? []);
  for (const n of names) {
    const on = enabled.has(amendmentId(n));
    ck.assert('T0-1', `amendment ${n} が有効`, on, on ? 'enabled' : '無効');
  }
}

export async function recordReserve(client: Client, ck: Checker): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r: any = await client.request({ command: 'server_info' });
  const v = r.result.info.validated_ledger;
  ck.record('T0-2', 'リザーブ', `reserve_base ${v.reserve_base_xrp} XRP ／ reserve_inc ${v.reserve_inc_xrp} XRP ／ rippled ${r.result.info.build_version}`);
}

// ---------------------------------------------------------------- 記録

export type Expect = 'success' | 'reject' | { reject: string };
type Verdict = '✅' | '⚠️' | '❌' | 'ℹ️';

interface Row {
  id: string;
  title: string;
  expect: string;
  result: string;
  hash?: string;
  verdict: Verdict;
  note?: string;
}

export class Checker {
  readonly rows: Row[] = [];
  readonly accounts: Record<string, string> = {};

  constructor(readonly script: string) {}

  /** トランザクションの結果を期待と照らす */
  tx(id: string, title: string, expect: Expect, r: TxOutcome, note?: string): boolean {
    const code = r.code;
    let verdict: Verdict;
    let exp: string;
    if (expect === 'success') {
      exp = 'tesSUCCESS';
      verdict = code === 'tesSUCCESS' ? '✅' : '❌';
    } else if (expect === 'reject') {
      exp = '拒否';
      verdict = code === 'tesSUCCESS' ? '❌' : code.startsWith('autofill失敗') ? '⚠️' : '✅';
    } else {
      exp = `拒否（${expect.reject}）`;
      verdict = code === expect.reject ? '✅' : code === 'tesSUCCESS' ? '❌' : '⚠️';
    }
    this.push({ id, title, expect: exp, result: code, hash: r.hash, verdict, note });
    return code === 'tesSUCCESS';
  }

  /** 台帳の状態を読んで確かめる */
  assert(id: string, title: string, ok: boolean, detail: string): boolean {
    this.push({ id, title, expect: '—', result: detail, verdict: ok ? '✅' : '❌' });
    return ok;
  }

  /** 判定せずに値を残す */
  record(id: string, title: string, value: string, hash?: string): void {
    this.push({ id, title, expect: '記録', result: value, hash, verdict: 'ℹ️' });
  }

  private push(row: Row): void {
    this.rows.push(row);
    const h = row.hash ? `  ${row.hash.slice(0, 8)}…` : '';
    console.log(`${row.verdict} ${row.id.padEnd(6)} ${row.title} → ${row.result}${h}${row.note ? `（${row.note}）` : ''}`);
  }

  /** 一覧を表示し、results/<スクリプト名>.json に書き出す */
  finish(): void {
    const count = (v: Verdict) => this.rows.filter((r) => r.verdict === v).length;
    console.log(`\n== ${this.script}：✅ ${count('✅')} ／ ⚠️ ${count('⚠️')} ／ ❌ ${count('❌')} ／ ℹ️ ${count('ℹ️')}`);
    mkdirSync(RESULTS_DIR, { recursive: true });
    const file = resolve(RESULTS_DIR, `${this.script}.json`);
    writeFileSync(
      file,
      JSON.stringify(
        {
          script: this.script,
          network: TESTNET_WSS,
          ranAt: new Date().toISOString(),
          accounts: this.accounts,
          rows: this.rows.map((r) => ({ ...r, url: r.hash ? `${EXPLORER}/${r.hash}` : undefined })),
        },
        null,
        2,
      ) + '\n',
    );
    console.log(`結果：${file}`);
  }
}

/** スクリプトの雛形：接続 → 本体 → 記録の書き出し → 切断 */
export async function run(scriptUrl: string, body: (client: Client, ck: Checker) => Promise<void>): Promise<void> {
  const name = basename(new URL(scriptUrl).pathname, '.ts');
  const ck = new Checker(name);
  const client = await connect();
  console.log(`== ${name}（${TESTNET_WSS}）`);
  try {
    await recordReserve(client, ck);
    await body(client, ck);
  } catch (e) {
    console.error('途中で止まりました：', e);
    ck.record('ERROR', '途中で止まった', String((e as Error).message ?? e));
    process.exitCode = 1;
  } finally {
    ck.finish();
    await client.disconnect();
  }
}

/** 作ったアカウントを記録に残す */
export function noteAccounts(ck: Checker, ws: Record<string, Wallet>): void {
  for (const [k, w] of Object.entries(ws)) ck.accounts[k] = w.address;
}
