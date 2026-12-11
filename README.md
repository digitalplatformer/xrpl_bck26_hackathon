# xrpl_bck26_hackathon

## Run (Docker)

```sh
./setup.sh             # build and start the API (:8787) and frontend (:5173)
docker compose down    # stop
```

The following files are required (not tracked in git):

- `.state/local-faucet.json`: local faucet key (`{ "seed": "..." }`, see below)
- `codes/.state/world.json` and `keys.json`: created by the ledger setup below

## Local faucet

The local faucet is a Testnet account that hands out XRP and RLUSD. The ledger setup sends RLUSD from it, and the API uses it to fund accounts created at reception.

1. Create a Testnet account and save its seed to `.state/local-faucet.json` as `{ "seed": "..." }` (or point `FAUCET_KEY_PATH` to it).
2. Set a trust line to RLUSD (issuer `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`) and get Testnet RLUSD at https://tryrlusd.com/. You need **140 RLUSD** with `--amount-scale 1` (1.4 with `0.01`).
3. XRP is not required up front; setup tops it up from the Testnet faucet when needed.

The key is per environment and must not be shared or committed.

## Ledger setup (first time only)

Requires Node.js 24+ and pnpm.

```sh
cd codes
pnpm install
pnpm --filter @bck2026/setup start -- --amount-scale 1   # uses 140 RLUSD
pnpm api:seed                                            # right before the demo, while the API is running: pre-registers evacuees
```

To start over, return the RLUSD with `pnpm --filter @bck2026/setup reclaim`, then delete `codes/.state/`.

## Screens

| URL | Screen |
|---|---|
| `/shelter/?sid=S01` | Shelter (reception, orders, receiving) |
| `/beneficiary/?cid=C01` | Beneficiary app (request supplies) |
| `/municipality/` | Municipality (allocation, redemption, clawback) |
| `/supplier/?wid=W01` | Supplier (redemption) |
| `/donor/` | Donor |

Demo flow (1 day = 2 minutes): reception → request supplies → purchase → receive → redeem.

See `DEMO.md`, `codes/api/README.md`, `codes/frontend/README.md`, and `codes/setup/README.md` for details.
