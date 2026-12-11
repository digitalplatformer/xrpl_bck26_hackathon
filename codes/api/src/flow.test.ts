/**
 * ②〜⑧の流れを、台帳の代わりの偽物（送った取引を記録するだけ）で通す。
 * Testnet には送らない。送る取引の形（誰が、何を、委任か、Memo）と、データベースの記録を確かめる。
 */
import type { World } from "@bck2026/config";
import { decodeMemo, type Tx } from "@bck2026/xrpl-kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Wallet, convertStringToHex } from "xrpl";
import { createApp } from "./app.ts";
import { type Database, openSqlite } from "./db.ts";
import type { Ledger } from "./ledger.ts";
import { SETTINGS } from "./services.ts";
import { setBalance } from "./journal.ts";
import { migrate } from "./store.ts";

const KEYS = [
  "donor", "issuer", "ownFunds", "fundReceiver", "keeper", "idBridge", "damageOracle",
  ...["S01", "S02", "S03"].flatMap((s) => ["shelter", "reception", "benefit"].map((r) => `shelters.${s}.${r}`)),
  "suppliers.W01", "suppliers.W02", "citizens.C01", "citizens.C02",
];

interface Sent { kind: "tx" | "batch"; signer: string; txs: Tx[]; signers: string[] }

function fakeLedger(world: World, wallets: Record<string, Wallet>, state: { now: number; balances: Map<string, number>; creds: Map<string, Tx[]> }) {
  const sent: Sent[] = [];
  let seq = 100;
  let n = 0;
  const hash = () => `H${String(++n).padStart(63, "0")}`;
  const client = {
    isConnected: () => true,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async request(req: any) {
      if (req.command === "ledger_entry" && req.mptoken) {
        const v = state.balances.get(`${req.mptoken.mpt_issuance_id}:${req.mptoken.account}`);
        if (v === undefined) throw Object.assign(new Error("entryNotFound"), { data: { error: "entryNotFound" } });
        return { result: { node: { MPTAmount: String(Math.round(v * 100)) } } };
      }
      if (req.command === "account_objects") return { result: { account_objects: state.creds.get(req.account) ?? [] } };
      throw new Error(`偽の台帳が知らない要求：${req.command}`);
    },
  };
  const ledger: Ledger = {
    world,
    wallet: (k) => wallets[k]!,
    address: (k) => wallets[k]!.address,
    register: (k, seed) => void (wallets[k] = Wallet.fromSeed(seed)),
    client: async () => client as never,
    now: async () => state.now,
    closedAt: async () => new Date("2026-12-10T00:05:00Z"),
    async submit(signer, tx) {
      sent.push({ kind: "tx", signer: signer.address, txs: [tx], signers: [] });
      return { code: "tesSUCCESS", hash: hash() };
    },
    async batch(outer, inners, signers) {
      sent.push({ kind: "batch", signer: outer.address, txs: inners, signers: signers.map((w) => w.address) });
      const raws = inners.map((t) => ({ RawTransaction: { ...t, Sequence: seq++ } }));
      return { code: "tesSUCCESS", hash: hash(), ledgerIndex: 10, tx: { RawTransactions: raws }, inner: inners.map(() => ({ type: "", account: "", code: "tesSUCCESS", hash: hash() })), ok: true, applied: inners.length, unverified: 0 };
    },
    async sendMany(outer, txs, label) {
      const out = [];
      for (let i = 0; i < txs.length; i += 8) {
        const chunk = txs.slice(i, i + 8);
        const r = chunk.length === 1 ? await ledger.submit(outer, chunk[0]!, label) : await ledger.batch(outer, chunk, [], label);
        out.push({ hash: r.hash! });
      }
      return out;
    },
  };
  return { ledger, sent };
}

let db: Database;
let app: ReturnType<typeof createApp>;
let sent: Sent[];
let w: Record<string, Wallet>;
let state: { now: number; balances: Map<string, number>; creds: Map<string, Tx[]> };
const CITY = "CITY0000";
const FUND = "FUND0000";

const post = async (path: string, body?: unknown) => {
  const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  return { status: res.status, body: (await res.json()) as any };
};

