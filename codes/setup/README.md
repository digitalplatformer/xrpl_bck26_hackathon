# setup

Creates, in one command on XRPL Testnet, the ledger state that the API (`codes/api`) steps ①–⑧ assume. The steps are 0–9 of "Initial setup" in `spec/layers/01`. Design: `spec/specs/2026-12-08-setup-design.md`.

Step 0 check balances → 1 accounts → 2 RLUSD trust lines and transfers → 3 issue city MPT and fund MPT → 4 holding authorization → 5 role credentials → 6 delegation → 7 top up benefit pools → 8 donations (Batch) → 9 write `world.json` and `keys.json`.

The item list and multiplier table live in config (`codes/packages/config/src/constants.ts`) and are only written to `world.json`, not to the ledger (no Price Oracle, etc.).

## Returning distributed RLUSD

```sh
pnpm --filter @bck2026/setup reclaim -- --dry-run   # only print the amounts that can be returned
pnpm --filter @bck2026/setup reclaim                # send all RLUSD of each account in keys.json back to the local faucet
```

`--state <dir>` changes the directory containing keys.json (default `codes/.state`; for returning funds from an earlier setup). The local faucet key is the same `FAUCET_KEY_PATH` as setup. XRP is not returned. Run this before redoing setup (deleting `codes/.state/`).

## Running

```sh
cd codes
pnpm install
pnpm --filter @bck2026/setup start -- --lead-minutes 30 --amount-scale 0.01
```

Arguments after `pnpm ... start --` are passed to setup including the leading `--`, which setup skips.

On success it prints the path of `world.json` and the Batch hash of each donation. On failure it prints the result code message and the explorer URL, and exits with code 1.

### Arguments

| Argument | Default | Meaning |
|---|---|---|
| `--reception-at <ISO 8601>` | none | Planned reception time (with time zone, e.g. `2026-12-10T15:00+09:00`). Deadlines (end of discount, redemption deadlines, etc.) count from here. Cannot be combined with `--lead-minutes` |
| `--lead-minutes <positive integer>` | 30 | Minutes from now until the planned reception time. Used when `--reception-at` is absent |
| `--amount-scale <positive number>` | 1 | Multiplier for demo amounts (own funds 100 RLUSD, 20 RLUSD per donation, etc.). Use `0.01` to save Testnet RLUSD. All scaled amounts must be expressible in units of 0.01 |

The planned reception time and scale are saved to `setup-state.json`. Once any transaction is recorded, later runs use the saved values, and if the arguments differ it prints "Using saved values (…). Delete codes/.state/ to start over". While nothing is recorded (e.g. stopped at step 0), the next run's arguments overwrite them.

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `XRPL_WSS` | `wss://s.altnet.rippletest.net:51233` | Node to connect to. If setup stops because it cannot confirm a transaction is in the ledger, rerun pointing to a node with history |
| `XRPL_MAX_FEE_XRP` | `0.01` | Max fee per transaction (XRP). Caps the fee computed by xrpl.js autofill (instead of the xrpl.js default of 2 XRP). Must be positive, or setup stops before connecting. Donation Batches normally fit within tens of drops |
| `FAUCET_KEY_PATH` | `hackathon/.state/local-faucet.json` | Key of the local faucet (the account that hands out XRP and RLUSD). JSON `{ "seed": "..." }` |

The node is checked in two stages. Before connecting, setup stops unless `XRPL_WSS` is `wss://` or a local node (`ws://localhost`, `ws://127.0.0.1`). After connecting, at the start of step 0 it checks that `server_info` `network_id` is 1 (Testnet). If it differs (e.g. Mainnet 0) or the node does not return `network_id`, it sends nothing and stops with "The node is not Testnet (network_id …, XRPL_WSS …)".

If the local faucet lacks RLUSD, step 0 prints the required amount and how to get it at https://tryrlusd.com/, then stops. If only XRP is short, it tops up from the Testnet faucet and continues.

### Running on another machine

