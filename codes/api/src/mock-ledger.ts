/**
 * 偽の台帳（MOCK_LEDGER=1 のとき）。Testnet と setup なしで画面（codes/frontend）を動かすための、デモ用の代わり。
 * 送った取引を、残高（MPT・RLUSD）・Credential・エスクローの記録に当てるだけで、署名も検証もしない。
 * 起動ごとに鍵を作り直し、setup の後の状態（給付用への補充・寄付・基金の受け取り用）から始める。
 */
import { CITIZEN_IDS, DEADLINE_OFFSETS_MIN, DEMO, ITEMS, MULTIPLIERS, RLUSD, SHELTERS, SUPPLIERS, type World } from "@bck2026/config";
import { fromMptValue, type Tx } from "@bck2026/xrpl-kit";
import { randomBytes } from "node:crypto";
import { Wallet } from "xrpl";
import type { Ledger } from "./ledger.ts";
import { RIPPLE_EPOCH } from "./ledger.ts";

const CITY = "00000001MOCKCITY000000000000000000000000000000AA";
const FUND = "00000002MOCKFUND000000000000000000000000000000BB";
const ACCEPTED = 0x00010000;

/** 鍵の名前（World.accounts のパス） */
function keyNames(): string[] {
  return [
    "faucet", "donor", "issuer", "ownFunds", "fundReceiver", "keeper", "idBridge", "damageOracle",
    ...Object.keys(SHELTERS).flatMap((s) => ["shelter", "reception", "benefit"].map((r) => `shelters.${s}.${r}`)),
    ...Object.keys(SUPPLIERS).map((w) => `suppliers.${w}`),
    ...CITIZEN_IDS.map((c) => `citizens.${c}`),
  ];
}