beforeEach(async () => {
  w = Object.fromEntries(KEYS.map((k) => [k, Wallet.generate()]));
  const future = "2099-01-01T00:00:00Z";
  world = {
    createdAt: "2026-12-10T00:00:00Z",
    accounts: { issuer: w.issuer!.address, idBridge: w.idBridge!.address, citizens: { C01: w["citizens.C01"]!.address, C02: w["citizens.C02"]!.address } },
    mpt: { city: { issuanceId: CITY }, fund: { issuanceId: FUND } },
    shelters: { S01: { name: "A", district: "Z01", damageClass: "small" }, S02: { name: "B", district: "Z02", damageClass: "medium" }, S03: { name: "C", district: "Z03", damageClass: "large" } },
    suppliers: { W01: { name: "W01" }, W02: { name: "W02" } },
    items: ["water", "food", "diaper"],
    multipliers: { small: 1, medium: 1.5, large: 2 },
    deadlines: { discountEnd: future, fundRedeemDeadline: future, t2City: future, cityRedeemDeadline: future },
    donations: [{ id: "DN-001", fundMpt: 10 }, { id: "DN-002", fundMpt: 10 }],
    demo: { dailyBenefitUsd: 1, amountScale: 1 },
  } as unknown as World;
  state = { now: 1000, balances: new Map(), creds: new Map() };
  const f = fakeLedger(world, w, state);
  sent = f.sent;
  db = openSqlite(":memory:");
  await migrate(db);
  app = createApp(db, f.ledger);
  // 給付用の残高（setup の補充の分）。受付は、給付用の残高で出せる日数までしか受け付けない
  for (const sid of ["S01", "S02", "S03"]) await setBal("city", w[`shelters.${sid}.benefit`]!.address, 20);
});
afterEach(async () => db.close());

const c1 = () => w["citizens.C01"]!.address;
/** 残高はデータベースの仕訳から出す（journal.ts）ので、テストでも仕訳に入れる */
let world: World;
const setBal = (asset: "city" | "fund", account: string, value: number) => setBalance(db, world, account, asset, value);
const s03 = () => w["shelters.S03.shelter"]!.address;

/** 本人確認 → 受付（S03、被害大）まで進める */
async function registerC01(days = 5) {
  await post("/id-bridge/verifications", { ppid: "P-1", citizenId: "C01" });
  state.creds.set(c1(), [{ Issuer: w.idBridge!.address, CredentialType: convertStringToHex("FLOOD26:ID:VERIFIED"), Flags: 0 }]);
  return post("/shelters/S03/receptions", { citizenId: "C01", days });
}

describe("IDブリッジ", () => {
  it("PPID ごとに1つのアドレスにだけ本人確認の Credential を出す", async () => {
    expect((await post("/id-bridge/verifications", { ppid: "P-1", citizenId: "C01" })).status).toBe(200);
    expect(sent[0]!.txs[0]).toMatchObject({ TransactionType: "CredentialCreate", Account: w.idBridge!.address, Subject: c1() });
    expect((await post("/id-bridge/verifications", { ppid: "P-1", citizenId: "C02" })).status).toBe(409);
  });
});

describe("② 受付", () => {
  it("委任・保有の準備・所在と給付エスクローを、受付端末が送る", async () => {
    const r = await registerC01(5);
    expect(r.status).toBe(200);
    const b2 = sent.filter((s) => s.kind === "batch").at(-1)!;
    expect(b2.signer).toBe(w["shelters.S03.reception"]!.address);
    expect(b2.signers).toEqual([c1()]);
    expect(b2.txs.map((t) => t.TransactionType)).toEqual(["CredentialCreate", "CredentialAccept", "CredentialAccept", ...Array(5).fill("EscrowCreate")]);
    expect(b2.txs[3]).toMatchObject({ Account: w["shelters.S03.benefit"]!.address, Delegate: w["shelters.S03.reception"]!.address, Destination: c1() });
    expect(r.body.escrows).toHaveLength(5);
  });

  it("本人確認がない人と、有効な所在 Credential を持つ人は受け付けない", async () => {
    expect((await post("/shelters/S03/receptions", { citizenId: "C01" })).status).toBe(400);
    state.creds.set(c1(), [
      { Issuer: w.idBridge!.address, CredentialType: convertStringToHex("FLOOD26:ID:VERIFIED"), Flags: 0x10000 },
      { Issuer: w.issuer!.address, CredentialType: convertStringToHex("FLOOD26:LOC:S01"), Flags: 0x10000, Expiration: 5000 },
    ]);
    expect((await post("/shelters/S03/receptions", { citizenId: "C01" })).status).toBe(409);
  });
});

