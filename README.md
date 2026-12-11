# xrpl_bck26_hackathon

## Run (Docker)

```sh
./setup.sh             # set up the ledger on Testnet, then start the API (:8787) and frontend (:5173)
docker compose down    # stop
```

The only file you need to prepare is `.state/local-faucet.json` (not tracked in git):

```json
{ "seed": "sEdXXXXXXXXXXXXXXXXXXXXXXXXXXXX" }
```

This Testnet account must hold **140 RLUSD** (issuer `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`) before the first run. The ledger setup uses it once and writes `codes/.state/`; later runs skip completed steps and use no more RLUSD.

Right before the demo, pre-register evacuees:

```sh
docker compose run --rm api pnpm seed
```

To start over, delete `codes/.state/` and run `./setup.sh` again (another 140 RLUSD).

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
