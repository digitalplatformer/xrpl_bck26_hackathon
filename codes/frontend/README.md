# frontend

The screens from `design/`, wired to the API (`codes/api`) so they actually work. Vite multi-page app in plain JS (no framework). Styling reuses the design CSS as is (`public/css/`, `public/shared/`).

| Path | Screen | Selector |
|---|---|---|
| `/` | Entry | — |
| `/donor/` | Donor | — |
| `/municipality/` | Municipality | — |
| `/shelter/` | Shelter | `?sid=S01` (default S01) |
| `/beneficiary/` | Beneficiary app (phone) | `?cid=C01` (default C01) |
| `/supplier/` | Supplier | `?wid=W01` (default W01) |

## Running

```sh
cd codes
pnpm install
pnpm api:dev          # API (after setup; uses Testnet) http://localhost:8787
# or
pnpm api:mock         # API with a fake ledger (check the screens without Testnet or setup)
pnpm frontend:dev     # screens http://localhost:5173
```

The screens proxy `/api/...` to the API (`vite.config.js`). The target is `API_URL` (default `http://localhost:8787`) and the port is `PORT` (default 5173).

## Differences from the design

- The second row of the top bar (scene and date buttons) is not built. Time is real time, and state is read from the API (polled every few seconds).
- A demo "day" is the API's `DAY_SECONDS` (default 120 s). The "19:00 deadline" is shown as the end of that day.
- The API only has IDs for shelters, suppliers and citizens, so `src/labels.js` maps them to the design's names.
- The language switch (Japanese / English) uses the design's mechanism (`public/shared/i18n.js`), replacing displayed text through a dictionary. Strings missing from the design dictionary (`i18n-en.js`) go in `public/shared/i18n-en-app.js`. In English mode, `window.demoI18n.missing` in the browser console lists missing strings.
- "Show ledger records" displays real transaction hashes returned by the API, not placeholder values.