describe("④〜⑧ 申告から換金まで", () => {
  it("申告 → 発注（給付の完了）→ 受け取り（集金と交換）→ 換金（倍率2）", async () => {
    await registerC01();
    await setBal("city", c1(), 0);
    await setBal("fund", s03(), 2);
    state.now = 1035; // 1日目の FinishAfter（受付の時刻 + 30）の後

    expect((await post("/shelters/S03/requests", { citizenId: "C01", items: { food: 9 } })).body.error).toBe("今日伝えられる量を超えます");
    expect((await post("/shelters/S03/requests", { citizenId: "C01", items: { diaper: 1, water: 2 } })).status).toBe(200);

    const order = await post("/shelters/S03/orders");
    expect(order.body.included).toEqual([{ citizenId: "C01", own: 0.4, fund: 0.2 }]);
    const finish = sent.at(-1)!;
    expect(finish.txs[0]).toMatchObject({ TransactionType: "EscrowFinish", Account: s03(), Owner: w["shelters.S03.benefit"]!.address });

    // 1つの避難所は1つの事業者が届ける（11）。累計が同じなので ID 順で W01
    expect(order.body.deliveries).toHaveLength(1);
    const w01 = order.body.deliveries.find((x: any) => x.supplierId === "W01");
    expect(w01.items).toEqual({ water: 2, diaper: 1 });
    expect(order.body.dispatch.unassigned).toEqual([]);
    const recv = await post(`/shelters/S03/deliveries/${w01.id}/receive`);
    expect(recv.body.settlement).toMatchObject({ city: 0.4, fund: 0.2 });
    const collect = sent.at(-2)!;
    expect(collect.txs[0]).toMatchObject({ TransactionType: "Payment", Account: c1(), Delegate: s03(), Destination: s03() });
    const ex = sent.at(-1)!;
    expect(ex.signers).toEqual([w["suppliers.W01"]!.address]);
    expect(ex.txs.map((t) => t.Amount)).toEqual([{ mpt_issuance_id: CITY, value: "40" }, { mpt_issuance_id: FUND, value: "20" }, "1"]);
    expect(decodeMemo(ex.txs[2]!.Memos[0])).toMatchObject({ type: "delivery", delivery_id: w01.id, shelter_id: "S03", items: [["water", 2], ["diaper", 1]], dispatch_id: order.body.dispatch.id, plan_hash: order.body.dispatch.planHash });

    // 換金の締め切りは設けない：world.json の締め切りを過ぎていても換金できる
    world.deadlines.fundRedeemDeadline = world.deadlines.cityRedeemDeadline = "2000-01-01T00:00:00Z";
    const red = await post("/suppliers/W01/redemptions");
    expect(red.body.city).toMatchObject({ mpt: 0.4, rlusd: 0.8 });
    expect(red.body.fund).toMatchObject({ mpt: 0.2, rlusd: 0.4 });
    const rb = sent.at(-1)!;
    expect(rb.signers).toEqual([w.ownFunds!.address, w.fundReceiver!.address]);
    expect(rb.txs[2]!.Amount.value).toBe("0.80");
    expect(decodeMemo(rb.txs[2]!.Memos[0])).toMatchObject({ type: "redeem", fund: "city", lines: [["S03", "Z03", 86, 2, "0.40"]] });
    // 同じ交換は二度換金しない
    expect((await post("/suppliers/W01/redemptions")).status).toBe(400);

    // 発注の EscrowFinish・受け取りの集金のハッシュと、配布の記録が API に残る
    const citizen = (await (await app.request("/citizens/C01")).json()) as any;
    expect(citizen.escrows[0].state).toBe("finished");
    expect(citizen.escrows[0].finishTransaction.hash).toBe(order.body.escrowFinish[0].hash);
    const dels = (await (await app.request("/shelters/S03/deliveries")).json()) as any[];
    expect(dels.find((x) => x.id === w01.id).collect).toEqual(recv.body.collect);
    await post("/shelters/S03/distributions", { orderId: order.body.orderId, citizenId: "C01", given: true });
    const ov = (await (await app.request("/shelters/S03/overview")).json()) as any;
    expect(ov.distributions).toMatchObject([{ orderId: order.body.orderId, citizenId: "C01" }]);
    await post("/shelters/S03/distributions", { orderId: order.body.orderId, citizenId: "C01", given: false });
    expect(((await (await app.request("/shelters/S03/overview")).json()) as any).distributions).toEqual([]);
  });
});

