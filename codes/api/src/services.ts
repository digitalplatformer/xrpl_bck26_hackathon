/**
 * ①〜⑧の処理（spec/overview-flow.html の番号）と、キーパー・Clawback・被害スコア・IDブリッジ。
 * 規則の計算は rules.ts、台帳への送信は ledger.ts。①寄付は setup が行う。
 */
import { type DamageClass, DONATION_MEMO, type ItemCode, type ShelterId, type SupplierId } from "@bck2026/config";
import { type Tx, memo, mpt, mptBalance, rlusd, roundCents } from "@bck2026/xrpl-kit";
import { convertStringToHex } from "xrpl";
import type { Database } from "./db.ts";
import { type Asset, balance } from "./journal.ts";
import { type Ledger, credentialsOf, fromRippleTime, innerSequence, toRippleTime, txLink } from "./ledger.ts";
import {
  type DeliveryPlan,
  type Items,
  type OrderPlan,
  type OrderRequest,
  type ScoreRow,
  type Settlement,
  damageClassOf,
  escrowSchedule,
  planOrder,
  planRedeem,
  scoreAt,
  scoreHistory,
  settleDelivery,
} from "./rules.ts";
import { type Demand, type Offer, type SupplierAgent, negotiate } from "./dispatch.ts";
import { nextId, nowIso } from "./store.ts";

/** 4xx で返すエラー */
export class ApiError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

/** デモの設定。1日の長さと猶予は受付ごとに API が決める（01）。値は環境変数で変えられる */
export const SETTINGS = {
  daySeconds: Number(process.env.DAY_SECONDS ?? 120),
  graceSeconds: Number(process.env.GRACE_SECONDS ?? 30),
  /** 受付の Batch の給付エスクローは5本まで（内側8件の上限。04） */
  maxDays: 5,
  /** 基金分の配分：在所者1人あたり（03。amountScale を掛ける） */
  fundPerPerson: 2,
  /** 事業者の値段（06。仮の値。amountScale を掛ける） */
  prices: { water: 0.1, food: 0.2, diaper: 0.4 } as Record<ItemCode, number>,
  /** 被害スコアの初期値（区分ごと。1日目の昼間、夜のバッチがまだ一度も流れていないときの値。07） */
  initialScores: { small: 22, medium: 47, large: 86 } as Record<DamageClass, number>,
  /**
   * 夜のバッチで公開する被害スコアの事前データ（避難所の区分ごと。N 番目が N日目の夜に決まる値。07）。
   * codes/damege-score の推定結果（results/reference_scores.csv）の、日ごとの peak を正規化した値 ×100。
   * 実際の水害の3日目を1日目とする。大＝sata（2017）、中＝kuma（2020）、小＝hida（2020）。
   * デモの日は maxDays（5）までなので、使うのは4日目の夜の分まで
   */
  scoreByDay: {
    large: [100, 33.2, 33.2, 14.7, 14.7],
    medium: [0, 100, 21.7, 33.2, 33.2],
    small: [14.7, 19.3, 64.2, 21.7, 21.7],
  } as Record<DamageClass, number[]>,
  /** 事業者のエージェントの既定の条件（11。デモの値） */
  supplierOffer: { stock: { water: 500, food: 500, diaper: 200 } as Record<ItemCode, number>, maxStops: 2 },
  /** 発注のたびに割り振りまで進める。0 なら POST /municipality/dispatches を待つ（11） */
  dispatchAuto: process.env.DISPATCH_AUTO !== "0",
};

export const LOC_TYPE = (sid: string) => `FLOOD26:LOC:${sid}`;
export const ID_VERIFIED = "FLOOD26:ID:VERIFIED";
const hex = convertStringToHex;

export interface Deps {
  db: Database;
  ledger: Ledger;
}

const json = <T>(s: string | null | undefined): T => JSON.parse(s ?? "null") as T;
/** 残高は台帳に聞かず、データベースの仕訳（journal.ts）から出す */
const bal = (d: Deps, asset: Asset, account: string) => balance(d.db, d.ledger.world, account, asset);
/** 画面用の読み取りの「いま」。台帳に聞かず手元の時計で出す（台帳の閉じた時刻とは数秒ずれる） */
const localNow = () => toRippleTime(new Date());
const shelterIds = (d: Deps) => Object.keys(d.ledger.world.shelters) as ShelterId[];
const supplierIds = (d: Deps) => Object.keys(d.ledger.world.suppliers) as SupplierId[];
const scale = (d: Deps, v: number) => roundCents(v * d.ledger.world.demo.amountScale);
const cityId = (d: Deps) => d.ledger.world.mpt.city.issuanceId;
const fundId = (d: Deps) => d.ledger.world.mpt.fund.issuanceId;

function assertShelter(d: Deps, sid: string): asserts sid is ShelterId {
  if (!(sid in d.ledger.world.shelters)) throw new ApiError(404, `避難所 ${sid} はありません`);
}
function assertSupplier(d: Deps, wid: string): asserts wid is SupplierId {
  if (!(wid in d.ledger.world.suppliers)) throw new ApiError(404, `事業者 ${wid} はありません`);
}
function citizenKey(d: Deps, cid: string): string {
  if (!(cid in d.ledger.world.accounts.citizens)) throw new ApiError(404, `市民 ${cid} はいません`);
  return `citizens.${cid}`;
}
export const prices = (d: Deps) =>
  Object.fromEntries(Object.entries(SETTINGS.prices).map(([k, v]) => [k, scale(d, v)])) as Record<ItemCode, number>;

// ---------- 被害スコア（07。台帳には書かない） ----------

export async function scoreRows(d: Deps): Promise<ScoreRow[]> {
  const { createdAt } = d.ledger.world;
  let rows = await d.db.query<{ district: string; from_at: string; score: number }>("SELECT district, from_at, score FROM scores");
  // いまの world（setup）の初期値がまだなければ入れる。前の setup の DB が残っていても、こちらの行のほうが新しいので後から有効になる
  if (!rows.some((r) => r.from_at === createdAt)) {
    for (const s of Object.values(d.ledger.world.shelters)) {
      await d.db.query("INSERT INTO scores (district, from_at, score) VALUES (?, ?, ?)", [s.district, createdAt, SETTINGS.initialScores[s.damageClass]]);
    }
    rows = await d.db.query("SELECT district, from_at, score FROM scores");
  }
  return rows.map((r) => ({ district: r.district, from: r.from_at, score: Number(r.score) }));
}

export async function getScores(d: Deps) {
  return scoreHistory(await scoreRows(d));
}

/** スコアを足す（過去の行は変えない） */
export async function addScore(d: Deps, body: { district: string; score: number; from?: string }) {
  if (!Object.values(d.ledger.world.shelters).some((s) => s.district === body.district) || !(body.score >= 0 && body.score <= 100)) {
    throw new ApiError(400, "地区かスコア（0〜100）が正しくありません");
  }
  await scoreRows(d);
  await d.db.query("INSERT INTO scores (district, from_at, score) VALUES (?, ?, ?)", [body.district, body.from ?? nowIso(), Math.round(body.score * 10) / 10]);
  return getScores(d);
}

// ---------- デモの日（市町村アプリの「N日目」。台帳の時刻とは別に持つ） ----------

const dayKey = (d: Deps) => `day:${d.ledger.world.createdAt}`;

