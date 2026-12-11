# xrpl_bck26_hackathon

## 起動（Docker）

```sh
./setup.sh             # API（:8787）と画面（:5173）をビルドして起動
docker compose down    # 止める
```

前提として次のファイルが要る（git には入っていない）。

- `.state/local-faucet.json`：ローカルフォーセットの鍵（`{ "seed": "..." }`）
- `codes/.state/world.json`・`keys.json`：台帳の準備（下の setup）で作られる

## 台帳の準備（初回だけ）

Node.js 24 以上と pnpm が要る。

```sh
cd codes
pnpm install
pnpm --filter @bck2026/setup start -- --amount-scale 1   # RLUSD を 140 使う
pnpm api:seed                                            # デモの直前に。在所者を先に受け付ける（API の起動中に）
```

やり直すときは `pnpm --filter @bck2026/setup reclaim` で RLUSD を戻してから `codes/.state/` を消す。

## 画面

| URL | 画面 |
|---|---|
| `/shelter/?sid=S01` | 避難所（受付・発注・受け取り） |
| `/beneficiary/?cid=C01` | 受益者アプリ（希望用品を伝える） |
| `/municipality/` | 市町村（配分・換金・回収） |
| `/supplier/?wid=W01` | 事業者（換金） |
| `/donor/` | 寄付者 |

デモの流れ（1日 = 2分）：受付 → 希望用品を伝える → 購入 → 受け取り → 換金。

詳しくは `DEMO.md`、`codes/api/README.md`、`codes/frontend/README.md`、`codes/setup/README.md` を見る。
