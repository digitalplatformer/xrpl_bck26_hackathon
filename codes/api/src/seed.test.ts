import { afterEach, expect, it, vi } from "vitest";
import { openSqlite } from "./db.ts";
import { openMockLedger } from "./mock-ledger.ts";
import { seed } from "./seed.ts";
import { cancelExpired } from "./services.ts";
import { migrate } from "./store.ts";

afterEach(() => vi.useRealTimers());

it("C02・C03 を S01 に受け付け、流し直しても二重に受け付けない", async () => {
  const db = openSqlite(":memory:");
  await migrate(db);
  const ledger = openMockLedger();
  const logs: string[] = [];
  const list = [
    { shelterId: "S01", citizenId: "C02" },
    { shelterId: "S01", citizenId: "C03" },
  ];
  await seed(db, ledger, { list, log: (s) => logs.push(s) });
  await seed(db, ledger, { list, log: (s) => logs.push(s) });
  const rows = await db.query<{ id: string; shelter_id: string }>("SELECT id, shelter_id FROM citizens ORDER BY id");
  expect(rows).toEqual([{ id: "C02", shelter_id: "S01" }, { id: "C03", shelter_id: "S01" }]);
  const [e] = await db.query<{ n: number }>("SELECT COUNT(*) AS n FROM escrows");
  expect(Number(e?.n)).toBe(10);
  expect(logs.filter((s) => s.includes("すでに"))).toHaveLength(2);
});

it("C04 の給付エスクローは1分ほどで期限が切れ、キーパーが戻せる（C02・C03 のはまだ切れない）", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const db = openSqlite(":memory:");
  await migrate(db);
  const ledger = openMockLedger();
  await seed(db, ledger, { log: () => {} });
  vi.setSystemTime(Date.now() + 70_000);
  const r = await cancelExpired({ db, ledger });
  expect(r.cancelled.map((c) => c.citizenId)).toEqual(["C04", "C04"]);
});