/** いま何日目か（1〜maxDays） */
export async function getDemoDay(d: Deps) {
  const [row] = await d.db.query<{ value: string }>("SELECT value FROM demo_state WHERE key = ?", [dayKey(d)]);
  return { day: Number(row?.value ?? 1), maxDays: SETTINGS.maxDays };
}

/**
 * 夜のバッチ：いまの日（N日目）の被害スコアを事前データから決めて公開し、N+1日目にする。
 * 公開したスコアは、いまの時刻から有効になる（N+1日目の交換の倍率に使われる）
 */
export async function runNightBatch(d: Deps) {
  const { day, maxDays } = await getDemoDay(d);
  if (day >= maxDays) throw new ApiError(409, `${maxDays}日目より先には進めません`);
  await scoreRows(d);
  const from = nowIso();
  const published = [];
  for (const s of Object.values(d.ledger.world.shelters)) {
    const score = SETTINGS.scoreByDay[s.damageClass][day - 1]!;
    await d.db.query("INSERT INTO scores (district, from_at, score) VALUES (?, ?, ?)", [s.district, from, score]);
    published.push({ district: s.district, score });
  }
  await d.db.query("INSERT INTO demo_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [dayKey(d), String(day + 1)]);
  // 次の日の分の基金分を、減った避難所に補充する
  await autoAllocate(d);
  return { day: day + 1, maxDays, batchOfDay: day, published };
}

/** 避難所ごとのいまの倍率（事業者が事前に確かめる。03） */
export async function getRates(d: Deps) {
  const rows = await scoreRows(d);
  return shelterIds(d).map((sid) => {
    const district = d.ledger.world.shelters[sid].district;
    const score = scoreAt(rows, district, new Date()) ?? 0;
    const damageClass = damageClassOf(score);
    return { shelterId: sid, district, score, damageClass, multiplier: d.ledger.world.multipliers[damageClass] };
  });
}

// ---------- IDブリッジ（07） ----------

/** PPID ごとに1つのアドレスにだけ本人確認の Credential を出す */
export async function verifyIdentity(d: Deps, body: { ppid: string; citizenId: string }) {
  const address = d.ledger.address(citizenKey(d, body.citizenId));
  const [linked] = await d.db.query<{ ppid: string; address: string; hash: string }>("SELECT * FROM id_links WHERE ppid = ? OR address = ?", [body.ppid, address]);
  if (linked) {
    if (linked.ppid === body.ppid && linked.address === address) return { already: true, transaction: txLink(linked.hash) };
    throw new ApiError(409, "この PPID かアドレスは、すでに別の組み合わせで本人確認しています（二重受給の防止）");
  }
  const bridge = d.ledger.wallet("idBridge");
  const r = await d.ledger.submit(bridge, { TransactionType: "CredentialCreate", Account: bridge.address, Subject: address, CredentialType: hex(ID_VERIFIED) }, "本人確認の Credential");
  await d.db.query("INSERT INTO id_links (ppid, address, hash, created_at) VALUES (?, ?, ?, ?)", [body.ppid, address, r.hash!, nowIso()]);
  return { already: false, transaction: txLink(r.hash) };
}

// ---------- ② 受付（04） ----------

/** 給付エスクローの1日の長さと猶予を変える（seed が、デモの前に期限切れの給付を作るときだけ使う） */
export interface ReceiveTiming {
  daySeconds: number;
  graceSeconds: number;
}

export async function receive(d: Deps, sid: string, body: { citizenId: string; days?: number }, timing: ReceiveTiming = SETTINGS) {
  assertShelter(d, sid);
  const started = Date.now();
  const { world } = d.ledger;
  const citizen = d.ledger.wallet(citizenKey(d, body.citizenId));
  const reception = d.ledger.wallet(`shelters.${sid}.reception`);
  const shelter = d.ledger.address(`shelters.${sid}.shelter`);
  const benefit = d.ledger.address(`shelters.${sid}.benefit`);
  const issuer = world.accounts.issuer;
  // 給付用の残高が足りなければ、足りる日数で受け付ける（その場で受け付ける人が増えても給付用が尽きて止まらないように）
  const affordable = Math.floor((await bal(d, "city", benefit)) / world.demo.dailyBenefitUsd + 1e-9);
  if (affordable < 1) throw new ApiError(409, "給付用の残高が足りないため、受け付けられません");
  const days = Math.max(1, Math.min(SETTINGS.maxDays, body.days ?? SETTINGS.maxDays, affordable));

  // 二重受給の確認：本人確認の Credential があり、有効な所在 Credential がないこと（台帳で）
  const now = await d.ledger.now();
  const creds = await credentialsOf(d.ledger, citizen.address);
  const idCred = creds.find((c) => c.issuer === world.accounts.idBridge && c.type === ID_VERIFIED);
  if (!idCred) throw new ApiError(400, "IDブリッジの本人確認の Credential がありません（先に本人確認をしてください）");
  if (creds.some((c) => c.type.startsWith("FLOOD26:LOC:") && c.accepted && (c.expiration === undefined || c.expiration > now))) {
    throw new ApiError(409, "有効な所在 Credential をすでに持っています（二重受給）");
  }

  const transactions: Record<string, unknown> = {};
  // ① 保有の準備と委任（初回だけ）
  if ((await mptBalance(await d.ledger.client(), cityId(d), citizen.address)) === undefined) {
    // 市民の XRP はリザーブの分しかないので、委任の手数料の分を避難所が先に送る
    const sh = d.ledger.wallet(`shelters.${sid}.shelter`);
    await d.ledger.submit(sh, { TransactionType: "Payment", Account: sh.address, Destination: citizen.address, Amount: "20000" }, "委任の手数料の送付");
    const delegate = (to: string, p: string) => ({ TransactionType: "DelegateSet", Account: citizen.address, Authorize: to, Permissions: [{ Permission: { PermissionValue: p } }] });
    transactions.delegatePayment = txLink((await d.ledger.submit(citizen, delegate(shelter, "Payment"), "避難所への Payment の委任")).hash);
    transactions.delegateAccept = txLink((await d.ledger.submit(citizen, delegate(reception.address, "CredentialAccept"), "受付端末への CredentialAccept の委任")).hash);
    const b1 = await d.ledger.batch(
      reception,
      [
        { TransactionType: "MPTokenAuthorize", Account: citizen.address, MPTokenIssuanceID: cityId(d) },
        { TransactionType: "MPTokenAuthorize", Account: issuer, Delegate: reception.address, MPTokenIssuanceID: cityId(d), Holder: citizen.address },
      ],
      [citizen],
      "受付①（保有の準備）",
    );
    transactions.batch1 = txLink(b1.hash);
  }

  // 前の受付の期限切れの所在 Credential が残っていると CredentialCreate が重複で失敗し、Batch 全体が未適用になる。
  // 期限切れの Credential は誰でも消せるので、受付端末が先に消す
  const stale = creds.find((c) => c.issuer === issuer && c.type === LOC_TYPE(sid));
  if (stale) {
    await d.ledger.submit(
      reception,
      { TransactionType: "CredentialDelete", Account: reception.address, Subject: citizen.address, Issuer: issuer, CredentialType: hex(LOC_TYPE(sid)) },
      "期限切れの所在 Credential の削除",
    );
  }

  // ② 所在 Credential と給付エスクロー
  // 台帳の時刻は10秒単位に丸めて進むので、Batch が入る台帳の時刻より後になるよう余裕を取る
  // （FinishAfter が過去だと EscrowCreate が失敗し、Batch 全体が未適用になる）
  // 保有の準備（上の4件）で20秒ほどたつので、台帳の時刻はここで読み直す
  const start = (await d.ledger.now()) + 30;
  const schedule = escrowSchedule(start, days, timing.daySeconds, timing.graceSeconds);
  const locExpiration = start + days * timing.daySeconds;
  const daily = world.demo.dailyBenefitUsd;
  const inners: Tx[] = [
    { TransactionType: "CredentialCreate", Account: issuer, Delegate: reception.address, Subject: citizen.address, CredentialType: hex(LOC_TYPE(sid)), Expiration: locExpiration },
    { TransactionType: "CredentialAccept", Account: citizen.address, Issuer: issuer, CredentialType: hex(LOC_TYPE(sid)) },
  ];
  if (!idCred.accepted) inners.push({ TransactionType: "CredentialAccept", Account: citizen.address, Issuer: world.accounts.idBridge, CredentialType: hex(ID_VERIFIED) });
  const firstEscrow = inners.length;
  for (const w of schedule) {
    inners.push({
      TransactionType: "EscrowCreate",
      Account: benefit,
      Delegate: reception.address,
      Destination: citizen.address,
      Amount: mpt(cityId(d), daily),
      FinishAfter: w.finishAfter,
      CancelAfter: w.cancelAfter,
    });
  }
  const b2 = await d.ledger.batch(reception, inners, [citizen], "受付②（給付）");
  transactions.batch2 = txLink(b2.hash);

  await d.db.query("DELETE FROM citizens WHERE id = ?", [body.citizenId]);
  await d.db.query("INSERT INTO citizens (id, shelter_id, address, start_time, days, loc_expiration, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    body.citizenId, sid, citizen.address, start, days, locExpiration, nowIso(),
  ]);
  for (const [i, w] of schedule.entries()) {
    const seq = innerSequence(b2, firstEscrow + i);
    await d.db.query(
      "INSERT INTO escrows (id, citizen_id, shelter_id, day, owner, sequence, amount, finish_after, cancel_after, state, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [`${benefit}:${seq}`, body.citizenId, sid, w.day, benefit, seq, daily, w.finishAfter, w.cancelAfter, "pending", b2.inner[firstEscrow + i]?.hash ?? null],
    );
  }
  return {
    citizenId: body.citizenId,
    shelterId: sid,
    days,
    dailyBenefit: daily,
    locationExpiresAt: fromRippleTime(locExpiration).toISOString(),
    escrows: schedule.map((w) => ({ day: w.day, finishAfter: fromRippleTime(w.finishAfter).toISOString(), cancelAfter: fromRippleTime(w.cancelAfter).toISOString() })),
    transactions,
    /** 受付から検証済みまでにかかった時間（ミリ秒）。速さを見せるため */
    elapsedMs: Date.now() - started,
  };
}

