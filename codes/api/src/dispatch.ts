/**
 * 翌日の配達の割り振り（spec/layers/11-dispatch-agent.md）。台帳に触れない純粋な計算。LLM は使わない。
 *
 * 市町村のエージェント（マスター）が需要を出し、事業者のエージェントが条件（在庫・回れる数・行けない避難所）を出す。
 * 割り当ては決まった規則で市町村のエージェントが決め、事業者のエージェントが ACK か NACK を返す。
 * NACK があれば、そのエージェントの条件を出し直してもらって、もう一度だけ割り当て直す（最大2回）。
 */
import { createHash } from "node:crypto";
import type { ItemCode, ShelterId, SupplierId } from "@bck2026/config";
import { roundCents } from "@bck2026/xrpl-kit";
import type { Line } from "./rules.ts";

/** 需要：1つの発注（避難所ごと） */
export interface Demand {
  orderId: string;
  shelterId: ShelterId;
  /** いまの倍率 */
  multiplier: number;
  lines: Line[];
}

/** 事業者のエージェントが出す条件 */
export interface Offer {
  supplierId: SupplierId;
  /** 品目ごとの在庫（すでに引き受けて届けていない分を引いた数） */
  stock: Partial<Record<ItemCode, number>>;
  /** この割り振りで回れる避難所の数 */
  maxStops: number;
  /** 届けられない避難所 */
  exclude: ShelterId[];
}

export interface Assignment {
  orderId: string;
  shelterId: ShelterId;
  supplierId: SupplierId;
  lines: Line[];
  /** 換金見込み額（発注額 × 倍率） */
  expected: number;
  /** 決めた理由（規則から作る説明文） */
  reason: string;
}

export interface Unassigned {
  orderId: string;
  shelterId: ShelterId;
  item: ItemCode;
  qty: number;
}

export interface Allocation {
  assignments: Assignment[];
  unassigned: Unassigned[];
}

const count = (lines: Line[]) => Object.fromEntries(lines.map((l) => [l.item, l.units.length])) as Partial<Record<ItemCode, number>>;
const amountOf = (lines: Line[], prices: Record<ItemCode, number>) => roundCents(lines.reduce((s, l) => s + prices[l.item] * l.units.length, 0));

/**
 * 割り当ての規則（11「割り当ての規則」）
 * 1. 倍率の高い避難所から順に（同じなら避難所の ID 順）
 * 2. 1つの避難所は1つの事業者が届ける。全品目を満たせて回れる数が残っている事業者のうち、
 *    換金見込み額の累計がいちばん少ない事業者（同じなら事業者の ID 順）
 * 3. 1社で満たせなければ品目ごとに分ける。品目ごとに満たせる事業者がなければ、在庫のある分だけ割り当て、残りは割り当てない
 * 4. 1〜3で割り当てられない物が残ったときだけ、組み直す（reassign）。配り切れる組み合わせがなければ、1〜3の結果のまま
 */
export function allocate(demands: Demand[], offers: Offer[], cumulative: Partial<Record<SupplierId, number>>, prices: Record<ItemCode, number>): Allocation {
  const first = allocateInOrder(demands, offers, cumulative, prices);
  if (!first.unassigned.length) return first;
  return reassign(demands, offers, cumulative, prices) ?? first;
}

