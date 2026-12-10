import { MULTIPLIERS, type Donation, donationMemoFields } from "@bck2026/config";
import {
  INNER_UNVERIFIED,
  type Tx,
  type TxOutcome,
  XrplTxError,
  assertIssuanceLimit,
  innerCode,
  memo,
  mpt,
  mptOutstanding,
  rlusd,
  rlusdBalance,
  sendBatch,
} from "@bck2026/xrpl-kit";
import { hashes } from "xrpl";
import type { SetupContext, Step } from "../context.ts";
import { KEY } from "../keys.ts";
import { donationIds } from "../world-builder.ts";
import { txHash, walletOf } from "./wallet.ts";

const STEP = "手順8 寄付";

export const NOT_APPLIED_MESSAGE =
  "寄付のBatchの外側は台帳に入りましたが、内側が台帳に入っていません。二重に送らないよう止めます";
export const UNVERIFIED_MESSAGE =
  "寄付のBatchの結果を確かめられませんでした。二重に送らないよう止めます。流し直すと台帳を引き直します";

/**
 * 内側の結果コードから寄付が済んだかを決める。Batch が台帳に入らなかったときに2つの取引に分けて送る切り替えはしない
 * （2026-12-10）。済んでいなければ、ほかの取引と同じくその場で止める。
 * - done：内側がすべて tesSUCCESS
 * - unverified：確かめられなかった内側がある。流し直すと引き直す
 * - not-applied：それ以外（未適用、一部だけ入った）。手で確かめる
 */
export function judgeDonationInner(inner: string[]): "done" | "unverified" | "not-applied" {
  if (inner.length > 0 && inner.every((c) => c === "tesSUCCESS")) return "done";
  if (inner.some((c) => c === INNER_UNVERIFIED)) return "unverified";
  return "not-applied";
}

/** 寄付の Batch を送った記録（setup-state.json の donation-batch:<id>）。内側の結果は記録せず、使うたびに台帳で引く */
export interface BatchRecord {
  code: string;
  hash: string;
  /** 外側が入った台帳の番号。内側は同じ台帳に入るので、この番号だけを範囲にして引く */
  ledgerIndex?: number;
  /** ledger：流し直しで台帳から引いた外側から作った（内側のハッシュは台帳の JSON から求め直したもの） */
  source?: "ledger";
  inner: { type: string; account: string; hash: string }[];
}

/** 台帳から引いた外側（tesSUCCESS）から記録を作る。内側のハッシュは外側の RawTransactions から求める */
export function batchRecordFromLedger(o: TxOutcome): BatchRecord {
  const raws: Tx[] = o.tx?.RawTransactions ?? [];
  if (raws.length === 0) throw new Error(`寄付の Batch（${o.hash}）の RawTransactions を台帳から読めません`);
  return {
    source: "ledger",
    code: o.code,
    hash: txHash(o),
    ...(o.ledgerIndex === undefined ? {} : { ledgerIndex: o.ledgerIndex }),
    inner: raws.map((r) => ({ type: r.RawTransaction.TransactionType, account: r.RawTransaction.Account, hash: hashes.hashSignedTx(r.RawTransaction) })),
  };
}

/** 基金分の発行上限。incomingBacking は同じ取引の中で先に入る寄付の RLUSD */
async function assertFundLimit(ctx: SetupContext, fundId: string, incomingBacking: number, label: string): Promise<void> {
  assertIssuanceLimit(
    {
      outstanding: await mptOutstanding(ctx.client, fundId),
      amount: ctx.amounts.donationFundMpt,
      backing: await rlusdBalance(ctx.client, walletOf(ctx, "fundReceiver").address),
      incomingBacking,
      maxMultiplier: Math.max(...Object.values(MULTIPLIERS)),
    },
    label,
  );
}

function donationMemo(id: string) {
  return memo(donationMemoFields(id));
}

/**
 * 寄付の Batch：外側は寄付用、BatchSigners に発行用。内側は RLUSD の Payment と基金分MPTの Payment（Memo つき）。
 * 外側のハッシュを送る前に記録するので、検証を待つ間に止まっても、流し直しで台帳を引く。
 * 外側が tesSUCCESS で台帳に入ったときだけ記録する。それ以外はほかの取引と同じく例外で止まる（pending は残るので、
 * 流し直すと台帳を引き、入っていないと確定してから送り直す）。
 */
