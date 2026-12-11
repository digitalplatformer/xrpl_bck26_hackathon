# check_xrpl

Scripts that check whether the XRPL features the design relies on behave as expected on Testnet. Items map to `spec/layers/10-xrpl-features.md` (per-feature assumptions) and `spec/layers/09-testnet-checks.md` (per-transaction expectations).

| Script | Feature | Items in 09 | RLUSD | Time |
|---|---|---|---|---|
| `01-mpt.ts` | MPT | M-1–M-11 | none | ~1 min |
| `02-mpt-escrow.ts` | MPT escrow | E-1–E-11 | none | ~3 min |
| `03-check.ts` | Check (RLUSD) | R-1–R-7 | uses 1, returns it | ~2 min |
| `04-credential.ts` | Credential | C-1–C-6 | none | ~2 min |
| `05-delegation.ts` | Delegation | D-1–D-7 | none | ~1 min |
| `06-batch.ts` | Batch | B-1–B-9 | uses 0.6, returns it (`NO_RLUSD=1` skips B-8) | ~2 min |
| `07-oracle.ts` | Price Oracle | O-1–O-4 | none | ~1 min |
| `08-read.ts` | Reads | V-1–V-3 | none | ~3 min |
| `09-permissioned-domain.ts` | Permissioned Domains (optional) | PD-1–PD-3 | none | ~2 min |

The comment at the top of each script says what it checks. Amendments (T0-1) and reserves (T0-2) are recorded at the start of each script.

## Running

```sh
cd hackathon/codes/check-xrpl
pnpm exec tsx 01-mpt.ts
NO_RLUSD=1 pnpm exec tsx 06-batch.ts
```

This is a package in the `hackathon/codes` pnpm workspace (`@bck2026/check-xrpl`). Run `pnpm install` in `hackathon/codes` first.

- Requires the local faucet (`hackathon/.state/local-faucet.json`). Accounts are created fresh each run and funded with XRP from the local faucet (topped up from the XRP faucet if short).
- All scripts send from the same local faucet, so run them one at a time (in parallel, sequence numbers collide).
- Results are printed and also written to `results/<script name>.json` (with hashes and explorer URLs).

## Verdicts

| Mark | Meaning |
|---|---|
| ✅ | As expected. For items expected to be rejected, ✅ means the ledger rejected it |
| ⚠️ | Rejected, but with a different result code than expected |
| ❌ | Not as expected (rejected when it should pass, or passed when it should be rejected) |
| ℹ️ | Value recorded without a verdict (fees, durations, etc.) |

## How it works (lib.ts)

xrpl.js `Wallet.sign` validates transactions locally before sending, so transactions the ledger is supposed to reject (a Batch of 9, 1025-byte metadata, etc.) never reach it. `lib.ts` signs and submits directly without that validation, and records the result code the ledger returns as is. It also adds Batch co-signatures (BatchSigners).
