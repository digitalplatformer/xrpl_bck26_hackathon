import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { openSqlite, type Database } from "./db.ts";

describe("GET /health", () => {
  let db: Database | undefined;

  afterEach(async () => {
    await db?.close();
    db = undefined;
  });

  it("データベースに接続できれば 200 と ok を返す", async () => {
    db = openSqlite(":memory:");
    const res = await createApp(db).request("/health");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", database: "ok" });
  });

  it("データベースが応答しなければ 503 を返す", async () => {
    const broken: Database = {
      query: async () => {
        throw new Error("接続できない");
      },
      close: async () => {},
    };
    const res = await createApp(broken).request("/health");

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "error", database: "error" });
  });
});