async function sendDonationBatch(ctx: SetupContext, id: string, fundId: string): Promise<BatchRecord> {
  const donor = walletOf(ctx, "donor");
  const issuer = walletOf(ctx, "issuer");
  const fundReceiver = walletOf(ctx, "fundReceiver").address;
  return ctx.progress.onceTx(
    KEY.donationBatch(id),
    ctx.client,
    async (onSigned) => {
      await assertFundLimit(ctx, fundId, ctx.amounts.donationRlusd, `寄付 ${id} の基金分MPT`);
      const inners: Tx[] = [
        { TransactionType: "Payment", Account: donor.address, Destination: fundReceiver, Amount: rlusd(ctx.amounts.donationRlusd) },
        {
          TransactionType: "Payment",
          Account: issuer.address,
          Destination: fundReceiver,
          Amount: mpt(fundId, ctx.amounts.donationFundMpt),
          Memos: [donationMemo(id)],
        },
      ];
      const o = await sendBatch(ctx.client, donor, inners, [issuer], { onSigned });
      ctx.log(STEP, `${id} の Batch：外側 ${o.code}`, o.hash);
      // meta がないのに tes/tec なのは、台帳にあるかどうか分からないとき
      if (!o.meta && /^(tes|tec)/.test(o.code)) throw new Error(`${UNVERIFIED_MESSAGE}（${id}：外側 ${o.code} ${o.hash ?? ""}）`);
      if (o.code !== "tesSUCCESS" || o.hash === undefined) throw new XrplTxError(`寄付 ${id} の Batch`, o.code, o.hash);
      const record: BatchRecord = {
        code: o.code,
        hash: o.hash,
        ...(o.ledgerIndex === undefined ? {} : { ledgerIndex: o.ledgerIndex }),
        inner: o.inner.map(({ type, account, hash }) => ({ type, account, hash })),
      };
      return { value: record, hash: o.hash };
    },
    batchRecordFromLedger,
  );
}

/** 内側のハッシュを、送った人で RLUSD（寄付用）と基金分MPT（発行用）に分ける */
function innerHashesOf(record: BatchRecord, ctx: SetupContext): Donation["innerHashes"] {
  const by = (account: string, label: string) => {
    const x = record.inner.find((i) => i.account === account);
    if (!x) throw new Error(`寄付の Batch（${record.hash}）に${label}の内側がありません`);
    return x.hash;
  };
  return { rlusd: by(walletOf(ctx, "donor").address, "RLUSD の Payment"), fundMpt: by(walletOf(ctx, "issuer").address, "基金分MPTの Payment") };
}

/**
 * デモの寄付（DN-001、DN-002）を順に Batch で送る。外側が台帳に入ったら、内側をハッシュで1件ずつ引いて確かめる。
 * 内側がすべて tesSUCCESS でなければ止まる（2つの取引に分けて送り直さない）。
 */
export const donate: Step = async (ctx: SetupContext) => {
  const fundId = ctx.progress.value<string>(KEY.mptFund);
  for (const id of donationIds()) {
    const d = await ctx.progress.once(KEY.donation(id), async () => {
      const record = await sendDonationBatch(ctx, id, fundId);
      const inner = await Promise.all(record.inner.map(async (x) => ({ ...x, code: await innerCode(ctx.client, x.hash, record.ledgerIndex) })));
      const judged = judgeDonationInner(inner.map((x) => x.code));
      if (judged !== "done") {
        const detail = inner.map((x) => `${x.type} ${x.code} ${x.hash}`).join("、");
        if (judged === "unverified") throw new Error(`${UNVERIFIED_MESSAGE}（${id}：外側 ${record.code} ${record.hash}、内側 ${detail}）`);
        const recomputed = record.source === "ledger" ? "内側のハッシュは流し直しで台帳から求め直したもの。" : "";
        throw new Error(
          `${NOT_APPLIED_MESSAGE}（${id}：外側 ${record.code} ${record.hash}、内側 ${detail}）。${recomputed}` +
            `台帳で外側 ${record.hash} の内側を確かめ、setup-state.json を直して流し直してください`,
        );
      }
      const donation: Donation = {
        id,
        rlusd: ctx.amounts.donationRlusd,
        fundMpt: ctx.amounts.donationFundMpt,
        hash: record.hash,
        innerHashes: innerHashesOf(record, ctx),
      };
      return { value: donation };
    });
    ctx.log(STEP, `${id}：Batch で送れました`, d.hash);
  }
};