/** 1〜3：倍率の高い避難所から1つずつ決める */
function allocateInOrder(demands: Demand[], offers: Offer[], cumulative: Partial<Record<SupplierId, number>>, prices: Record<ItemCode, number>): Allocation {
  const st = offers
    .map((o) => ({ ...o, stock: { ...o.stock }, stops: o.maxStops, cum: cumulative[o.supplierId] ?? 0 }))
    .sort((a, b) => a.supplierId.localeCompare(b.supplierId));
  const byCum = <T extends { cum: number; supplierId: string }>(xs: T[]) => [...xs].sort((a, b) => a.cum - b.cum || a.supplierId.localeCompare(b.supplierId));
  const assignments: Assignment[] = [];
  const unassigned: Unassigned[] = [];
  const order = [...demands].sort((a, b) => b.multiplier - a.multiplier || a.shelterId.localeCompare(b.shelterId));

  for (const dm of order) {
    const need = count(dm.lines);
    const reachable = st.filter((s) => !s.exclude.includes(dm.shelterId));
    const give = (s: (typeof st)[number], lines: Line[], reason: string) => {
      for (const l of lines) s.stock[l.item] = (s.stock[l.item] ?? 0) - l.units.length;
      const expected = roundCents(amountOf(lines, prices) * dm.multiplier);
      s.cum = roundCents(s.cum + expected);
      const a = assignments.find((x) => x.orderId === dm.orderId && x.supplierId === s.supplierId);
      if (a) {
        a.lines.push(...lines);
        a.expected = roundCents(a.expected + expected);
        a.reason += `／${reason}`;
      } else {
        s.stops--;
        assignments.push({ orderId: dm.orderId, shelterId: dm.shelterId, supplierId: s.supplierId, lines, expected, reason });
      }
    };

    // 2. 1社で全品目
    const whole = byCum(reachable.filter((s) => s.stops > 0 && Object.entries(need).every(([item, q]) => (s.stock[item as ItemCode] ?? 0) >= q!)));
    if (whole[0]) {
      const s = whole[0];
      const others = whole.slice(1).map((o) => `${o.supplierId} ${o.cum.toFixed(2)}`).join("、");
      give(s, dm.lines.map((l) => ({ ...l, units: [...l.units] })), `倍率×${dm.multiplier}。全品目を満たせる事業者のうち換金見込みの累計が最少（${s.supplierId} ${s.cum.toFixed(2)}${others ? `／${others}` : ""}）`);
      continue;
    }

    // 3. 品目ごとに分ける
    const visiting = new Set<SupplierId>();
    for (const line of dm.lines) {
      const can = (s: (typeof st)[number]) => s.stops > 0 || visiting.has(s.supplierId);
      const full = byCum(reachable.filter((s) => can(s) && (s.stock[line.item] ?? 0) >= line.units.length));
      if (full[0]) {
        visiting.add(full[0].supplierId);
        give(full[0], [{ item: line.item, units: [...line.units] }], `${line.item} を品目ごとに割り当て（1社で全品目を満たせない）`);
        continue;
      }
      // 在庫のある分だけ。在庫の多い事業者から（同じなら累計の少ない順）
      let rest = [...line.units];
      const partial = reachable.filter((s) => can(s) && (s.stock[line.item] ?? 0) > 0).sort((a, b) => (b.stock[line.item] ?? 0) - (a.stock[line.item] ?? 0) || a.cum - b.cum || a.supplierId.localeCompare(b.supplierId));
      for (const s of partial) {
        if (!rest.length) break;
        const n = Math.min(rest.length, s.stock[line.item] ?? 0);
        visiting.add(s.supplierId);
        give(s, [{ item: line.item, units: rest.slice(0, n) }], `${line.item} を在庫の分だけ割り当て`);
        rest = rest.slice(n);
      }
      if (rest.length) unassigned.push({ orderId: dm.orderId, shelterId: dm.shelterId, item: line.item, qty: rest.length });
    }
  }
  return { assignments, unassigned };
}

/** 組み直しで試す組み合わせの上限（避難所3・事業者2なら 3^3 = 27 通り） */
const MAX_COMBOS = 20000;

