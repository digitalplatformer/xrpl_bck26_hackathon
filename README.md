# xrpl_bck26_hackathon

**Relief payments with a damage multiplier**: tokens spent in hard-hit areas are redeemed by suppliers at up to ×2. This pays local businesses more for delivering supplies, not just money, to evacuees where they are hardest to reach.

Demo video: [demo.mp4](demo.mp4)

![How the money flows: fund, register, issue, request, buy, redeem, expire](money-flow.gif)

## Situation

We assume the days right after a flood caused by heavy rain and overflowing rivers.

- **Evacuees are in shelters.** Many homes are flooded. People stay in shelters run on behalf of the municipality, often without cash or a way to shop.
- **Damage differs by area.** Some areas are only slightly hit. In others, roads are under water or blocked, and trucks have trouble getting through.
- **The basics are covered, the rest is not.** The government provides the bare minimum, such as water and emergency food. Items people need individually, such as diapers or specific food, tend to fall short.
- **Supplies reach the easy places first.** Local stores and warehouses still have stock, but they naturally deliver to nearby, accessible shelters first. The hardest-hit shelters wait the longest.

## Why

- **Money alone is not enough.** What matters is that evacuees actually receive the supplies they need.
- **Mobilize local businesses.** We assume the government covers the bare minimum. To deliver more on top of that, we want help from local businesses that have stock, such as convenience stores and warehouses.
- **Incentives for hard-to-reach areas.** Purchases in areas that are hard to reach (high damage score) pay suppliers in tokens with a higher exchange multiplier. Delivering there earns more when the tokens are redeemed, which gives local businesses a reason to go.
- **Traceable donations.** Donors can check on-chain that their money was used as intended. In this demo, a donation to a children's fund is applied automatically to children's items (diapers).

## Run (Docker)

```sh
./setup.sh             # set up the ledger on Testnet, then start the API (:8787) and frontend (:5173)
docker compose down    # stop
```

The only file you need to prepare is `.state/local-faucet.json` (not tracked in git):

```json
{ "seed": "sEdXXXXXXXXXXXXXXXXXXXXXXXXXXXX" }
```

This Testnet account must hold **140 RLUSD** before the first run. The ledger setup uses it once and writes `codes/.state/`; later runs skip completed steps and use no more RLUSD.

Right before the demo, pre-register evacuees:

```sh
docker compose run --rm api pnpm seed
```

To start over, delete `codes/.state/` and run `./setup.sh` again (another 140 RLUSD).

## What it does

Disaster-relief payments on XRPL Testnet, with two donors: a municipality and a donor (a children's fund).

- **Benefits**: the municipality issues an MPT backed by its own RLUSD and gives each evacuee daily, time-limited escrows. Eligibility is presence at a shelter, verified through a mock government digital ID (one address per person, to block double claims).
- **Donations**: the donor pays RLUSD, and the municipality mints a fund MPT against it in the same Batch. The fund is allocated to shelters by headcount and pays 50% of diaper costs automatically.
- **Purchasing**: evacuees request supplies (in the app, or by staff for people without phones). Shelters order from suppliers, and the goods-for-MPT exchange is a Batch signed by both sides.
- **Redemption**: suppliers return MPTs to the municipality for RLUSD multiplied by the shelter's damage multiplier (×1 / ×1.5 / ×2 from a damage score), so harder-to-reach shelters pay more.
- **Expiry and return**: unused escrows are cancelled back to the municipality after expiry, and leftover shelter balances are clawed back.

Every transfer of value goes through the ledger, so the donor can trace where the money went.

## Demo simplifications

- **Small, fictional world**: 1 municipality, 3 shelters, 2 suppliers, 6 citizens, 3 items (water, food, diapers).
- **Damage score only**: the multiplier depends only on the damage score. In practice, logistics such as distance and available trucks would also matter.
- **One donation target**: the only donation recipient is the children's fund.
## Damage score

`codes/damege-score/DamageScore.ipynb` estimates a damage score (0–100) per area from past river flood data.

- **Inputs**: rainfall, river water level and simulated inundation rate, each classified as normal / caution / danger.
- **Model**: an inverse Potts model fitted by exact maximum likelihood (only 27 state combinations, so no approximation). The score is the posterior expected severity, not observed damage.
- **To multipliers**: the daily peak score is min-max normalized across all sites and split at 0.3 / 0.7 into small / medium / large damage (×1 / ×1.5 / ×2).
- **In the demo**: three sites' daily values are precomputed (`SETTINGS.scoreByDay` in the API) and published one day at a time by the municipality's "next day" button.

## Dispatch agents

![Dispatch agents reaching consensus](consensus.gif)

After shelters place orders, a municipality agent and one agent per supplier agree on which supplier delivers what to which shelter (`codes/api/src/dispatch.ts`).

1. The municipality agent collects demand per shelter, with each shelter's multiplier.
2. Each supplier agent submits an offer: stock per item, how many shelters it can visit, and shelters it cannot reach.
3. The municipality agent assigns by fixed rules: highest-multiplier shelters first, one supplier per shelter, choosing the supplier with the lowest cumulative expected redemption so the multiplier bonus is spread out.
4. Suppliers reply ACK or NACK (with a revised offer); at most one retry.

The rules decide the assignment, not an LLM. The plan is recorded off-chain, and its hash goes into the exchange Batch memo so anyone can recheck it later.
