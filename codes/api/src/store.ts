/**
 * API のデータベース（台帳の外の記録）。SQL は方言のない一般的なものだけを書く（README）。
 * 入れ子の値は JSON の文字列で持つ。
 */
import type { Database } from "./db.ts";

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
  // 被害スコアの履歴（足すだけ。07）
  `CREATE TABLE IF NOT EXISTS scores (district TEXT NOT NULL, from_at TEXT NOT NULL, score REAL NOT NULL)`,
  // IDブリッジ：PPID ごとに1つのアドレス（07）
  `CREATE TABLE IF NOT EXISTS id_links (ppid TEXT PRIMARY KEY, address TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, created_at TEXT NOT NULL)`,
];

export async function migrate(db: Database): Promise<void> {
  for (const sql of TABLES) await db.query(sql);
}

/** 接頭辞と通し番号の ID（R-0001 など） */
export async function nextId(db: Database, table: string, prefix: string): Promise<string> {
  const [row] = await db.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
  return `${prefix}-${String(Number(row?.n ?? 0) + 1).padStart(4, "0")}`;
}

export const nowIso = () => new Date().toISOString();
