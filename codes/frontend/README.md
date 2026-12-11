# frontend

`design/` の画面を、API（`codes/api`）とつないで実際に動くようにしたもの。Vite のマルチページで、素の JS（フレームワークなし）。見た目はデザインの CSS をそのまま使う（`public/css/`・`public/shared/`）。

| パス | 画面 | 選び方 |
|---|---|---|
| `/` | 入口 | — |
| `/donor/` | 寄付者 | — |
| `/municipality/` | 市町村 | — |
| `/shelter/` | 避難所 | `?sid=S01`（既定 S01） |
| `/beneficiary/` | 受益者アプリ（スマホ） | `?cid=C01`（既定 C01） |
| `/supplier/` | 事業者 | `?wid=W01`（既定 W01） |

## 動かし方

```sh
cd codes
pnpm install
pnpm api:dev          # API（setup の後。Testnet を使う）http://localhost:8787
# または
pnpm api:mock         # API（偽の台帳。Testnet・setup なしで画面を確かめる）
pnpm frontend:dev     # 画面 http://localhost:5173
```

画面は `/api/...` を API に中継する（`vite.config.js`）。中継先は環境変数 `API_URL`（既定 `http://localhost:8787`）、画面のポートは `PORT`（既定 5173）。

## デザインとの違い

- デザインの上の帯の2行目（場面と日付のボタン）は作らない。時刻は本物の時刻、状態は API から読む（数秒ごとに読み直す）
- デモの「1日」は API の `DAY_SECONDS`（既定 120 秒）。「19:00 の締め切り」はその日の終わりの時刻として出す
- 名前（避難所・事業者・市民）は API が ID しか持たないので、`src/labels.js` でデザインの名前を当てる
- 言語の切り替え（日本語 / English）はデザインの仕組み（`public/shared/i18n.js`）を使い、表示中の文字を辞書で置き換える。デザインの辞書（`i18n-en.js`）にない文言は `public/shared/i18n-en-app.js` に足す。英語表示でブラウザのコンソールから `window.demoI18n.missing` を見ると、足りない文言が分かる
- 「台帳の記録を表示する」は、仮の値ではなく API が返す実際の取引のハッシュを出す