/**
 * 4. 組み直し：避難所ごとに「どの事業者が行くか」の組み合わせを全部試し、配り切れるものから選ぶ。
 * 選び方（上から順に比べる）：
 *   a. 訪問の数が少ない（1つの避難所に行く事業者は、なるべく1社）
 *   b. 割り振りの後の換金見込み額の累計の差（最大 − 最小）が小さい
 *   c. 試した順が早い（避難所は倍率の高い順、事業者の組は少ない順・ID 順）
 * 2社以上が行く避難所の品目は、事業者の ID 順に、在庫のある分だけ前から取る。
 * 事業者が3社以上だと、この取り方では配り切れる組み合わせを見落とすことがある（デモは2社）。
 */
function reassign(demands: Demand[], offers: Offer[], cumulative: Partial<Record<SupplierId, number>>, prices: Record<ItemCode, number>): Allocation | null {
  const sups = [...offers].sort((a, b) => a.supplierId.localeCompare(b.supplierId));
  const order = [...demands].sort((a, b) => b.multiplier - a.multiplier || a.shelterId.localeCompare(b.shelterId));
  // 事業者の組（空でないもの）。少ない順、同じ数なら ID 順
  const subsets: number[][] = [];
  for (let m = 1; m < 1 << sups.length; m++) subsets.push(sups.map((_, i) => i).filter((i) => m & (1 << i)));
  subsets.sort((a, b) => a.length - b.length || a.join().localeCompare(b.join()));
  if (subsets.length ** order.length > MAX_COMBOS) return null;

  let best: { key: number[]; alloc: Allocation } | null = null;
  const pick: number[][] = [];
  const stops = sups.map(() => 0);

  const evaluate = (): Allocation | null => {
    const stock = sups.map((s) => ({ ...s.stock }));
    const parts: Line[][][] = order.map(() => sups.map(() => []));
    // 見込み額の累計（割り当てるたびに足す）。2社以上が行く避難所の品目は、累計の少ない事業者から取る
    const run = sups.map((s) => cumulative[s.supplierId] ?? 0);
    // 品目ごとに、1社だけが行く避難所を先に、2社以上が行く避難所を後に満たす
    for (const single of [true, false]) {
      for (let d = 0; d < order.length; d++) {
        const dm = order[d]!;
        if ((pick[d]!.length === 1) !== single) continue;
        for (const line of dm.lines) {
          let rest = line.units;
          const who = [...pick[d]!].sort((a, b) => run[a]! - run[b]! || a - b);
          for (const i of who) {
            const n = Math.min(rest.length, stock[i]![line.item] ?? 0);
            if (!n) continue;
            stock[i]![line.item] = (stock[i]![line.item] ?? 0) - n;
            parts[d]![i]!.push({ item: line.item, units: rest.slice(0, n) });
            run[i] = run[i]! + prices[line.item] * n * dm.multiplier;
            rest = rest.slice(n);
          }
          if (rest.length) return null;
        }
      }
    }
    const cum = sups.map((s) => cumulative[s.supplierId] ?? 0);
    const assignments: Assignment[] = [];
    order.forEach((dm, d) => {
      sups.forEach((s, i) => {
        const lines = parts[d]![i]!;
        if (!lines.length) return;
        const expected = roundCents(amountOf(lines, prices) * dm.multiplier);
        cum[i] = roundCents(cum[i]! + expected);
        assignments.push({ orderId: dm.orderId, shelterId: dm.shelterId, supplierId: s.supplierId, lines, expected, reason: '' });
      });
    });
    const spread = roundCents(Math.max(...cum) - Math.min(...cum));
    for (const a of assignments) a.reason = `組み直し：倍率の順に1つずつ決めると配り切れないため、配り切れる組み合わせのうち訪問の数が最少で、累計の差が最小（${spread.toFixed(2)}）のもの`;
    return { assignments, unassigned: [] };
  };

  const walk = (d: number) => {
    if (d === order.length) {
      const alloc = evaluate();
      if (!alloc) return;
      const visits = alloc.assignments.length;
      const cum = sups.map((s) => roundCents((cumulative[s.supplierId] ?? 0) + alloc.assignments.filter((a) => a.supplierId === s.supplierId).reduce((x, a) => x + a.expected, 0)));
      const key = [visits, roundCents(Math.max(...cum) - Math.min(...cum))];
      if (!best || key[0]! < best.key[0]! || (key[0] === best.key[0] && key[1]! < best.key[1]!)) best = { key, alloc };
      return;
    }
    for (const sub of subsets) {
      if (sub.some((i) => sups[i]!.exclude.includes(order[d]!.shelterId) || stops[i]! >= sups[i]!.maxStops)) continue;
      for (const i of sub) stops[i]!++;
      pick[d] = sub;
      walk(d + 1);
      for (const i of sub) stops[i]!--;
    }
  };
  walk(0);
  return best ? (best as { alloc: Allocation }).alloc : null;
}