export function openMockLedger(): Ledger {
  const wallets = Object.fromEntries(keyNames().map((k) => [k, Wallet.generate()])) as Record<string, Wallet>;
  const a = (k: string) => wallets[k]!.address;
  const now = new Date();
  const at = (min: number) => new Date(now.getTime() + min * 60_000).toISOString();
  // 期限は setup と同じ並び。デモで触れる時間を取るため、分ではなく時間（×60）で置く
  const deadlines = Object.fromEntries(Object.entries(DEADLINE_OFFSETS_MIN).map(([k, m]) => [k, at(m * 60)])) as World["deadlines"];
  const meta = (ticker: string, extra: object) => ({ ticker, name: ticker, issuer_name: "A市", asset_class: "other" as const, additional_info: { donor: "", expires_at: deadlines.cityRedeemDeadline, ...extra } });
  const world: World = {
    network: "mock",
    createdAt: now.toISOString(),
    receptionAt: now.toISOString(),
    accounts: {
      faucet: a("faucet"), donor: a("donor"), issuer: a("issuer"), ownFunds: a("ownFunds"), fundReceiver: a("fundReceiver"),
      keeper: a("keeper"), idBridge: a("idBridge"), damageOracle: a("damageOracle"),
      shelters: Object.fromEntries(Object.keys(SHELTERS).map((s) => [s, { shelter: a(`shelters.${s}.shelter`), reception: a(`shelters.${s}.reception`), benefit: a(`shelters.${s}.benefit`) }])) as World["accounts"]["shelters"],
      suppliers: Object.fromEntries(Object.keys(SUPPLIERS).map((w) => [w, a(`suppliers.${w}`)])) as World["accounts"]["suppliers"],
      citizens: Object.fromEntries(CITIZEN_IDS.map((c) => [c, a(`citizens.${c}`)])),
    },
    rlusd: { ...RLUSD },
    mpt: {
      city: { issuanceId: CITY, assetScale: 2, metadata: meta("CITY", { condition: "location" }) },
      fund: { issuanceId: FUND, assetScale: 2, metadata: meta("FUND", { purpose: "diaper", discount_rate: 50, expires_at: deadlines.fundRedeemDeadline }) },
    },
    shelters: SHELTERS,
    suppliers: SUPPLIERS,
    items: ITEMS,
    multipliers: MULTIPLIERS,
    deadlines,
    donations: Array.from({ length: DEMO.donationCount }, (_, i) => ({
      id: `DN-00${i + 1}`, rlusd: DEMO.donationRlusd, fundMpt: DEMO.donationFundMpt, hash: hex64(), innerHashes: { rlusd: hex64(), fundMpt: hex64() },
    })),
    demo: { ownFundsRlusd: DEMO.ownFundsRlusd, refillUsd: DEMO.refillUsd, dailyBenefitUsd: DEMO.dailyBenefitUsd, amountScale: 1 },
  };

  // 残高：`${資産}:${アドレス}`。資産は MPT の ID か "RLUSD"。MPT は保有の準備（MPTokenAuthorize）の後だけキーがある
  const bal = new Map<string, number>();
  const add = (asset: string, addr: string, v: number) => bal.set(`${asset}:${addr}`, Math.round(((bal.get(`${asset}:${addr}`) ?? 0) + v) * 100) / 100);
  // setup の後の状態：給付用への補充、自主財源、寄付（RLUSD と基金分MPT）、避難所・事業者の保有の準備
  for (const s of Object.keys(SHELTERS)) {
    add(CITY, a(`shelters.${s}.benefit`), DEMO.refillUsd[s as keyof typeof DEMO.refillUsd]);
    add(CITY, a(`shelters.${s}.shelter`), 0);
    add(FUND, a(`shelters.${s}.shelter`), 0);
  }
  for (const w of Object.keys(SUPPLIERS)) {
    add(CITY, a(`suppliers.${w}`), 0);
    add(FUND, a(`suppliers.${w}`), 0);
    add("RLUSD", a(`suppliers.${w}`), 0);
  }
  add("RLUSD", a("ownFunds"), DEMO.ownFundsRlusd);
  add("RLUSD", a("fundReceiver"), DEMO.donationRlusd * DEMO.donationCount);
  add(FUND, a("fundReceiver"), DEMO.donationFundMpt * DEMO.donationCount);

  const creds = new Map<string, Tx[]>();
  const escrows = new Map<string, { owner: string; dest: string; asset: string; amount: number }>();
  let seq = 1000;
  const rippleNow = () => Math.floor(Date.now() / 1000) - RIPPLE_EPOCH;

  const amountOf = (amt: unknown): { asset: string; v: number } | undefined => {
    if (typeof amt !== "object" || !amt) return undefined;
    const o = amt as Record<string, string>;
    if (o.mpt_issuance_id) return { asset: o.mpt_issuance_id, v: fromMptValue(o.value!) };
    if (o.currency === RLUSD.currency) return { asset: "RLUSD", v: Number(o.value) };
    return undefined;
  };

  // 取引を台帳の記録に当てる。issuer への送付は焼却、issuer からは発行とみなす
  function apply(tx: Tx, sequence: number) {
    const t = tx as Record<string, any>;
    switch (t.TransactionType) {
      case "Payment": {
        const m = amountOf(t.Amount);
        if (!m) return;
        if (t.Account !== world.accounts.issuer) add(m.asset, t.Account, -m.v);
        if (t.Destination !== world.accounts.issuer) add(m.asset, t.Destination, m.v);
        return;
      }
      case "MPTokenAuthorize":
        if (!t.Holder) add(t.MPTokenIssuanceID, t.Account, 0);
        return;
      case "CredentialCreate": {
        const list = creds.get(t.Subject) ?? [];
        list.push({ Issuer: t.Account, CredentialType: t.CredentialType, Flags: 0, ...(t.Expiration ? { Expiration: t.Expiration } : {}) } as never);
        creds.set(t.Subject, list);
        return;
      }
      case "CredentialAccept": {
        const c = (creds.get(t.Account) ?? []).find((x: any) => x.Issuer === t.Issuer && x.CredentialType === t.CredentialType) as any;
        if (c) c.Flags |= ACCEPTED;
        return;
      }
      case "CredentialDelete": {
        const list = creds.get(t.Subject) ?? [];
        creds.set(t.Subject, list.filter((x: any) => !(x.Issuer === t.Issuer && x.CredentialType === t.CredentialType)));
        return;
      }
      case "EscrowCreate": {
        const m = amountOf(t.Amount)!;
        // 本物の台帳と同じく、残高が足りなければ失敗させる（給付用は避難所ごとに補充の分しかない）
        if ((bal.get(`${m.asset}:${t.Account}`) ?? 0) < m.v) throw new Error(`偽の台帳：${t.Account} の残高が足りず、エスクローを作れません`);
        add(m.asset, t.Account, -m.v);
        escrows.set(`${t.Account}:${sequence}`, { owner: t.Account, dest: t.Destination, asset: m.asset, amount: m.v });
        return;
      }
      case "EscrowFinish":
      case "EscrowCancel": {
        const key = `${t.Owner}:${t.OfferSequence}`;
        const e = escrows.get(key);
        if (!e) throw new Error(`偽の台帳：エスクロー ${key} がありません`);
        add(e.asset, t.TransactionType === "EscrowFinish" ? e.dest : e.owner, e.amount);
        escrows.delete(key);
        return;
      }
      case "Clawback": {
        const m = amountOf(t.Amount)!;
        add(m.asset, t.Holder, -m.v);
        return;
      }
      default:
        // DelegateSet などは記録しない
        return;
    }
  }

  const client = {
    isConnected: () => true,
    async request(req: any) {
      if (req.command === "ledger_entry" && req.mptoken) {
        const v = bal.get(`${req.mptoken.mpt_issuance_id}:${req.mptoken.account}`);
        if (v === undefined) throw Object.assign(new Error("entryNotFound"), { data: { error: "entryNotFound" } });
        return { result: { node: { MPTAmount: String(Math.round(v * 100)) } } };
      }
      if (req.command === "account_objects") return { result: { account_objects: creds.get(req.account) ?? [] } };
      if (req.command === "account_lines") {
        const v = bal.get(`RLUSD:${req.account}`);
        return { result: { lines: v === undefined ? [] : [{ currency: RLUSD.currency, balance: String(v) }] } };
      }
      throw new Error(`偽の台帳が知らない要求：${req.command}`);
    },
  };

  const ledger: Ledger = {
    world,
    wallet: (k) => {
      const w = wallets[k];
      if (!w) throw new Error(`${k} の鍵がありません`);
      return w;
    },
    address: (k) => ledger.wallet(k).address,
    register(k, seed) {
      wallets[k] = Wallet.fromSeed(seed);
    },
    client: async () => client as never,
    now: async () => rippleNow(),
    closedAt: async () => new Date(),
    async submit(_signer, tx) {
      apply(tx, seq++);
      return { code: "tesSUCCESS", hash: hex64() } as never;
    },
    async batch(_outer, inners) {
      const raws = inners.map((t) => {
        const s = seq++;
        apply(t, s);
        return { RawTransaction: { ...t, Sequence: s } };
      });
      return {
        code: "tesSUCCESS", hash: hex64(), ledgerIndex: 1, tx: { RawTransactions: raws },
        inner: inners.map((t) => ({ type: t.TransactionType, account: String(t.Account), code: "tesSUCCESS", hash: hex64() })),
        ok: true, applied: inners.length, unverified: 0,
      } as never;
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
  return ledger;
}

function hex64() {
  return randomBytes(32).toString("hex").toUpperCase();
}