// ---------- ④ 希望用品の申告（04・05。台帳には書かない） ----------

interface EscrowRow {
  id: string;
  citizen_id: string;
  owner: string;
  sequence: number;
  amount: number;
  finish_after: number;
  cancel_after: number;
  state: string;
}

/** 本人が今使える市分：手元の残高＋今日の給付エスクロー（まだ完了していないもの） */
async function availableOf(d: Deps, cid: string, now: number): Promise<{ available: number; today?: EscrowRow }> {
  const address = d.ledger.address(citizenKey(d, cid));
  const held = (await bal(d, "city", address)) ?? 0;
  const [today] = await d.db.query<EscrowRow>(
    "SELECT * FROM escrows WHERE citizen_id = ? AND state = 'pending' AND finish_after <= ? AND cancel_after > ? ORDER BY day",
    [cid, now, now],
  );
  return { available: roundCents(held + (today ? Number(today.amount) : 0)), ...(today ? { today } : {}) };
}

async function citizenAt(d: Deps, sid: string, cid: string) {
  const [c] = await d.db.query<{ id: string; shelter_id: string }>("SELECT id, shelter_id FROM citizens WHERE id = ?", [cid]);
  if (!c || c.shelter_id !== sid) throw new ApiError(400, `${cid} はこの避難所で受付していません`);
}

/** fundLeft と割引（割引の受付の終わりの後は null） */
async function discountRule(d: Deps, sid: ShelterId) {
  const { world } = d.ledger;
  const fundLeft = (await bal(d, "fund", d.ledger.address(`shelters.${sid}.shelter`))) ?? 0;
  const discount = Date.now() < Date.parse(world.deadlines.discountEnd) ? { item: DONATION_MEMO.purpose, rate: DONATION_MEMO.discountRate / 100 } : null;
  return { fundLeft, discount };
}

export async function submitRequest(d: Deps, sid: string, body: { citizenId: string; items: Items; staffId?: string }) {
  assertShelter(d, sid);
  await citizenAt(d, sid, body.citizenId);
  const items: Items = {};
  for (const [k, v] of Object.entries(body.items ?? {})) {
    if (!d.ledger.world.items.includes(k as ItemCode) || !Number.isInteger(v) || v < 0 || v > 9) throw new ApiError(400, `品目か数が正しくありません（${k}）`);
    if (v > 0) items[k as ItemCode] = v;
  }
  // 今日伝えられる量の上限（本人が使える市分。おむつは割引が効く前提。05）
  const { available } = await availableOf(d, body.citizenId, await d.ledger.now());
  const plan = planOrder([{ citizenId: body.citizenId, items, available }], { prices: prices(d), ...(await discountRule(d, sid)) });
  if (plan.excluded.length) throw new ApiError(400, "今日伝えられる量を超えます");
  await d.db.query("DELETE FROM requests WHERE citizen_id = ? AND state = 'requested'", [body.citizenId]);
  const id = await nextId(d.db, "requests", "Q");
  await d.db.query("INSERT INTO requests (id, citizen_id, shelter_id, items, staff_id, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    id, body.citizenId, sid, JSON.stringify(items), body.staffId ?? null, "requested", nowIso(),
  ]);
  return { id, citizenId: body.citizenId, items, staffId: body.staffId ?? null };
}

export async function listRequests(d: Deps, sid: string) {
  assertShelter(d, sid);
  const rows = await d.db.query<{ id: string; citizen_id: string; items: string; staff_id: string | null; state: string; created_at: string }>(
    "SELECT * FROM requests WHERE shelter_id = ? ORDER BY created_at",
    [sid],
  );
  return rows.map((r) => ({ id: r.id, citizenId: r.citizen_id, items: json<Items>(r.items), staffId: r.staff_id, state: r.state, createdAt: r.created_at }));
}

// ---------- ⑥ 19:00 の発注（04） ----------

