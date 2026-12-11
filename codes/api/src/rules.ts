/**
 * 規則（台帳に触れない純粋な計算）。LLM は使わない。
 * - 給付エスクローの日程（03「給付エスクローの期限と完了」）
 * - 19:00 の発注：割引、払える人の判定、事業者への割り振り（04）
 * - 受け取り：届かなかった分の割り当て（04）
 * - 被害スコアから倍率、換金額と換金の Memo（03・07）
 */
import { createHash } from "node:crypto";
import type { DamageClass, ItemCode, SupplierId } from "@bck2026/config";
import { roundCents } from "@bck2026/xrpl-kit";

// ---------- 給付エスクローの日程 ----------

export interface EscrowWindow {
  day: number;
  /** Ripple の時刻（2000-01-01 からの秒） */
  finishAfter: number;
  cancelAfter: number;
}

/** day 日目（1から）の分：FinishAfter＝その日の開始、CancelAfter＝その日の終わり＋猶予 */
export function escrowSchedule(start: number, days: number, daySeconds: number, graceSeconds: number): EscrowWindow[] {
  return Array.from({ length: days }, (_, i) => ({
    day: i + 1,
    finishAfter: start + i * daySeconds,
    cancelAfter: start + (i + 1) * daySeconds + graceSeconds,
  }));
}

// ---------- 発注 ----------

export type Items = Partial<Record<ItemCode, number>>;

export interface OrderRequest {
  citizenId: string;
  items: Items;
  /** 本人が今使える市分（前日までの残高＋今日の給付エスクロー） */
  available: number;
}

/** 発注した1個：誰の分か、基金の負担 */
export interface Unit {
  citizenId: string;
  fund: number;
}

export interface DeliveryPlan {
  supplierId: SupplierId;
  lines: { item: ItemCode; units: Unit[] }[];
}

export interface OrderPlan {
  /** 発注に含めた人と、本人の負担（割引後） */
  included: { citizenId: string; own: number; fund: number }[];
  /** 市分が足りず含めなかった人 */
  excluded: string[];
  deliveries: DeliveryPlan[];
  /** 使った基金分の枠 */
  fundUsed: number;
}

export interface OrderRule {
  prices: Record<ItemCode, number>;
  /** 割引の対象の品目と割引率（0〜1）。割引の受付の終わりの後は null */
  discount: { item: ItemCode; rate: number } | null;
  /** 避難所の基金分の枠の残り */
  fundLeft: number;
  suppliers: SupplierId[];
}

const ITEM_ORDER: ItemCode[] = ["water", "food", "diaper"];

/**
 * 申告を受付順に見て、割引（品目に付く。枠の分まで）を当て、本人の市分で払える人だけを含める。
 * 品目ごとの個数を事業者で等分し、端数は交互に回す（04「事業者への割り振り」）。
 */
export function planOrder(requests: OrderRequest[], rule: OrderRule): OrderPlan {
  let fundLeft = rule.fundLeft;
  const included: OrderPlan["included"] = [];
  const excluded: string[] = [];
  /** 品目ごとに、受付順に並べた1個ずつ */
  const units: Record<string, Unit[]> = {};
  for (const r of requests) {
    let cost = 0;
    let fund = 0;
    const mine: Record<string, Unit[]> = {};
    for (const item of ITEM_ORDER) {
      const q = r.items[item] ?? 0;
      for (let i = 0; i < q; i++) {
        const price = rule.prices[item];
        let f = 0;
        if (rule.discount && rule.discount.item === item) f = roundCents(Math.max(0, Math.min(price * rule.discount.rate, fundLeft - fund)));
        cost = roundCents(cost + price);
        fund = roundCents(fund + f);
        (mine[item] ??= []).push({ citizenId: r.citizenId, fund: f });
      }
    }
    const own = roundCents(cost - fund);
    if (cost === 0) continue;
    if (own > r.available + 1e-9) {
      excluded.push(r.citizenId);
      continue;
    }
    fundLeft = roundCents(fundLeft - fund);
    included.push({ citizenId: r.citizenId, own, fund });
    for (const [item, list] of Object.entries(mine)) (units[item] ??= []).push(...list);
  }
  const deliveries: DeliveryPlan[] = rule.suppliers.map((supplierId) => ({ supplierId, lines: [] }));
  let turn = 0;
  for (const item of ITEM_ORDER) {
    const list = units[item] ?? [];
    if (!list.length) continue;
    const n = rule.suppliers.length;
    const split = rule.suppliers.map(() => Math.floor(list.length / n));
    for (let k = 0; k < list.length % n; k++) split[turn++ % n]!++;
    let at = 0;
    split.forEach((qty, v) => {
      if (!qty) return;
      deliveries[v]!.lines.push({ item, units: list.slice(at, at + qty) });
      at += qty;
    });
  }
  return { included, excluded, deliveries: deliveries.filter((d) => d.lines.length), fundUsed: roundCents(rule.fundLeft - fundLeft) };
}

// ---------- 受け取り ----------

export interface Settlement {
  /** 本人ごとに集める市分（届いた分の割引後の額） */
  collect: Record<string, number>;
  /** 事業者に払う市分と基金分 */
  city: number;
  fund: number;
  /** 品目ごとの届いた数 */
  received: Items;
  /** 基金の負担の行（品目ごと）：交換の Memo に書く */
  fundLines: [ItemCode, number][];
}

/**
 * 届いた数で精算する。届かなかった分は受付順の後ろの人から外す（04「受け取り」3）。
 * received を省くと、全部届いたとみなす。
 */
