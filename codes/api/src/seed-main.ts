/**
 * `pnpm --filter @bck2026/api seed`：Testnet で、デモの前に在所者を先に受け付ける（seed.ts）。
 * API（pnpm api:dev）と同じ DATABASE_PATH に書く。給付エスクローは受付の時刻から数えるので、デモの直前に流す。
 */
import { openSqlite } from "./db.ts";
import { openLedger } from "./ledger.ts";
import { seed } from "./seed.ts";
import { migrate } from "./store.ts";
import { loadWorld } from "./world.ts";

const { world, message } = loadWorld();
if (!world) throw new Error(message);
const db = openSqlite(process.env.DATABASE_PATH ?? "data/api.sqlite3");
await migrate(db);
const ledger = openLedger(world);
await seed(db, ledger, { waitExpiry: true });
await (await ledger.client()).disconnect();
await db.close();