export async function placeOrder(d: Deps, sid: string) {
  assertShelter(d, sid);
  const now = await d.ledger.now();
  const reqs = await d.db.query<{ id: string; citizen_id: string; items: string }>(
    "SELECT id, citizen_id, items FROM requests WHERE shelter_id = ? AND state = 'requested' ORDER BY created_at",
    [sid],
  );
  if (!reqs.length) throw new ApiError(400, "申告がありません");
  const today: Record<string, EscrowRow | undefined> = {};
  const orderReqs: OrderRequest[] = [];
  for (const r of reqs) {
    const a = await availableOf(d, r.citizen_id, now);
    today[r.citizen_id] = a.today;
    orderReqs.push({ citizenId: r.citizen_id, items: json<Items>(r.items), available: a.available });
  }
  const plan = planOrder(orderReqs, { prices: prices(d), ...(await discountRule(d, sid)) });

  // 発注に含めた人の、その日の給付エスクローを完了させる（避難所が送る。条件のないエスクローは誰でも完了できる）
  const shelter = d.ledger.wallet(`shelters.${sid}.shelter`);
  const finishes = plan.included.flatMap((p) => {
    const e = today[p.citizenId];
    return e ? [{ e, tx: { TransactionType: "EscrowFinish", Account: shelter.address, Owner: e.owner, OfferSequence: Number(e.sequence) } as Tx }] : [];
  });
  const sent = finishes.length ? await d.ledger.sendMany(shelter, finishes.map((f) => f.tx), "給付エスクローの完了") : [];
  // sendMany は8件ずつまとめて送るので、i 件目の取引は sent[i / 8] に入っている
  for (const [i, f] of finishes.entries()) await d.db.query("UPDATE escrows SET state = 'finished', finish_hash = ? WHERE id = ?", [sent[Math.floor(i / 8)]?.hash ?? null, f.e.id]);

  const orderId = await nextId(d.db, "orders", "O");
  await d.db.query("INSERT INTO orders (id, shelter_id, plan, created_at) VALUES (?, ?, ?, ?)", [orderId, sid, JSON.stringify(plan), nowIso()]);
  for (const r of reqs) {
    await d.db.query("UPDATE requests SET state = ? WHERE id = ?", [plan.excluded.includes(r.citizen_id) ? "excluded" : "ordered", r.id]);
  }
  const dispatch = SETTINGS.dispatchAuto ? await dispatchPending(d) : null;
  const deliveries = (await listDeliveries(d, { shelterId: sid })).filter((x) => x.orderId === orderId).map((x) => ({ id: x.id, supplierId: x.supplierId, items: x.items }));
  return {
    orderId, included: plan.included, excluded: plan.excluded, fundUsed: plan.fundUsed, deliveries, escrowFinish: sent.map((s) => txLink(s.hash)),
    dispatch: dispatch && { id: dispatch.id, planHash: dispatch.planHash, unassigned: dispatch.unassigned.filter((u) => u.orderId === orderId) },
  };
}

// ---------- 翌日の配達の割り振り（11。市町村のエージェントと事業者のエージェントの合意） ----------

async function supplierOfferBase(d: Deps, wid: SupplierId): Promise<Offer> {
  const [row] = await d.db.query<{ stock: string; max_stops: number; exclude: string }>("SELECT * FROM supplier_offers WHERE supplier_id = ?", [wid]);
  if (!row) return { supplierId: wid, stock: { ...SETTINGS.supplierOffer.stock }, maxStops: SETTINGS.supplierOffer.maxStops, exclude: [] };
  return { supplierId: wid, stock: json(row.stock), maxStops: Number(row.max_stops), exclude: json(row.exclude) };
}

/** 事業者のエージェントの条件を変える（在庫・回れる数・行けない避難所。デモ用） */
export async function setSupplierOffer(d: Deps, wid: string, body: Partial<Pick<Offer, "stock" | "maxStops" | "exclude">>) {
  assertSupplier(d, wid);
  const base = await supplierOfferBase(d, wid);
  const next = { stock: { ...base.stock, ...body.stock }, maxStops: body.maxStops ?? base.maxStops, exclude: body.exclude ?? base.exclude };
  await d.db.query("DELETE FROM supplier_offers WHERE supplier_id = ?", [wid]);
  await d.db.query("INSERT INTO supplier_offers (supplier_id, stock, max_stops, exclude) VALUES (?, ?, ?, ?)", [wid, JSON.stringify(next.stock), next.maxStops, JSON.stringify(next.exclude)]);
  return { supplierId: wid, ...next };
}

/**
 * 事業者のエージェント（規則どおりのプログラム。LLM は使わない）。
 * 条件：在庫から、引き受けてまだ届けていない分を引いた数。
 * ACK/NACK：割り当てがいまの在庫と回れる数に収まれば ACK。収まらなければ NACK して、いまの条件を出し直す。
 */
async function supplierAgent(d: Deps, wid: SupplierId): Promise<SupplierAgent> {
  const base = await supplierOfferBase(d, wid);
  const open = await d.db.query<{ plan: string }>("SELECT plan FROM deliveries WHERE supplier_id = ? AND state = 'ordered'", [wid]);
  const stock = { ...base.stock };
  for (const r of open) for (const l of json<DeliveryPlan>(r.plan).lines) stock[l.item] = (stock[l.item] ?? 0) - l.units.length;
  const offer: Offer = { ...base, stock };
  return {
    supplierId: wid,
    offer: () => offer,
    review: (mine) => {
      const used: Partial<Record<ItemCode, number>> = {};
      for (const a of mine) for (const l of a.lines) used[l.item] = (used[l.item] ?? 0) + l.units.length;
      const over = Object.entries(used).filter(([item, q]) => q! > (offer.stock[item as ItemCode] ?? 0));
      if (over.length) return { ack: false, reason: `在庫が足りない：${over.map(([i, q]) => `${i} ${q}/${offer.stock[i as ItemCode] ?? 0}`).join("、")}`, offer };
      if (new Set(mine.map((a) => a.shelterId)).size > offer.maxStops) return { ack: false, reason: "回れる数を超える", offer };
      return { ack: true };
    },
  };
}

/** まだ割り振っていない発注をまとめて、市町村のエージェントが割り振る */
export async function dispatchPending(d: Deps) {
  const orders = await d.db.query<{ id: string; shelter_id: ShelterId; plan: string }>("SELECT id, shelter_id, plan FROM orders WHERE dispatch_id IS NULL ORDER BY created_at");
  if (!orders.length) throw new ApiError(400, "割り振っていない発注がありません");
  const rates = await getRates(d);
  // 需要：避難所ごとの品目×数量と、いまの倍率（市町村のエージェントが出す）
  const demands: Demand[] = orders
    .map((o) => ({ orderId: o.id, shelterId: o.shelter_id, multiplier: rates.find((r) => r.shelterId === o.shelter_id)!.multiplier, lines: json<OrderPlan>(o.plan).lines ?? [] }))
    .filter((x) => x.lines.length);
  const agents = await Promise.all(supplierIds(d).map((wid) => supplierAgent(d, wid)));
  // 換金見込み額の累計：これまでの割り振りの合計
  const cumulative: Partial<Record<SupplierId, number>> = {};
  for (const r of await d.db.query<{ log: string }>("SELECT log FROM dispatches")) {
    for (const a of json<{ assignments: { supplierId: SupplierId; expected: number }[] }>(r.log).assignments) cumulative[a.supplierId] = roundCents((cumulative[a.supplierId] ?? 0) + a.expected);
  }
  const result = negotiate(demands, agents, cumulative, prices(d));

  const id = await nextId(d.db, "dispatches", "X");
  const log = { demands: demands.map((x) => ({ orderId: x.orderId, shelterId: x.shelterId, multiplier: x.multiplier, items: Object.fromEntries(x.lines.map((l) => [l.item, l.units.length])) })), cumulativeBefore: cumulative, ...result };
  await d.db.query("INSERT INTO dispatches (id, plan_hash, log, created_at) VALUES (?, ?, ?, ?)", [id, result.planHash, JSON.stringify(log), nowIso()]);
  for (const o of orders) {
    const mine = result.assignments.filter((a) => a.orderId === o.id);
    for (const a of mine) {
      const del: DeliveryPlan = { supplierId: a.supplierId, lines: a.lines };
      await d.db.query("INSERT INTO deliveries (id, order_id, shelter_id, supplier_id, plan, state, dispatch_id) VALUES (?, ?, ?, ?, ?, ?, ?)", [
        `D-${o.id.slice(2)}-${o.shelter_id}-${a.supplierId}`, o.id, o.shelter_id, a.supplierId, JSON.stringify(del), "ordered", id,
      ]);
    }
    // 画面（shelter.js）は発注の plan.deliveries を読むので、割り振りの結果を書き戻す
    const plan = json<OrderPlan>(o.plan);
    plan.deliveries = mine.map((a) => ({ supplierId: a.supplierId, lines: a.lines }));
    await d.db.query("UPDATE orders SET plan = ?, dispatch_id = ? WHERE id = ?", [JSON.stringify(plan), id, o.id]);
  }
  return { id, ...summarizeDispatch(log) };
}

