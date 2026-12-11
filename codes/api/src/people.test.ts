import { expect, it } from "vitest";
import { createApp } from "./app.ts";
import { openSqlite } from "./db.ts";
import { openMockLedger } from "./mock-ledger.ts";
import { loadPeople } from "./people.ts";
import { migrate } from "./store.ts";

async function setup() {
  const db = openSqlite(":memory:");
  await migrate(db);
  const ledger = openMockLedger();
  const app = createApp(db, ledger);
  const post = async (path: string, body: unknown) => {
    const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { db, ledger, app, post };
}

it("登録のない人は、その場でアカウントを作って C07 を振り、本人確認まで進める", async () => {
  const { ledger, post, app } = await setup();
  const r = await post("/id-bridge/people", { name: "山田 花子", birth: "19800101" });
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ citizenId: "C07", created: true, already: false });
  expect(ledger.world.accounts.citizens.C07).toBe(ledger.address("citizens.C07"));
  // 同じ名前と生年月日なら同じ人（二重に作らない）
  const again = await post("/id-bridge/people", { name: "山田花子", birth: "19800101" });
  expect(again.body).toMatchObject({ citizenId: "C07", created: false, already: true });
  // 一覧に出る（鍵は出さない）
  const people = (await (await app.request("/people")).json()) as any[];
  expect(people.find((p) => p.id === "C07")).toEqual({ id: "C07", name: "山田 花子", birth: "19800101", how: "card" });
  expect(JSON.stringify(people)).not.toContain("seed");
});

it("setup の市民は、英語の名前（姓名の順は問わない）でも見つかる", async () => {
  const { post } = await setup();
  expect((await post("/id-bridge/people", { name: "Suzuki Hikari", birth: "19900510" })).body).toMatchObject({ citizenId: "C01", created: false });
  expect((await post("/id-bridge/people", { name: "鈴木ひかり", birth: "19900511" })).body).toMatchObject({ citizenId: "C07", created: true });
});

it("その場で作った人は受付でき、API を起動し直しても鍵を読み込む", async () => {
  const { db, post } = await setup();
  await post("/id-bridge/people", { name: "Taro Yamada", birth: "19700707" });
  const r = await post("/shelters/S02/receptions", { citizenId: "C07", how: "phone" });
  expect(r.status).toBe(200);
  // S02 の給付用は 10 なので5日で受け付ける
  expect(r.body.days).toBe(5);
  expect((await db.query<{ how: string }>("SELECT how FROM people WHERE id = 'C07'"))[0]!.how).toBe("phone");
  // 起動し直し：新しい台帳の包みに、データベースから鍵を読み込む
  const ledger2 = openMockLedger();
  expect(await loadPeople(db, ledger2)).toBe(1);
  expect(ledger2.world.accounts.citizens.C07).toBeDefined();
});

it("給付用の残高が5日分に足りなければ、足りる日数で受け付け、0日分なら断る", async () => {
  const { post } = await setup();
  for (const [n, b] of [["A", "19700101"], ["B", "19700102"], ["C", "19700103"], ["D", "19700104"]]) await post("/id-bridge/people", { name: n, birth: b });
  // S03 の給付用は 10。C06（seed なし）の分は使っていないので 10 から
  expect((await post("/shelters/S03/receptions", { citizenId: "C07", days: 3 })).body.days).toBe(3);
  expect((await post("/shelters/S03/receptions", { citizenId: "C08" })).body.days).toBe(5);
  expect((await post("/shelters/S03/receptions", { citizenId: "C09" })).body.days).toBe(2);
  expect((await post("/shelters/S03/receptions", { citizenId: "C10" })).status).toBe(409);
});
