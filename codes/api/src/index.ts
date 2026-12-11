import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { openSqlite } from "./db.ts";
import { openLedger } from "./ledger.ts";
import { openMockLedger } from "./mock-ledger.ts";
import { seed } from "./seed.ts";
import { loadPeople } from "./people.ts";
import { migrate } from "./store.ts";
import { loadWorld } from "./world.ts";

const port = Number(process.env.PORT ?? 8787);
const databasePath = process.env.DATABASE_PATH ?? "data/api.sqlite3";

// MOCK_LEDGER=1 のときは偽の台帳（Testnet と setup なしで画面を動かす。mock-ledger.ts）
const mock = process.env.MOCK_LEDGER === "1";
// 台帳の設定（world.json）。なくても起動は続ける
const { world, message: worldMessage } = mock ? { world: undefined, message: "偽の台帳で動かします（MOCK_LEDGER=1）" } : loadWorld();
console.log(worldMessage);

const db = openSqlite(databasePath);
await migrate(db);
const ledger = mock ? openMockLedger() : world ? openLedger(world) : undefined;
// 受付でその場で作った市民の鍵を読み込む（people.ts）
if (ledger) {
  const n = await loadPeople(db, ledger);
  if (n) console.log(`その場で受け付けた市民 ${n}人の鍵を読み込みました`);
}
// 偽の台帳は起動ごとに空なので、Testnet の seed（pnpm api:seed）と同じ在所者を先に受け付けておく
if (mock && ledger) await seed(db, ledger);
const app = createApp(db, ledger);

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`api: http://localhost:${info.port}（DB: ${databasePath}）`);
});

const shutdown = () => {
  server.close(() => {
    void db.close().then(() => process.exit(0));
  });
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