type DispatchLog = { demands: unknown[]; cumulativeBefore: unknown } & ReturnType<typeof negotiate>;
function summarizeDispatch(log: DispatchLog) {
  const items = (lines: { item: string; units: unknown[] }[]) => Object.fromEntries(lines.map((l) => [l.item, l.units.length]));
  return {
    planHash: log.planHash,
    demands: log.demands,
    cumulativeBefore: log.cumulativeBefore,
    rounds: log.rounds.map((r) => ({
      offers: r.offers,
      assignments: r.allocation.assignments.map((a) => ({ orderId: a.orderId, shelterId: a.shelterId, supplierId: a.supplierId, items: items(a.lines), expected: a.expected, reason: a.reason })),
      unassigned: r.allocation.unassigned,
      replies: r.replies,
    })),
    assignments: log.assignments.map((a) => ({ orderId: a.orderId, shelterId: a.shelterId, supplierId: a.supplierId, items: items(a.lines), expected: a.expected, reason: a.reason })),
    unassigned: log.unassigned,
  };
}

export async function listDispatches(d: Deps) {
  const rows = await d.db.query<{ id: string; log: string; created_at: string }>("SELECT * FROM dispatches ORDER BY id");
  return rows.map((r) => ({ id: r.id, createdAt: r.created_at, ...summarizeDispatch(json<DispatchLog>(r.log)) }));
}

export async function listDeliveries(d: Deps, where: { shelterId?: string; supplierId?: string }) {
  const rows = await d.db.query<{
    id: string; order_id: string; shelter_id: string; supplier_id: string; plan: string; state: string; settlement: string | null;
    exchange_hash: string | null; closed_at: string | null; redemption_id: string | null; collect_hashes: string | null;
  }>(
    where.shelterId ? "SELECT * FROM deliveries WHERE shelter_id = ? ORDER BY id" : "SELECT * FROM deliveries WHERE supplier_id = ? ORDER BY id",
    [where.shelterId ?? where.supplierId ?? ""],
  );
  return rows.map((r) => {
    const plan = json<DeliveryPlan>(r.plan);
    return {
      id: r.id,
      orderId: r.order_id,
      shelterId: r.shelter_id,
      supplierId: r.supplier_id,
      items: Object.fromEntries(plan.lines.map((l) => [l.item, l.units.length])),
      state: r.state,
      settlement: json<Settlement | null>(r.settlement),
      exchange: txLink(r.exchange_hash ?? undefined),
      /** 届いた分の集金（8件ずつの Batch か単独の Payment） */
      collect: (json<string[] | null>(r.collect_hashes) ?? []).map((h) => txLink(h)),
      closedAt: r.closed_at,
      redemptionId: r.redemption_id,
    };
  });
}

// ---------- ⑤ 届いた物の支払い と ⑦ 納品と支払い（04・06） ----------

export async function receiveDelivery(d: Deps, sid: string, did: string, body: { received?: Items }) {
  assertShelter(d, sid);
  const [row] = await d.db.query<{ plan: string; state: string; supplier_id: SupplierId; dispatch_id: string | null }>("SELECT plan, state, supplier_id, dispatch_id FROM deliveries WHERE id = ? AND shelter_id = ?", [did, sid]);
  if (!row) throw new ApiError(404, `配達 ${did} はありません`);
  if (row.state !== "ordered") throw new ApiError(409, "この配達は受け取り済みです");
  const s = settleDelivery(json<DeliveryPlan>(row.plan), prices(d), body.received);
  const shelter = d.ledger.wallet(`shelters.${sid}.shelter`);
  const supplier = d.ledger.wallet(`suppliers.${row.supplier_id}`);
  const ref = memo({ delivery_id: did });

  // ⑤ 集金：届いた分の割引後の額を、本人ごとに市民→避難所（委任で避難所が送る。Memo に配達の ID）
  const collects: Tx[] = Object.entries(s.collect)
    .filter(([, v]) => v > 0)
    .map(([cid, v]) => ({
      TransactionType: "Payment",
      Account: d.ledger.address(citizenKey(d, cid)),
      Delegate: shelter.address,
      Destination: shelter.address,
      Amount: mpt(cityId(d), v),
      Memos: [ref],
    }));
  const collected = collects.length ? await d.ledger.sendMany(shelter, collects, "届いた分の集金") : [];

  // ⑦ 交換：避難所→事業者の市分・基金分と、事業者の納品の記録（両者が署名する1件の Batch）
  let exchange: { hash?: string; closedAt?: string } = {};
  if (s.city > 0 || s.fund > 0) {
    const inners: Tx[] = [];
    if (s.city > 0) inners.push({ TransactionType: "Payment", Account: shelter.address, Destination: supplier.address, Amount: mpt(cityId(d), s.city), Memos: [ref] });
    if (s.fund > 0) {
      inners.push({
        TransactionType: "Payment", Account: shelter.address, Destination: supplier.address, Amount: mpt(fundId(d), s.fund),
        Memos: [memo({ delivery_id: did, fund_lines: s.fundLines.map(([item, v]) => [item, v.toFixed(2)]) })],
      });
    }
    // 納品の記録：事業者→避難所の 1 drop の XRP（Memo に配達の ID、避難所の ID、品目と数量）
    inners.push({
      TransactionType: "Payment", Account: supplier.address, Destination: shelter.address, Amount: "1",
      Memos: [memo({ type: "delivery", delivery_id: did, shelter_id: sid, items: Object.entries(s.received).filter(([, q]) => q).map(([item, q]) => [item, q]), ...(await dispatchRef(d, row.dispatch_id)) })],
    });
    const r = await d.ledger.batch(shelter, inners, [supplier], "交換");
    const closedAt = (await d.ledger.closedAt(r.ledgerIndex!)).toISOString();
    exchange = { hash: r.hash!, closedAt };
  }
  await d.db.query("UPDATE deliveries SET state = 'received', settlement = ?, exchange_hash = ?, closed_at = ?, collect_hashes = ? WHERE id = ?", [
    JSON.stringify(s), exchange.hash ?? null, exchange.closedAt ?? null, JSON.stringify(collected.map((c) => c.hash)), did,
  ]);
  return { deliveryId: did, settlement: s, collect: collected.map((c) => txLink(c.hash)), exchange: txLink(exchange.hash), closedAt: exchange.closedAt ?? null };
}