export function settleDelivery(plan: DeliveryPlan, prices: Record<ItemCode, number>, received?: Items): Settlement {
  const collect: Record<string, number> = {};
  const got: Items = {};
  const fundLines: [ItemCode, number][] = [];
  let city = 0;
  let fund = 0;
  for (const line of plan.lines) {
    const n = Math.max(0, Math.min(line.units.length, received?.[line.item] ?? line.units.length));
    got[line.item] = n;
    let lineFund = 0;
    for (const u of line.units.slice(0, n)) {
      const own = roundCents(prices[line.item] - u.fund);
      collect[u.citizenId] = roundCents((collect[u.citizenId] ?? 0) + own);
      city = roundCents(city + own);
      lineFund = roundCents(lineFund + u.fund);
    }
    if (lineFund > 0) fundLines.push([line.item, lineFund]);
    fund = roundCents(fund + lineFund);
  }
  return { collect, city, fund, received: got, fundLines };
}

// ---------- 被害スコアと倍率 ----------

export interface ScoreRow {
  district: string;
  /** ISO 8601 */
  from: string;
  score: number;
}

/** 小（0〜29.9）、中（30.0〜69.9）、大（70.0〜）。小数1桁に丸めた後の値で判定する（07） */
export function damageClassOf(score: number): DamageClass {
  const s = Math.round(score * 10) / 10;
  return s >= 70 ? "large" : s >= 30 ? "medium" : "small";
}

/** その時刻にその地区で有効だったスコア（from がその時刻以前で最も新しい行） */
export function scoreAt(rows: ScoreRow[], district: string, at: Date): number | undefined {
  let best: ScoreRow | undefined;
  for (const r of rows) {
    if (r.district !== district || new Date(r.from) > at) continue;
    if (!best || new Date(r.from) >= new Date(best.from)) best = r;
  }
  return best?.score;
}

/** 公開する履歴の形と、その version（履歴全体を決まった形に並べた JSON の sha256） */
export function scoreHistory(rows: ScoreRow[]): { version: string; districts: Record<string, { from: string; score: number }[]> } {
  const districts: Record<string, { from: string; score: number }[]> = {};
  for (const r of [...rows].sort((a, b) => a.district.localeCompare(b.district) || a.from.localeCompare(b.from))) {
    (districts[r.district] ??= []).push({ from: r.from, score: r.score });
  }
  const version = createHash("sha256").update(JSON.stringify(districts)).digest("hex");
  return { version, districts };
}

// ---------- 換金 ----------

export interface ExchangeForRedeem {
  shelterId: string;
  district: string;
  /** 交換の取引が入った台帳の閉じた時刻 */
  closedAt: Date;
  city: number;
  fund: number;
  /** 納品の記録の品目 */
  items: ItemCode[];
  /** 基金の負担の行の品目 */
  fundItems: ItemCode[];
}

export interface RedeemRule {
  scores: ScoreRow[];
  multipliers: Record<DamageClass, number>;
  allowedItems: ItemCode[];
  fundPurpose: ItemCode;
  /** 締め切りを過ぎた財源は換金しない */
  cityOpen: boolean;
  fundOpen: boolean;
}

/** 換金の Memo の1行：避難所、地区、スコア、倍率、MPT の額 */
export type RedeemLine = [string, string, number, number, string];

export interface RedeemPlan {
  city: { mpt: number; rlusd: number; lines: RedeemLine[] };
  fund: { mpt: number; rlusd: number; lines: RedeemLine[] };
  /** 換金しない交換と理由 */
  rejected: { index: number; reason: string }[];
}

/**
 * 交換ごとに「MPT × その交換の時点の倍率」を足す（03「換金」）。
 * 品目の一覧にない品目を含む交換と、使途の違う基金分は換金しない。同じ（避難所, スコア）の行はまとめる。
 */
export function planRedeem(exchanges: ExchangeForRedeem[], rule: RedeemRule): RedeemPlan {
  const out: RedeemPlan = { city: { mpt: 0, rlusd: 0, lines: [] }, fund: { mpt: 0, rlusd: 0, lines: [] }, rejected: [] };
  const add = (part: RedeemPlan["city"], e: ExchangeForRedeem, score: number, rate: number, amount: number) => {
    part.mpt = roundCents(part.mpt + amount);
    part.rlusd = roundCents(part.rlusd + amount * rate);
    const line = part.lines.find((l) => l[0] === e.shelterId && l[2] === score);
    if (line) line[4] = roundCents(Number(line[4]) + amount).toFixed(2);
    else part.lines.push([e.shelterId, e.district, score, rate, amount.toFixed(2)]);
  };
  exchanges.forEach((e, index) => {
    if (e.items.some((i) => !rule.allowedItems.includes(i))) return out.rejected.push({ index, reason: "品目の一覧にない品目を含む" });
    const score = scoreAt(rule.scores, e.district, e.closedAt);
    if (score === undefined) return out.rejected.push({ index, reason: "交換の時点の被害スコアがない" });
    const rate = rule.multipliers[damageClassOf(score)];
    if (e.city > 0 && rule.cityOpen) add(out.city, e, score, rate, e.city);
    if (e.fund > 0) {
      if (e.fundItems.some((i) => i !== rule.fundPurpose)) out.rejected.push({ index, reason: "基金分の使途が違う" });
      else if (rule.fundOpen) add(out.fund, e, score, rate, e.fund);
    }
  });
  return out;
}
