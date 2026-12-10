import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/**
 * データベースへの接続。
 * 後で PostgreSQL に差し替えるので、呼び出し側はこのインターフェースだけを使い、
 * SQL は方言のない一般的なものだけを書く。
 * 非同期にしてあるのは、PostgreSQL のドライバが非同期のため。
 */
export interface Database {
  query<T = Record<string, unknown>>(sql: string, params?: SQLInputValue[]): Promise<T[]>;
  close(): Promise<void>;
}

/** SQLite（Node.js 組み込みの node:sqlite）の実装。`:memory:` も使える。 */
export function openSqlite(path: string): Database {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);

  return {
    async query<T>(sql: string, params: SQLInputValue[] = []) {
      return db.prepare(sql).all(...params) as T[];
    },
    async close() {
      db.close();
    },
  };
}