/** 交換の Memo に入れる割り振りの ID とハッシュ（合意した割り当てどおりに届けたかを後から確かめる。11） */
async function dispatchRef(d: Deps, id: string | null) {
  if (!id) return {};
  const [r] = await d.db.query<{ plan_hash: string }>("SELECT plan_hash FROM dispatches WHERE id = ?", [id]);
  return r ? { dispatch_id: id, plan_hash: r.plan_hash } : {};
}

// ---------- ③ 基金分の配分（03） ----------

/** 在所者数に比例した額まで、減った分を基金の受け取り用から避難所に送る（初回の配分と補充を兼ねる） */
export async function allocateFund(d: Deps) {
  const { world } = d.ledger;
  const now = await d.ledger.now();
  const receiver = d.ledger.wallet("fundReceiver");
  let reserve = (await bal(d, "fund", receiver.address)) ?? 0;
  const [done] = await d.db.query<{ total: number | null }>("SELECT SUM(amount) AS total FROM allocations");
  let allocatedBefore = Number(done?.total ?? 0);
  const results = [];
  for (const sid of shelterIds(d)) {
    const [cnt] = await d.db.query<{ n: number }>("SELECT COUNT(*) AS n FROM citizens WHERE shelter_id = ? AND loc_expiration > ?", [sid, now]);
    const residents = Number(cnt?.n ?? 0);
    const address = d.ledger.address(`shelters.${sid}.shelter`);
    const balance = (await bal(d, "fund", address)) ?? 0;
    const target = roundCents(residents * scale(d, SETTINGS.fundPerPerson));
    const amount = roundCents(Math.min(Math.max(0, target - balance), reserve));
    if (amount <= 0) {
      results.push({ shelterId: sid, residents, balance, amount: 0 });
      continue;
    }
    // 元になった寄付：基金の受け取り用の基金分MPTを古い寄付から順に使ったとみなす（表示のための約束。03）
    const donations: string[] = [];
    let acc = 0;
    for (const dn of world.donations) {
      const from = acc;
      acc += dn.fundMpt;
      if (acc > allocatedBefore && from < allocatedBefore + amount) donations.push(dn.id);
    }
    const id = await nextId(d.db, "allocations", "A");
    const r = await d.ledger.submit(
      receiver,
      { TransactionType: "Payment", Account: receiver.address, Destination: address, Amount: mpt(fundId(d), amount), Memos: [memo({ allocation_id: id, donations })] },
      "基金分の配分",
    );
    await d.db.query("INSERT INTO allocations (id, shelter_id, amount, donations, hash, created_at) VALUES (?, ?, ?, ?, ?, ?)", [id, sid, amount, JSON.stringify(donations), r.hash!, nowIso()]);
    reserve = roundCents(reserve - amount);
    allocatedBefore = roundCents(allocatedBefore + amount);
    results.push({ shelterId: sid, residents, balance, amount, donations, transaction: txLink(r.hash) });
  }
  return { allocations: results, reserveLeft: reserve };
}

/**
 * 基金分の自動配分。受付のあとと、毎晩のバッチのあとに流す（市町村の画面からは操作しない）。
 * 配分に失敗しても、元の操作（受付・夜のバッチ）は失敗にしない
 */
export async function autoAllocate(d: Deps) {
  try {
    const r = await allocateFund(d);
    const sent = r.allocations.filter((a) => a.amount > 0);
    if (sent.length) console.log(`基金分を自動で配分しました：${sent.map((a) => `${a.shelterId} ${a.amount}`).join("、")}`);
  } catch (e) {
    console.error("基金分の自動配分に失敗しました", e);
  }
}

// ---------- ⑧ 換金（03・06） ----------

export async function redeem(d: Deps, wid: string) {
  assertSupplier(d, wid);
  const { world } = d.ledger;
  const rows = await d.db.query<{ id: string; shelter_id: ShelterId; settlement: string; closed_at: string }>(
    "SELECT id, shelter_id, settlement, closed_at FROM deliveries WHERE supplier_id = ? AND state = 'received' AND redemption_id IS NULL AND exchange_hash IS NOT NULL ORDER BY closed_at",
    [wid],
  );
  if (!rows.length) throw new ApiError(400, "換金できる交換がありません");
  const scores = await scoreRows(d);
  const exchanges = rows.map((r) => {
    const s = json<Settlement>(r.settlement);
    return {
      shelterId: r.shelter_id,
      district: world.shelters[r.shelter_id].district,
      closedAt: new Date(r.closed_at),
      city: s.city,
      fund: s.fund,
      items: Object.entries(s.received).filter(([, q]) => q).map(([i]) => i as ItemCode),
      fundItems: s.fundLines.map(([i]) => i),
    };
  });
  const plan = planRedeem(exchanges, {
    scores,
    multipliers: world.multipliers,
    allowedItems: world.items,
    fundPurpose: DONATION_MEMO.purpose,
    // 換金の締め切りは設けない。事業者はいつでも換金できる（world.json の締め切りは回収の目安にだけ使う）
    cityOpen: true,
    fundOpen: true,
  });
  if (plan.city.mpt <= 0 && plan.fund.mpt <= 0) throw new ApiError(400, "換金できる額がありません（品目の照合で外れた）");

  const id = await nextId(d.db, "redemptions", "R");
  const version = scoreHistory(scores).version;
  const supplier = d.ledger.wallet(`suppliers.${wid}`);
  const ownFunds = d.ledger.wallet("ownFunds");
  const receiver = d.ledger.wallet("fundReceiver");
  const inners: Tx[] = [];
  const signers = [];
  // 事業者→発行用：MPT の返却
  if (plan.city.mpt > 0) inners.push({ TransactionType: "Payment", Account: supplier.address, Destination: world.accounts.issuer, Amount: mpt(cityId(d), plan.city.mpt) });
  if (plan.fund.mpt > 0) inners.push({ TransactionType: "Payment", Account: supplier.address, Destination: world.accounts.issuer, Amount: mpt(fundId(d), plan.fund.mpt) });
  // 市町村→事業者：RLUSD（MPT × 倍率）。Memo に使ったスコアと倍率の内訳（市町村の署名が及ぶよう内側に書く）
  if (plan.city.mpt > 0) {
    inners.push({
      TransactionType: "Payment", Account: ownFunds.address, Destination: supplier.address, Amount: rlusd(plan.city.rlusd.toFixed(2)),
      Memos: [memo({ type: "redeem", redeem_id: id, fund: "city", score_version: version, lines: plan.city.lines })],
    });
    signers.push(ownFunds);
  }
  if (plan.fund.mpt > 0) {
    inners.push({
      TransactionType: "Payment", Account: receiver.address, Destination: supplier.address, Amount: rlusd(plan.fund.rlusd.toFixed(2)),
      Memos: [memo({ type: "redeem", redeem_id: id, fund: "fund", score_version: version, lines: plan.fund.lines })],
    });
    signers.push(receiver);
  }
  const r = await d.ledger.batch(supplier, inners, signers, "換金");
  await d.db.query("INSERT INTO redemptions (id, supplier_id, plan, hash, created_at) VALUES (?, ?, ?, ?, ?)", [id, wid, JSON.stringify(plan), r.hash!, nowIso()]);
  for (const [i, row] of rows.entries()) {
    const rejected = plan.rejected.some((x) => x.index === i);
    await d.db.query("UPDATE deliveries SET redemption_id = ? WHERE id = ?", [rejected ? `${id}:rejected` : id, row.id]);
  }
  return { redemptionId: id, scoreVersion: version, ...plan, transaction: txLink(r.hash) };
}