/** 事業者のエージェント */
export interface SupplierAgent {
  supplierId: SupplierId;
  /** 条件を出す */
  offer(demands: Demand[]): Offer;
  /** 割り当てに ACK か NACK を返す。NACK のときは出し直す条件を付ける */
  review(mine: Assignment[]): { ack: true } | { ack: false; reason: string; offer: Offer };
}

export interface Round {
  offers: Offer[];
  allocation: Allocation;
  replies: { supplierId: SupplierId; ack: boolean; reason?: string }[];
}

export interface Consensus {
  rounds: Round[];
  /** 確定した割り当て（全員が ACK したもの） */
  assignments: Assignment[];
  unassigned: Unassigned[];
  /** 確定した割り当ての表の sha256（交換の Memo に入れる） */
  planHash: string;
}

/** 割り当ての表のハッシュ：発注・避難所・事業者・品目と数量だけを、決まった順に並べた JSON の sha256 */
export function planHash(assignments: Assignment[]): string {
  const rows = assignments
    .map((a) => [a.orderId, a.shelterId, a.supplierId, Object.entries(count(a.lines)).sort(([x], [y]) => x.localeCompare(y))] as const)
    .sort((a, b) => `${a[0]}/${a[2]}`.localeCompare(`${b[0]}/${b[2]}`));
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

/**
 * 合意の手順（11「合意」）。最大2回。2回目でも NACK した事業者の分は割り当てない（翌日の希望用品として伝え直してもらう）
 */
export function negotiate(
  demands: Demand[],
  agents: SupplierAgent[],
  cumulative: Partial<Record<SupplierId, number>>,
  prices: Record<ItemCode, number>,
  maxRounds = 2,
): Consensus {
  const offers = new Map(agents.map((a) => [a.supplierId, a.offer(demands)]));
  const rounds: Round[] = [];
  for (let r = 1; r <= maxRounds; r++) {
    // この回の割り当てに使った条件（NACK で差し替える前のもの）を記録に残す
    const used = [...offers.values()];
    const allocation = allocate(demands, used, cumulative, prices);
    const replies: Round["replies"] = [];
    for (const a of agents) {
      const v = a.review(allocation.assignments.filter((x) => x.supplierId === a.supplierId));
      replies.push(v.ack ? { supplierId: a.supplierId, ack: true } : { supplierId: a.supplierId, ack: false, reason: v.reason });
      if (!v.ack) offers.set(a.supplierId, v.offer);
    }
    rounds.push({ offers: used, allocation, replies });
    const nack = new Set(replies.filter((x) => !x.ack).map((x) => x.supplierId));
    if (!nack.size || r === maxRounds) {
      const assignments = allocation.assignments.filter((x) => !nack.has(x.supplierId));
      const dropped = allocation.assignments
        .filter((x) => nack.has(x.supplierId))
        .flatMap((x) => x.lines.map((l) => ({ orderId: x.orderId, shelterId: x.shelterId, item: l.item, qty: l.units.length })));
      return { rounds, assignments, unassigned: [...allocation.unassigned, ...dropped], planHash: planHash(assignments) };
    }
  }
  throw new Error("unreachable");
}