The setup code does not depend on this machine (the node and the local faucet key can be changed with the variables above, and output goes to that machine's `codes/.state/`). However, **the local faucet and its RLUSD must be prepared per environment**. The key (`.state/local-faucet.json`) is not in git and is not shared between machines.

Before running in that environment, prepare:

1. A Testnet account to act as the local faucet, with its key saved as JSON `{ "seed": "..." }`, pointed to by `FAUCET_KEY_PATH` (no need to set it if placed at `hackathon/.state/local-faucet.json`; `.state` is not in git)
2. An RLUSD trust line (issuer `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`) on that account, funded with RLUSD from https://tryrlusd.com/. Required amount: "own funds 100 + donations 20 × 2" times `--amount-scale` (140 at scale 1, 1.4 at 0.01)
3. No XRP needed (setup tops up from the Testnet faucet if short)

Background: "Getting RLUSD" in `spec/layers/01-setup-and-packages.md`. If anything is missing, step 0 stops without sending and prints guidance.

## Output (`codes/.state/`)

`codes/.state/` is not in git (already in `.gitignore`).

| File | Mode | Contents |
|---|---|---|
| `world.json` | normal | Public values: addresses per role, RLUSD issuer and currency code, `mpt_issuance_id` and metadata of the city and fund MPTs, shelters, suppliers, items, multipliers, absolute deadline times, donation records (outer and inner Batch hashes), demo amounts and scale |
| `keys.json` | 0600 | Seed per role. Read only by the API and setup. **Do not share** |
| `setup-state.json` | 0600 | Setup log: completed steps and transaction hashes, transactions sent but not yet recorded, planned reception time and scale. **Also contains each account's seed (`wallet:<key name>`), so do not share it, like `keys.json`** |

`world.json` and `keys.json` are written to `.tmp` first and then renamed. If any file cannot be parsed as JSON, setup prints its path and "is corrupted" and stops.

## When it stops midway

Fix the cause and **rerun the same command**. Completed steps are skipped and it continues from where it stopped.

After signing a transaction and before sending it, setup records its hash and the range of ledgers it can land in to `setup-state.json`. On rerun it looks up the recorded hash and does not resend if the transaction is in the ledger. It resends only when it is certain the transaction is not there (all ledgers in the range searched without finding it, or it failed with tec etc.). If the node lacks the ledgers in the range and cannot confirm, setup stops; rerun with `XRPL_WSS` pointing to a node with history.

A `tel…` or `tef…` response at submission does not immediately mean "not included". These are provisional, and the transaction can still land later via another server. Setup keeps looking up the ledger until LastLedgerSequence passes, and treats it as "not included" only after searching the whole range. Only `tem…` (malformed transaction) is final immediately.

Donation Batches are handled the same way. If the outer transaction does not land with tesSUCCESS, setup stops; on rerun it looks up the ledger and resends the Batch only once it is certain it is not there. There is no fallback to sending two separate transactions if the Batch fails. If the outer landed but the inner transactions are not all tesSUCCESS, it becomes one of the "needs manual fix" cases below.

### Starting over

Delete `codes/.state/` and rerun. New accounts are created, and the planned reception time and scale come from the new arguments. Accounts created on Testnet last time, and the XRP and RLUSD given to them, remain on Testnet (setup does not delete them).

### Stops that need a manual fix

These stops repeat at the same place on rerun (to avoid double sending). When editing `setup-state.json`, stop setup first and keep mode 0600.

| Stop (message) | Cause | Fix |
|---|---|---|
| `The outer donation Batch landed, but the inner transactions are not in the ledger` | The outer donation Batch landed with tesSUCCESS, but the inner ones are unapplied, or only one landed. If the message says "recomputed from the ledger", this is a rerun after stopping while awaiting validation, and the inner hashes were recomputed from the ledger JSON (they may differ from the hashes at submission) | Check the inner transactions of the outer hash in an explorer. If neither landed (the fund's receiving account got neither RLUSD nor fund MPT), remove `donation-batch:<donation ID>` from `done` and rerun (resends the Batch). If both landed, add `donation:<donation ID>` to `done` as `{ "value": { "id", "rlusd", "fundMpt", "hash": outer hash, "innerHashes": { "rlusd", "fundMpt" } } }` and rerun. If only one landed (should not happen with ALLORNOTHING), send the missing one manually with the donation Memo (`donation_id`, `purpose`, `discount_rate`), then add `donation:<donation ID>` in the same form |
| `Could not confirm the result of the donation Batch` | Could not confirm whether the outer or inner donation transactions are in the ledger | Rerunning looks up the ledger again. If it persists, rerun with `XRPL_WSS` pointing to a node with history. If the ledger shows the inner ones did not land, fix as in the row above |

The messages above are translations; setup prints them in Japanese.