// ---------- キーパー（03） ----------

/** 期限を過ぎた給付エスクローを、権限のないキーパーが EscrowCancel で給付用に戻す */
export async function cancelExpired(d: Deps) {
  const now = await d.ledger.now();
  const rows = await d.db.query<EscrowRow>("SELECT * FROM escrows WHERE state = 'pending' AND cancel_after < ? ORDER BY cancel_after", [now]);
  if (!rows.length) return { cancelled: [], transactions: [] };
  const keeper = d.ledger.wallet("keeper");
  const sent = await d.ledger.sendMany(
    keeper,
    rows.map((e) => ({ TransactionType: "EscrowCancel", Account: keeper.address, Owner: e.owner, OfferSequence: Number(e.sequence) })),
    "期限切れの給付エスクローの取り消し",
  );
  for (const [i, e] of rows.entries()) await d.db.query("UPDATE escrows SET state = 'cancelled', cancel_hash = ? WHERE id = ?", [sent[Math.floor(i / 8)]?.hash ?? null, e.id]);
  return {
    cancelled: rows.map((e) => ({ citizenId: e.citizen_id, amount: Number(e.amount), cancelAfter: fromRippleTime(Number(e.cancel_after)).toISOString() })),
    transactions: sent.map((s) => txLink(s.hash)),
  };
}

// ---------- Clawback（03） ----------

/**
 * 換金の締め切りの後、避難所に残った基金分の枠と市分を Clawback し、基金の受け取り用の未配分の基金分MPTを発行用に返す。
 * 市民と事業者の残高は対象外。force はデモ用（締め切りの前でも送る）。
 */
export async function clawback(d: Deps, force = false) {
  const { world } = d.ledger;
  const now = Date.now();
  const fundClosed = force || now > Date.parse(world.deadlines.fundRedeemDeadline);
  const cityClosed = force || now > Date.parse(world.deadlines.cityRedeemDeadline);
  const issuer = d.ledger.wallet("issuer");
  const txs: Tx[] = [];
  const done: { shelterId: string; kind: "city" | "fund"; amount: number }[] = [];
  for (const sid of shelterIds(d)) {
    const holder = d.ledger.address(`shelters.${sid}.shelter`);
    for (const [kind, open, id] of [["fund", fundClosed, fundId(d)], ["city", cityClosed, cityId(d)]] as const) {
      if (!open) continue;
      const held = await bal(d, kind, holder);
      if (held <= 0) continue;
      txs.push({ TransactionType: "Clawback", Account: issuer.address, Amount: mpt(id, held), Holder: holder });
      done.push({ shelterId: sid, kind, amount: held });
    }
  }
  const sent = txs.length ? await d.ledger.sendMany(issuer, txs, "Clawback") : [];
  let returned: { amount: number; transaction: ReturnType<typeof txLink> } | null = null;
  if (fundClosed) {
    const receiver = d.ledger.wallet("fundReceiver");
    const left = await bal(d, "fund", receiver.address);
    if (left > 0) {
      const r = await d.ledger.submit(receiver, { TransactionType: "Payment", Account: receiver.address, Destination: issuer.address, Amount: mpt(fundId(d), left) }, "未配分の基金分MPTの返却");
      returned = { amount: left, transaction: txLink(r.hash) };
    }
  }
  return { fundClosed, cityClosed, clawbacks: done, transactions: sent.map((s) => txLink(s.hash)), fundReturned: returned };
}

// ---------- 市民の状態（受益者アプリ・市町村の画面の個人のページ） ----------

export async function citizenStatus(d: Deps, cid: string) {
  const address = d.ledger.address(citizenKey(d, cid));
  const [reg] = await d.db.query<{ shelter_id: string; loc_expiration: number }>("SELECT shelter_id, loc_expiration FROM citizens WHERE id = ?", [cid]);
  const escrows = await d.db.query<EscrowRow & { day: number; hash: string | null; finish_hash: string | null; cancel_hash: string | null }>("SELECT * FROM escrows WHERE citizen_id = ? ORDER BY day", [cid]);
  const balance = reg ? await bal(d, "city", address) : null;
  return {
    citizenId: cid,
    address,
    shelterId: reg?.shelter_id ?? null,
    locationExpiresAt: reg ? fromRippleTime(Number(reg.loc_expiration)).toISOString() : null,
    cityBalance: balance,
    escrows: escrows.map((e) => ({
      day: e.day, amount: Number(e.amount), state: e.state,
      finishAfter: fromRippleTime(Number(e.finish_after)).toISOString(), cancelAfter: fromRippleTime(Number(e.cancel_after)).toISOString(),
      transaction: txLink(e.hash ?? undefined),
      /** 完了（19:00 の発注）・取り消し（キーパー）の取引 */
      finishTransaction: txLink(e.finish_hash ?? undefined),
      cancelTransaction: txLink(e.cancel_hash ?? undefined),
    })),
    requests: (await d.db.query<{ id: string; items: string; state: string; created_at: string }>("SELECT * FROM requests WHERE citizen_id = ? ORDER BY created_at", [cid])).map((r) => ({
      id: r.id, items: json<Items>(r.items), state: r.state, createdAt: r.created_at,
    })),
  };
}

// ---------- 画面用の読み取り（codes/frontend。台帳には書かない） ----------

/** 画面が使う公開の設定（world.json の公開してよい値と、API のデモの設定） */
export function worldInfo(d: Deps) {
  const { world } = d.ledger;
  return {
    network: world.network,
    createdAt: world.createdAt,
    shelters: shelterIds(d).map((id) => ({ id, ...world.shelters[id], accounts: world.accounts.shelters[id] })),
    suppliers: supplierIds(d).map((id) => ({ id, ...world.suppliers[id], address: world.accounts.suppliers[id] })),
    citizens: Object.entries(world.accounts.citizens).map(([id, address]) => ({ id, address })),
    items: world.items,
    prices: prices(d),
    multipliers: world.multipliers,
    deadlines: world.deadlines,
    donations: world.donations,
    demo: world.demo,
    accounts: { issuer: world.accounts.issuer, ownFunds: world.accounts.ownFunds, fundReceiver: world.accounts.fundReceiver, keeper: world.accounts.keeper, idBridge: world.accounts.idBridge, donor: world.accounts.donor },
    mpt: { city: world.mpt.city.issuanceId, fund: world.mpt.fund.issuanceId },
    discount: { item: DONATION_MEMO.purpose, rate: DONATION_MEMO.discountRate },
    settings: { daySeconds: SETTINGS.daySeconds, graceSeconds: SETTINGS.graceSeconds, maxDays: SETTINGS.maxDays, fundPerPerson: scale(d, SETTINGS.fundPerPerson) },
  };
}

/** 市民の状態に、今日伝えられる量の上限（available）と今日の給付エスクローを足したもの */
async function citizenDetail(d: Deps, cid: string, now: number) {
  const status = await citizenStatus(d, cid);
  const { available, today } = await availableOf(d, cid, now);
  return {
    ...status,
    active: status.locationExpiresAt !== null && Date.parse(status.locationExpiresAt) > Date.now(),
    available,
    todayEscrow: today ? { day: Number((today as EscrowRow & { day: number }).day), amount: Number(today.amount), finishAfter: fromRippleTime(Number(today.finish_after)).toISOString(), cancelAfter: fromRippleTime(Number(today.cancel_after)).toISOString() } : null,
  };
}

