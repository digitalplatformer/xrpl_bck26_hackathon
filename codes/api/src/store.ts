/**
 * API のデータベース（台帳の外の記録）。SQL は方言のない一般的なものだけを書く（README）。
 * 入れ子の値は JSON の文字列で持つ。
 */
import type { Database } from "./db.ts";
import { JOURNAL_TABLE } from "./journal.ts";
import { PEOPLE_TABLE } from "./people.ts";

const TABLES = [
  // 受付した市民。start_time は1日目の開始（Ripple の時刻）
  `CREATE TABLE IF NOT EXISTS citizens (id TEXT PRIMARY KEY, shelter_id TEXT NOT NULL, address TEXT NOT NULL,
    start_time INTEGER NOT NULL, days INTEGER NOT NULL, loc_expiration INTEGER NOT NULL, created_at TEXT NOT NULL)`,
  // 給付エスクロー。state：pending・finished・cancelled
  `CREATE TABLE IF NOT EXISTS escrows (id TEXT PRIMARY KEY, citizen_id TEXT NOT NULL, shelter_id TEXT NOT NULL, day INTEGER NOT NULL,
    owner TEXT NOT NULL, sequence INTEGER NOT NULL, amount REAL NOT NULL, finish_after INTEGER NOT NULL, cancel_after INTEGER NOT NULL,
    state TEXT NOT NULL, hash TEXT)`,
  // 希望用品の申告。state：requested・ordered・excluded。staff_id は代表者が代わりに入力したとき
  `CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, citizen_id TEXT NOT NULL, shelter_id TEXT NOT NULL, items TEXT NOT NULL,
    staff_id TEXT, state TEXT NOT NULL, created_at TEXT NOT NULL)`,
  // 19:00 の発注
  `CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, shelter_id TEXT NOT NULL, plan TEXT NOT NULL, created_at TEXT NOT NULL)`,
  // 配達。state：ordered・received。redemption_id は換金済みのとき
  `CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, order_id TEXT NOT NULL, shelter_id TEXT NOT NULL, supplier_id TEXT NOT NULL,
    plan TEXT NOT NULL, state TEXT NOT NULL, settlement TEXT, exchange_hash TEXT, closed_at TEXT, redemption_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS redemptions (id TEXT PRIMARY KEY, supplier_id TEXT NOT NULL, plan TEXT NOT NULL, hash TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS allocations (id TEXT PRIMARY KEY, shelter_id TEXT NOT NULL, amount REAL NOT NULL, donations TEXT NOT NULL,
    hash TEXT NOT NULL, created_at TEXT NOT NULL)`,
  // 翌日の配達の割り振り（11）。log は需要・条件・割り当て・ACK/NACK の全回分
  `CREATE TABLE IF NOT EXISTS dispatches (id TEXT PRIMARY KEY, plan_hash TEXT NOT NULL, log TEXT NOT NULL, created_at TEXT NOT NULL)`,
  // 事業者のエージェントの条件（在庫・回れる数・行けない避難所）。ないときは SETTINGS の既定値
  `CREATE TABLE IF NOT EXISTS supplier_offers (supplier_id TEXT PRIMARY KEY, stock TEXT NOT NULL, max_stops INTEGER NOT NULL, exclude TEXT NOT NULL)`,
  // 被害スコアの履歴（足すだけ。07）
  `CREATE TABLE IF NOT EXISTS scores (district TEXT NOT NULL, from_at TEXT NOT NULL, score REAL NOT NULL)`,
  // デモの状態（いま何日目か など）。key は world ごとに分ける
  `CREATE TABLE IF NOT EXISTS demo_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  // IDブリッジ：PPID ごとに1つのアドレス（07）
  `CREATE TABLE IF NOT EXISTS id_links (ppid TEXT PRIMARY KEY, address TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, created_at TEXT NOT NULL)`,
  // 避難所が在所者に物資を渡した記録（台帳には書かない）
  `CREATE TABLE IF NOT EXISTS distributions (order_id TEXT NOT NULL, citizen_id TEXT NOT NULL, shelter_id TEXT NOT NULL, given_at TEXT NOT NULL)`,
];

/** 後から足した列。すでにあるデータベースには ALTER TABLE で足す（列があれば失敗するので無視する） */
const COLUMNS = [
  // 給付エスクローを完了・取り消した取引（sendMany の Batch のハッシュ）
  "ALTER TABLE escrows ADD COLUMN finish_hash TEXT",
  "ALTER TABLE escrows ADD COLUMN cancel_hash TEXT",
  // 届いた分の集金の取引（JSON の配列）
  "ALTER TABLE deliveries ADD COLUMN collect_hashes TEXT",
  // 割り振り（11）。dispatch_id が空の発注は、まだ事業者に割り振っていない
  "ALTER TABLE orders ADD COLUMN dispatch_id TEXT",
  "ALTER TABLE deliveries ADD COLUMN dispatch_id TEXT",
];

export async function migrate(db: Database): Promise<void> {
  for (const sql of [...TABLES, JOURNAL_TABLE, PEOPLE_TABLE]) await db.query(sql);
  for (const sql of COLUMNS) {
    try {
      await db.query(sql);
    } catch {
      // すでに列がある
    }
  }
}

/** 接頭辞と通し番号の ID（R-0001 など） */
export async function nextId(db: Database, table: string, prefix: string): Promise<string> {
  const [row] = await db.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
  return `${prefix}-${String(Number(row?.n ?? 0) + 1).padStart(4, "0")}`;
}

export const nowIso = () => new Date().toISOString();