describe("翌日の配達の割り振り（11）", () => {
  it("DISPATCH_AUTO=0 なら、市町村が割り振るまで配達を作らない", async () => {
    SETTINGS.dispatchAuto = false;
    try {
      await registerC01();
      await setBal("city", c1(), 0);
      state.now = 1035;
      await post("/shelters/S03/requests", { citizenId: "C01", items: { water: 2 } });
      const order = await post("/shelters/S03/orders");
      expect(order.body.deliveries).toEqual([]);
      const x = await post("/municipality/dispatches");
      expect(x.body.assignments).toMatchObject([{ orderId: order.body.orderId, shelterId: "S03", supplierId: "W01", items: { water: 2 } }]);
      expect(x.body.rounds[0].replies).toEqual([{ supplierId: "W01", ack: true }, { supplierId: "W02", ack: true }]);
      expect(((await (await app.request("/shelters/S03/deliveries")).json()) as any[]).map((d) => d.supplierId)).toEqual(["W01"]);
      expect((await post("/municipality/dispatches")).status).toBe(400);
    } finally {
      SETTINGS.dispatchAuto = true;
    }
  });
});

describe("③ 配分・キーパー・Clawback", () => {
  it("受付のあとに基金分を自動で配分する", async () => {
    await setBal("fund", w.fundReceiver!.address, 20);
    await registerC01();
    const pay = sent.at(-1)!;
    expect(pay.signer).toBe(w.fundReceiver!.address);
    expect(pay.txs[0]).toMatchObject({ TransactionType: "Payment", Destination: s03(), Amount: { mpt_issuance_id: FUND, value: "200" } });
  });

  it("在所者数に比例して基金分を配る（減った分だけ）", async () => {
    await registerC01();
    await setBal("fund", w.fundReceiver!.address, 20);
    const r = await post("/municipality/allocations");
    const s3 = r.body.allocations.find((a: any) => a.shelterId === "S03");
    expect(s3).toMatchObject({ residents: 1, amount: 2, donations: ["DN-001"] });
  });

  it("期限を過ぎた給付エスクローをキーパーが取り消す", async () => {
    await registerC01(2);
    state.now = 1030 + 2 * 120 + 31;
    const r = await post("/keeper/cancellations");
    expect(r.body.cancelled).toHaveLength(2);
    expect(sent.at(-1)!.signer).toBe(w.keeper!.address);
    expect(sent.at(-1)!.txs[0]).toMatchObject({ TransactionType: "EscrowCancel", Account: w.keeper!.address });
    const citizen = (await (await app.request("/citizens/C01")).json()) as any;
    expect(citizen.escrows.map((e: any) => e.cancelTransaction.hash)).toEqual([r.body.transactions[0].hash, r.body.transactions[0].hash]);
  });

  it("締め切りの後は避難所に残った分を Clawback し、未配分の基金分を発行用に返す", async () => {
    await setBal("fund", s03(), 1.5);
    await setBal("fund", w.fundReceiver!.address, 8);
    const r = await post("/municipality/clawbacks?force=1");
    expect(r.body.clawbacks).toEqual([{ shelterId: "S03", kind: "fund", amount: 1.5 }]);
    expect(r.body.fundReturned.amount).toBe(8);
  });
});

describe("被害スコア", () => {
  it("初期値は避難所の地区の区分に合わせ、足すと倍率が変わる", async () => {
    const before = await app.request("/rates");
    expect(((await before.json()) as any[]).map((x) => x.multiplier)).toEqual([1, 1.5, 2]);
    await post("/scores", { district: "Z02", score: 74.04 });
    const after = (await (await app.request("/rates")).json()) as any[];
    expect(after[1]).toMatchObject({ score: 74, damageClass: "large", multiplier: 2 });
  });

  it("夜のバッチでその日のスコアを公開し、次の日にする（5日目より先には進めない）", async () => {
    expect(await (await app.request("/demo/day")).json()).toEqual({ day: 1, maxDays: 5 });
    // 1日目の夜：区分ごとの事前データの1日目（小 14.7・中 0・大 100）
    const r = await post("/demo/next-day");
    expect(r.body).toMatchObject({ day: 2, batchOfDay: 1 });
    const rates = (await (await app.request("/rates")).json()) as any[];
    expect(rates.map((x) => [x.score, x.multiplier])).toEqual([[14.7, 1], [0, 1], [100, 2]]);
    for (const day of [3, 4, 5]) expect((await post("/demo/next-day")).body.day).toBe(day);
    expect((await post("/demo/next-day")).status).toBe(409);
  });
});