/** 受益者アプリ：市民の状態と今日伝えられる量 */
export async function citizenView(d: Deps, cid: string) {
  citizenKey(d, cid);
  const now = localNow();
  return { now: fromRippleTime(now).toISOString(), ...(await citizenDetail(d, cid, now)) };
}

/** 避難所の画面：在所者・申告・配達と、避難所の残高 */
export async function shelterOverview(d: Deps, sid: string) {
  assertShelter(d, sid);
  const now = localNow();
  const rows = await d.db.query<{ id: string }>("SELECT id FROM citizens WHERE shelter_id = ? ORDER BY created_at", [sid]);
  const shelter = d.ledger.address(`shelters.${sid}.shelter`);
  const benefit = d.ledger.address(`shelters.${sid}.benefit`);
  // 台帳への問い合わせは並行に送る（municipalityOverview と同じ）
  const [residents, { discount }, fundBalance, cityBalance, benefitBalance] = await Promise.all([
    Promise.all(rows.map((r) => citizenDetail(d, r.id, now))),
    discountRule(d, sid),
    bal(d, "fund", shelter),
    bal(d, "city", shelter),
    bal(d, "city", benefit),
  ]);
  return {
    shelterId: sid,
    now: fromRippleTime(now).toISOString(),
    fundBalance: fundBalance ?? 0,
    cityBalance: cityBalance ?? 0,
    benefitBalance: benefitBalance ?? 0,
    discount,
    residents,
    requests: await listRequests(d, sid),
    orders: (await d.db.query<{ id: string; plan: string; created_at: string }>("SELECT * FROM orders WHERE shelter_id = ? ORDER BY created_at", [sid])).map((o) => ({ id: o.id, plan: json<unknown>(o.plan), createdAt: o.created_at })),
    deliveries: await listDeliveries(d, { shelterId: sid }),
    distributions: (await d.db.query<{ order_id: string; citizen_id: string; given_at: string }>("SELECT * FROM distributions WHERE shelter_id = ? ORDER BY given_at", [sid])).map((r) => ({
      orderId: r.order_id, citizenId: r.citizen_id, givenAt: r.given_at,
    })),
  };
}

/** 配布の記録（物資を在所者に渡した・渡したのを取り消した）。台帳には書かない */
export async function setDistribution(d: Deps, sid: string, body: { orderId: string; citizenId: string; given: boolean }) {
  assertShelter(d, sid);
  await d.db.query("DELETE FROM distributions WHERE shelter_id = ? AND order_id = ? AND citizen_id = ?", [sid, body.orderId, body.citizenId]);
  if (body.given) await d.db.query("INSERT INTO distributions (order_id, citizen_id, shelter_id, given_at) VALUES (?, ?, ?, ?)", [body.orderId, body.citizenId, sid, nowIso()]);
  return { ...body };
}

/** 事業者の換金の一覧 */
export async function listRedemptions(d: Deps, wid?: string) {
  const rows = await d.db.query<{ id: string; supplier_id: string; plan: string; hash: string; created_at: string }>(
    wid ? "SELECT * FROM redemptions WHERE supplier_id = ? ORDER BY created_at" : "SELECT * FROM redemptions ORDER BY created_at",
    wid ? [wid] : [],
  );
  return rows.map((r) => ({ id: r.id, supplierId: r.supplier_id, plan: json<unknown>(r.plan), transaction: txLink(r.hash), createdAt: r.created_at }));
}

/** 市町村・寄付者の画面：財源の残高、避難所ごとの給付、配分、交換、換金 */
export async function municipalityOverview(d: Deps) {
  const { world } = d.ledger;
  const now = localNow();
  // 台帳への問い合わせは1回 0.5秒ほどかかるので、互いに依存しないものはまとめて並行に送る
  const sheltersP = Promise.all(
    shelterIds(d).map(async (sid) => {
      const [cnt] = await d.db.query<{ n: number }>("SELECT COUNT(*) AS n FROM citizens WHERE shelter_id = ? AND loc_expiration > ?", [sid, now]);
      const escrows = await d.db.query<{ state: string; n: number; total: number }>("SELECT state, COUNT(*) AS n, SUM(amount) AS total FROM escrows WHERE shelter_id = ? GROUP BY state", [sid]);
      const [fundBalance, cityBalance, benefitBalance] = await Promise.all([
        bal(d, "fund", d.ledger.address(`shelters.${sid}.shelter`)),
        bal(d, "city", d.ledger.address(`shelters.${sid}.shelter`)),
        bal(d, "city", d.ledger.address(`shelters.${sid}.benefit`)),
      ]);
      return {
        shelterId: sid,
        residents: Number(cnt?.n ?? 0),
        fundBalance: fundBalance ?? 0,
        cityBalance: cityBalance ?? 0,
        benefitBalance: benefitBalance ?? 0,
        escrows: Object.fromEntries(escrows.map((e) => [e.state, { count: Number(e.n), amount: roundCents(Number(e.total)) }])),
      };
    }),
  );
  const citizenIds = await d.db.query<{ id: string }>("SELECT id FROM citizens ORDER BY created_at");
  const citizensP = Promise.all(citizenIds.map((r) => citizenDetail(d, r.id, now)));
  const suppliersP = Promise.all(supplierIds(d).map(async (wid) => {
    const [rlusd, cityMpt, fundMpt] = await Promise.all([
      bal(d, "rlusd", world.accounts.suppliers[wid]),
      bal(d, "city", world.accounts.suppliers[wid]),
      bal(d, "fund", world.accounts.suppliers[wid]),
    ]);
    return { supplierId: wid, rlusd, cityMpt: cityMpt ?? 0, fundMpt: fundMpt ?? 0 };
  }));
  const [shelters, citizens, suppliers, ownFundsRlusd, receiverRlusd, receiverFund] = await Promise.all([
    sheltersP, citizensP, suppliersP,
    bal(d, "rlusd", world.accounts.ownFunds),
    bal(d, "rlusd", world.accounts.fundReceiver),
    bal(d, "fund", world.accounts.fundReceiver),
  ]);
  const allDeliveries = [];
  for (const wid of supplierIds(d)) allDeliveries.push(...(await listDeliveries(d, { supplierId: wid })));
  return {
    now: fromRippleTime(now).toISOString(),
    ownFundsRlusd,
    fundReceiver: { rlusd: receiverRlusd, fundMpt: receiverFund ?? 0 },
    suppliers,
    shelters,
    citizens,
    rates: await getRates(d),
    allocations: (await d.db.query<{ id: string; shelter_id: string; amount: number; donations: string; hash: string; created_at: string }>("SELECT * FROM allocations ORDER BY created_at")).map((a) => ({
      id: a.id, shelterId: a.shelter_id, amount: Number(a.amount), donations: json<string[]>(a.donations), transaction: txLink(a.hash), createdAt: a.created_at,
    })),
    deliveries: allDeliveries.sort((x, y) => x.id.localeCompare(y.id)),
    redemptions: await listRedemptions(d),
  };
}

/** 締め切り（発注）の前に、伝えた希望用品を取り消す（受益者アプリの「伝えたのを取り消す」） */
export async function cancelRequest(d: Deps, sid: string, cid: string) {
  assertShelter(d, sid);
  await d.db.query("DELETE FROM requests WHERE shelter_id = ? AND citizen_id = ? AND state = 'requested'", [sid, cid]);
  return { citizenId: cid, cancelled: true };
}
