# memos

Design documents. Each file has a different role; only `layers/` is treated as the spec.

| File | Role | Update when |
|---|---|---|
| `status.md` | Assumptions verified on Testnet, implementation status, remaining work, open questions | A spec decision is made or work progresses |
| `overview-flow.html` | Illustrated overall flow: money and goods between donor, municipality, evacuees, shelters and suppliers, with each step explained. See `layers/` for details | The overall flow changes |
| `layers/` | Current spec. 00 is the overall map and decisions, 01–08 are per-actor specs, 09–10 are Testnet check items, 11 is the dispatch agent | An open question is settled |
| `hackathon.md` | Hackathon requirements and the organizers' answers. The yardstick for spec decisions | The organizers send a new answer |

Testnet check results and the resulting next actions are in `../codes/check-xrpl/NEXT_ACTIONS.md`.

## Reading order

1. `overview-flow.html`: illustrated overall flow
2. `status.md`: what remains
3. `layers/00-overview.md`: overall map and list of decisions
4. The memo for the actor you are working on (`layers/01`–`08`)
