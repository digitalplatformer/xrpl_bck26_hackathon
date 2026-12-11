/**
 * 受付に来た人（IDブリッジの照会）。名前と生年月日で探し、いなければその場でアカウントを作る。
 * - setup が前もって作った市民（C01〜C06）は config の CITIZEN_PROFILES で探す
 * - それ以外の人は、鍵をその場で作り、ローカルフォーセットから XRP を送って台帳にアカウントを作る（C07 から番号を振る）
 * - その場で作った人の鍵はデータベースの people の表に残す（市町村が預かる形。デモなので平文）。API の起動時に読み込む
 */
import { CITIZEN_PROFILES } from "@bck2026/config";
import { Wallet, xrpToDrops } from "xrpl";
import type { Database } from "./db.ts";
import type { Ledger } from "./ledger.ts";
import { type Deps, verifyIdentity } from "./services.ts";
import { txLink } from "./ledger.ts";
import { nowIso } from "./store.ts";

export const PEOPLE_TABLE = `CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT NOT NULL, birth TEXT NOT NULL,
  how TEXT NOT NULL, address TEXT NOT NULL, seed TEXT NOT NULL, created_at TEXT NOT NULL)`;

/** その場で作るアカウントに送る XRP。リザーブ 1 ＋ 所有物（Credential 2・委任 2・MPToken 1）× 0.2 = 2（setup の市民と同じ） */
const NEW_ACCOUNT_XRP = 2;

export interface Person {
  id: string;
  name: string;
  en?: string;
  birth: string;
  how: "phone" | "card";
}

interface PersonRow {
  id: string;
  name: string;
  birth: string;
  how: string;
  address: string;
  seed: string;
}

/** 名前の比べ方：空白を除き、大文字・小文字を区別しない。英語の名前は姓と名の順を問わない */
const norm = (s: string) => s.replace(/\s|　/g, "").toLowerCase();
const namesOf = (p: Person) => [p.name, p.en, p.en?.split(/\s+/).reverse().join(" ")].filter((x): x is string => !!x).map(norm);

/** その場で作った人を台帳の包みに読み込む（API の起動時） */
export async function loadPeople(db: Database, ledger: Ledger): Promise<number> {
  const rows = await db.query<PersonRow>("SELECT * FROM people");
  for (const r of rows) register(ledger, r);
  return rows.length;
}

function register(ledger: Ledger, r: Pick<PersonRow, "id" | "address" | "seed">) {
  ledger.register(`citizens.${r.id}`, r.seed);
  ledger.world.accounts.citizens[r.id] = r.address;
}

/** 受付できる人の一覧（画面の名前の表に足す）。鍵は返さない */
export async function listPeople(d: Deps): Promise<Person[]> {
  const fixed = Object.entries(CITIZEN_PROFILES)
    .filter(([id]) => id in d.ledger.world.accounts.citizens)
    .map(([id, p]) => ({ id, ...p }));
  const rows = await d.db.query<PersonRow>("SELECT id, name, birth, how FROM people ORDER BY id");
  return [...fixed, ...rows.map((r) => ({ id: r.id, name: r.name, birth: r.birth, how: r.how as Person["how"] }))];
}

/** 次の ID（C07 から）。setup の市民とその場で作った人の番号の続き */
function nextId(ledger: Ledger): string {
  const max = Math.max(0, ...Object.keys(ledger.world.accounts.citizens).map((id) => Number(id.replace(/^C/, "")) || 0));
  return `C${String(max + 1).padStart(2, "0")}`;
}

/**
 * IDブリッジの照会：名前と生年月日の人を探し、いなければその場でアカウントを作る。続けて本人確認の Credential を出す
 * （同じ人には1回だけ。verifyIdentity）
 */
export async function identify(d: Deps, body: { name: string; birth: string; how?: "phone" | "card" }) {
  const name = String(body.name ?? "").trim();
  const birth = String(body.birth ?? "");
  const people = await listPeople(d);
  let person = people.find((p) => p.birth === birth && namesOf(p).includes(norm(name)));
  let account: ReturnType<typeof txLink> | undefined;
  if (!person) {
    // その場でアカウントを作る：鍵を作り、ローカルフォーセットから XRP を送る（受け取ったときにアカウントができる）
    const id = nextId(d.ledger);
    const w = Wallet.generate();
    const faucet = d.ledger.wallet("faucet");
    const r = await d.ledger.submit(faucet, { TransactionType: "Payment", Account: faucet.address, Destination: w.address, Amount: xrpToDrops(NEW_ACCOUNT_XRP) }, "アカウントの作成");
    const how = body.how ?? "card";
    await d.db.query("INSERT INTO people (id, name, birth, how, address, seed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, name, birth, how, w.address, w.seed!, nowIso()]);
    register(d.ledger, { id, address: w.address, seed: w.seed! });
    person = { id, name, birth, how };
    account = txLink(r.hash);
  }
  const verified = await verifyIdentity(d, { ppid: `P-${person.id}`, citizenId: person.id });
  return { citizenId: person.id, person, created: !!account, account: account ?? null, ...verified };
}

/** 受け取り方を変える（受付で選び直したとき）。その場で作った人だけ記録する */
export async function setHow(db: Database, citizenId: string, how: string | undefined) {
  if (how === "phone" || how === "card") await db.query("UPDATE people SET how = ? WHERE id = ?", [how, citizenId]);
}
