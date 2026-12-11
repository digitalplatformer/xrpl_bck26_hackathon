# api

API that handles XRPL. Built before the screens (`codes/ui`).

- Node.js 24+ (uses the built-in `node:sqlite`), TypeScript, [Hono](https://hono.dev/)
- The database is SQLite for now. It will move to PostgreSQL later, so SQL is written in a generic, dialect-free style and used through the `Database` interface in `src/db.ts`
- SQLite data (`data/`) is not in git

## Running

```sh
cd codes
pnpm install
pnpm --filter @bck2026/api dev    # http://localhost:8787
curl localhost:8787/health        # {"status":"ok","database":"ok"}
```

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | Port to listen on |
| `DATABASE_PATH` | `data/api.sqlite3` | SQLite file (relative to `codes/api`) |

## Ledger config (world.json)

At startup, `readWorld()` from `@bck2026/config` reads `codes/.state/world.json`. Setup (`pnpm --filter @bck2026/setup start`) writes this file, so it does not exist before setup.

- If read: prints "Loaded ledger config (issuer <issuer address>)"
- If missing: prints "world.json not found (ledger endpoints do not work before setup)"
- If unreadable for another reason (corrupted, etc.): prints "Could not read world.json (<reason>)"

Startup continues in every case. `/health` works without world.json. Without world.json, ledger endpoints return 503. When world.json exists, keys.json (keys written by setup) is also read.

| Variable | Default | Meaning |
|---|---|---|
| `DAY_SECONDS` | `120` | Length of a demo "day" in seconds. Daily boundary for benefit escrows |
| `GRACE_SECONDS` | `30` | Grace period of benefit escrows (seconds from end of day to expiry) |
| `DISPATCH_AUTO` | `1` | If `0`, orders do not create deliveries; assign them in bulk with `POST /municipality/dispatches` (spec 11) |
| `XRPL_WSS` | Testnet | Node to connect to (`@bck2026/xrpl-kit`) |

(Log messages above are translated; the API prints them in Japanese.)

## Endpoints

Numbers are ①–⑧ in `spec/overview-flow.html`. ① Donation is done by setup. `transactions` / `transaction` in responses contain transaction hashes and explorer URLs.

| Method | Path | Actor | Description |
|---|---|---|---|
| GET | `/health` | — | Sends `SELECT 1` to the database; 200 `{"status":"ok","database":"ok"}` on success, 503 on failure |
| GET | `/scores` | Municipality | Damage score history and `version` (sha256 of the whole history). Not written to the ledger (07). Initially, shelter districts start at values matching their damage class (small 22, medium 47, large 86). After that, the nightly batch (`POST /demo/next-day`) adds one day at a time |
| GET | `/demo/day` | Municipality | Current demo day (`{ day, maxDays }`). Kept separately from ledger time |
| POST | `/demo/next-day` | Municipality | Demo nightly batch. Publishes that day's damage score from precomputed data (`SETTINGS.scoreByDay`) and advances to the next day. The municipality screen's "Next day" |
| POST | `/scores` | Municipality | Appends `{district, score, from?}` to the history (past rows are unchanged) |
| GET | `/rates` | Municipality | Current score, class and multiplier per shelter |
| POST | `/id-bridge/verifications` | ID bridge | `{ppid, citizenId}`. Issues `FLOOD26:ID:VERIFIED` to only one address per PPID. A different pairing returns 409 |
| POST | `/id-bridge/people` | ID bridge | `{name, birth}` (birth is 8 digits). Finds the person by name and birth date; if not found, creates an account on the spot (generates a key and sends 2 XRP from the local faucet; IDs start at C07). Then issues the identity Credential. Setup citizens (C01–C06) are found by either Japanese or English name (`src/people.ts`) |
| GET | `/people` | — | List of people who can be received (name, birth date, how they receive; no keys). Added to the name table on screen |
| POST | `/shelters/:sid/receptions` | ② Shelter | `{citizenId, days?}` (days 1–5, default 5). Checks on the ledger that the person is verified and has no valid presence (else 400 / 409), then the reception terminal sends delegation, reception ① (holding setup) and reception ② (presence Credential and benefit escrows). `elapsedMs` is the time taken |
| POST | `/shelters/:sid/requests` | ④ Beneficiary / representative | `{citizenId, items: {water, food, diaper}, staffId?}`. 400 if it exceeds what can be requested today (city MPT on hand + today's benefit; diapers include the discount). Not written to the ledger |
| GET | `/shelters/:sid/requests` | Shelter | List of requests |
| POST | `/shelters/:sid/orders` | ⑥ Shelter | The 19:00 order. Applies the discount (50% of diapers, up to the allocation), includes only people who can pay, and completes their escrow for today with EscrowFinish. Proceeds to supplier assignment (11) (no deliveries if `DISPATCH_AUTO=0`) |
| GET | `/shelters/:sid/deliveries` | Shelter | List of deliveries |
| POST | `/shelters/:sid/deliveries/:did/receive` | ⑤⑦ Shelter | `{received?: {item: count delivered}}` (omit for full delivery). Collects the discounted price of delivered items via citizen → shelter Payments (delegated), then sends the exchange Batch (city and fund payments plus the supplier's 1-drop delivery record, signed by both) |
| POST | `/municipality/allocations` | ③ Municipality | Fund allocation. Up to 2 per evacuee (times amountScale); tops up shelters from the fund's receiving account. Memo carries the allocation ID and source donation. Runs automatically after receptions (`/shelters/:sid/receptions`) and the nightly batch (`/demo/next-day`), so normally no need to call it |
| POST | `/municipality/dispatches` | Municipality | Assigns unassigned orders to suppliers by agreement between the municipality and supplier agents, and creates deliveries (spec 11). Response includes demand, offers, each round's assignments and ACK/NACK, and `planHash` |
| GET | `/municipality/dispatches` | Municipality | Dispatch records |
| PUT | `/suppliers/:wid/offer` | Supplier | Supplier agent's offer `{stock?, maxStops?, exclude?}` (default: stock water 500, food 500, diapers 200; max stops 2) |
| POST | `/municipality/clawbacks` | Municipality | Claws back fund and city MPT left at shelters, and returns unallocated fund MPT to the issuer. Without `?force=1` it only sends after the deadline in world.json (clawback guideline). The screen sends `?force=1`. Redemption has no deadline (suppliers can redeem any time) |
| GET | `/suppliers/:wid/deliveries` | Supplier | That supplier's deliveries and redemption status |
| POST | `/suppliers/:wid/redemptions` | ⑧ Supplier | For unredeemed exchanges, checks the item list against fund usage rules and sends the redemption Batch (2 returns and 2 payments; Memo carries score, multiplier and history version), paying RLUSD at the multiplier at the time of exchange |
| POST | `/keeper/cancellations` | Keeper | Returns expired benefit escrows to the benefit pool with EscrowCancel |
| GET | `/citizens/:cid` | Citizen | Presence expiry, city MPT balance, benefit escrows, requests |
| DELETE | `/shelters/:sid/requests/:cid` | Beneficiary | Withdraws a request before the order |

Reads for the screens (`codes/frontend`). Nothing is written to the ledger.

| Method | Path | Description |
|---|---|---|
| GET | `/world` | Public config used by the screens (shelter, supplier and citizen addresses, prices, multipliers, deadlines, donations, day length, etc.) |
| GET | `/shelters/:sid/overview` | Shelter balances (fund allocation, benefit pool), evacuees (what they can request today, today's escrow), requests, orders, deliveries |
| GET | `/citizens/:cid/view` | Citizen state, what they can request today (`available`) and today's escrow |
| GET | `/municipality/overview` | Fund balances, supplier balances, benefits per shelter, citizens, multipliers, allocations, deliveries, redemptions |
| GET | `/suppliers/:wid/redemptions` | That supplier's redemptions |

### Balances come from the database journal

Balances shown on screen (city MPT, fund MPT, RLUSD) come from the `journal` table in the database, not the ledger (`src/journal.ts`). A ledger query takes about 0.5 s, which is too slow when screens poll every few seconds.

- When a transaction the API sent gets tesSUCCESS, each balance movement (account, asset, amount) is recorded as a row with the transaction hash. Recording happens in the ledger wrapper (`withJournal`: submit, batch, sendMany)
- Opening balances are built from the amounts setup sent (top-ups, own funds and donations in world.json). Rows carry the world's `createdAt`, so redoing setup does not mix with old records
- "Now" in screen reads (`/municipality/overview`, `/shelters/:sid/overview`, `/citizens/:cid/view`) uses the local clock, not ledger time
- The ledger is read only for the double-claim check before reception (Credential) and to check whether holding setup is done
- Assumes only setup and the API move ledger balances. Since this is a demo, drift from the ledger is not corrected

### Pre-registering evacuees (seed)

```sh
pnpm --filter @bck2026/api seed    # receives C02, C03, C04 at S01, C05 at S02, C06 at S03 (api/src/seed.ts)
```

Runs ID bridge verification (`verifyIdentity`) and ② reception (`receive`) against the same `DATABASE_PATH` as the API. Reception records (benefit escrows) go into the API database, so this runs here rather than in setup. Benefit escrows count from the reception time, so run it right before the demo. C04 alone is received with 15-second days, 5-second grace, × 2 days, and seed waits until those escrows expire by ledger time (about 1 minute), so the keeper's "Return expired benefits" has something to return at demo start. Finally it runs fund allocation (`autoAllocate`). With the fake ledger (`dev:mock`), it runs at startup.

### Example demo flow

```sh
curl -XPOST localhost:8787/id-bridge/verifications -H 'content-type: application/json' -d '{"ppid":"P-001","citizenId":"C01"}'
curl -XPOST localhost:8787/shelters/S01/receptions   -H 'content-type: application/json' -d '{"citizenId":"C01","days":3}'
curl -XPOST localhost:8787/municipality/allocations
curl -XPOST localhost:8787/shelters/S01/requests     -H 'content-type: application/json' -d '{"citizenId":"C01","items":{"diaper":1,"water":2}}'
curl -XPOST localhost:8787/shelters/S01/orders                 # after day 1's FinishAfter
curl localhost:8787/shelters/S01/deliveries
curl -XPOST localhost:8787/shelters/S01/deliveries/<delivery ID>/receive
curl -XPOST localhost:8787/suppliers/W01/redemptions
curl -XPOST localhost:8787/keeper/cancellations                # after the benefit for a day with no request has expired
```

### Differences from the spec and decisions

- Citizens only have reserve XRP (2 XRP), so the shelter sends 0.02 XRP before reception, and the citizen sends delegation (DelegateSet) outside the Batch (the "if it cannot be included, send it alone before ①" form in 03).
- People without ID (`FLOOD26:ID:STAFF`) and presence extension are not implemented.
- If the person at reception is not a setup citizen (C01–C06), an account is created on the spot. The key is stored in plain text in the DB `people` table (demo only) and loaded at API startup. XRP comes from the local faucet (`FAUCET_KEY_PATH`, default `.state/local-faucet.json` at the repository root).
- Reception is limited to the number of days the benefit pool can cover (fewer days if 5 is not covered, 409 if 0).
- Prices are supplier placeholders (water 0.1, food 0.2, diapers 0.4 USD × amountScale). With `--amount-scale 0.01` the fractions fall below 0.01, so run the demo at amountScale 1.
- Exchanges to redeem, evacuee counts and benefit escrow OfferSequences are read from the API database records (exchange time is the ledger close time).

## Running with a fake ledger (no Testnet, no setup)

```sh
pnpm --filter @bck2026/api dev:mock    # MOCK_LEDGER=1, in-memory DB
```

`src/mock-ledger.ts` stands in for the ledger by applying sent transactions to records of balances (MPT, RLUSD), Credentials and escrows (no signing or validation). Keys are regenerated on each start, beginning from the post-setup state (benefit pool top-ups, donations, fund receiving account). For checking the screens.

## Tests

```sh
pnpm --filter @bck2026/api test        # rules (rules.test.ts) and ②–⑧ on the fake ledger (flow.test.ts)
pnpm --filter @bck2026/api typecheck
```

Nothing is sent to Testnet. Testnet runs happen after setup.
