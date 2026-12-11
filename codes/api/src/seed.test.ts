import { afterEach, expect, it, vi } from "vitest";
import { openSqlite } from "./db.ts";
import { openMockLedger } from "./mock-ledger.ts";
import { balance, withJournal } from "./journal.ts";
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
  // 給付用の残高は仕訳から出す：補充 30 − 給付エスクロー（C02 5・C03 5・C04 2）= 18
  const benefit = ledger.world.accounts.shelters.S01.benefit;
  expect(await balance(db, ledger.world, benefit, "city")).toBe(18);
  // 基金の受け取り用から避難所へ配分した分（在所者1人あたり 2）
  expect(await balance(db, ledger.world, ledger.world.accounts.shelters.S02.shelter, "fund")).toBe(2);
  vi.setSystemTime(Date.now() + 70_000);
  const r = await cancelExpired({ db, ledger: withJournal(db, ledger) });
  expect(r.cancelled.map((c) => c.citizenId)).toEqual(["C04", "C04"]);
  // 失効した C04 の2本が給付用に戻る
  expect(await balance(db, ledger.world, benefit, "city")).toBe(20);
});

it("並行に残高を読んでも、最初の残高は1回だけ入る", async () => {
  const db = openSqlite(":memory:");
  await migrate(db);
  const ledger = openMockLedger();
  const all = await Promise.all(Array.from({ length: 10 }, () => balance(db, ledger.world, ledger.world.accounts.ownFunds, "rlusd")));
  expect(new Set(all)).toEqual(new Set([100]));
});
