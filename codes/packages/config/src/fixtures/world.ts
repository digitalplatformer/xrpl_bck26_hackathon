import type { World } from "../world.ts";

/**
 * テスト用の World（setup が書く codes/.state/world.json と同じ形）。
 * アドレス・ID・ハッシュは架空、時刻は固定の文字列。額は倍率 1（--amount-scale 1）の値。
 * 寄付は2件とも Batch（外側と内側のハッシュ）。
 */
export const worldFixture = {
  network: "wss://s.altnet.rippletest.net:51233",
  createdAt: "2026-12-10T00:30:00.000Z",
  receptionAt: "2026-12-10T01:00:00.000Z",
  accounts: {
    faucet: "rFakeFaucet11111111111111111111111",
    donor: "rFakeDonor111111111111111111111111",
    issuer: "rFakeIssuer11111111111111111111111",
    ownFunds: "rFakeOwnFunds111111111111111111111",
    fundReceiver: "rFakeFundReceiver11111111111111111",
    keeper: "rFakeKeeper11111111111111111111111",
    idBridge: "rFakeIdBridge111111111111111111111",
    damageOracle: "rFakeDamageOracle11111111111111111",
    shelters: {
      S01: { shelter: "rFakeS01Shelter1111111111111111111", reception: "rFakeS01Reception11111111111111111", benefit: "rFakeS01Benefit1111111111111111111" },
      S02: { shelter: "rFakeS02Shelter1111111111111111111", reception: "rFakeS02Reception11111111111111111", benefit: "rFakeS02Benefit1111111111111111111" },
      S03: { shelter: "rFakeS03Shelter1111111111111111111", reception: "rFakeS03Reception11111111111111111", benefit: "rFakeS03Benefit1111111111111111111" },
    },
    suppliers: {
      W01: "rFakeW0111111111111111111111111111",
      W02: "rFakeW0211111111111111111111111111",
    },
    citizens: {
      C01: "rFakeC0111111111111111111111111111",
      C02: "rFakeC0211111111111111111111111111",
      C03: "rFakeC0311111111111111111111111111",
      C04: "rFakeC0411111111111111111111111111",
      C05: "rFakeC0511111111111111111111111111",
      C06: "rFakeC0611111111111111111111111111",
    },
  },
  rlusd: {
    issuer: "rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG",
    currency: "524C555344000000000000000000000000000000",
  },
  mpt: {
    city: {
      issuanceId: "0000000100000000000000000000000000000000000000AA",
      assetScale: 2,
      metadata: {
        ticker: "CITY",
        name: "市分MPT",
        issuer_name: "架空市",
        asset_class: "other",
        additional_info: { donor: "市町村", condition: "location", expires_at: "2026-12-10T01:12:00.000Z" },
      },
    },
    fund: {
      issuanceId: "0000000200000000000000000000000000000000000000BB",
      assetScale: 2,
      metadata: {
        ticker: "FUND",
        name: "基金分MPT",
        issuer_name: "架空市",
        asset_class: "other",
        additional_info: { donor: "子ども基金", purpose: "diaper", discount_rate: 50, expires_at: "2026-12-10T01:08:00.000Z" },
      },
    },
  },
  shelters: {
    S01: { name: "避難所A", district: "Z01", damageClass: "large" },
    S02: { name: "避難所B", district: "Z02", damageClass: "medium" },
    S03: { name: "避難所C", district: "Z03", damageClass: "small" },
  },
  suppliers: {
    W01: { name: "W01" },
    W02: { name: "W02" },
  },
  items: ["water", "food", "diaper"],
  multipliers: { small: 1, medium: 1.5, large: 2 },
  deadlines: {
    discountEnd: "2026-12-10T01:06:00.000Z",
    fundRedeemDeadline: "2026-12-10T01:08:00.000Z",
    t2City: "2026-12-10T01:10:00.000Z",
    cityRedeemDeadline: "2026-12-10T01:12:00.000Z",
  },
  donations: [
    {
      id: "DN-001",
      rlusd: 20,
      fundMpt: 10,
      hash: "AAAA000000000000000000000000000000000000000000000000000000000001",
      innerHashes: {
        rlusd: "AAAA000000000000000000000000000000000000000000000000000000000002",
        fundMpt: "AAAA000000000000000000000000000000000000000000000000000000000003",
      },
    },
    {
      id: "DN-002",
      rlusd: 20,
      fundMpt: 10,
      hash: "AAAA000000000000000000000000000000000000000000000000000000000004",
      innerHashes: {
        rlusd: "AAAA000000000000000000000000000000000000000000000000000000000005",
        fundMpt: "AAAA000000000000000000000000000000000000000000000000000000000006",
      },
    },
  ],
  demo: { ownFundsRlusd: 100, refillUsd: { S01: 30, S02: 10, S03: 10 }, dailyBenefitUsd: 1, amountScale: 1 },
} satisfies World;
