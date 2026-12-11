# xrpl_bck26_hackathon

## 使い方

Node.js 24 以上と pnpm が要る。

```sh
cd codes
pnpm install
```

### Testnet なしで画面を見る

```sh
pnpm api:mock        # 偽の台帳で API を起動（http://localhost:8787）
pnpm frontend:dev    # 画面（http://localhost:5173）
```

偽の台帳は、起動するたびに空の状態から始まる。

### Testnet で動かす

```sh
pnpm --filter @bck2026/setup start -- --amount-scale 1   # 台帳の準備（初回だけ）
pnpm api:dev                                             # API
pnpm frontend:dev                                        # 画面
```

setup が `codes/.state/` に `world.json` と鍵を書き出す。setup 1回で RLUSD を 100 使う。やり直すときは、`pnpm --filter @bck2026/setup reclaim` で配った RLUSD をローカルフォーセットに戻してから `codes/.state/` を消す。

### 画面

| URL | 画面 |
|---|---|
| `/shelter/?sid=S01` | 避難所（受付・発注・受け取り） |
| `/beneficiary/?cid=C01` | 受益者アプリ（希望用品を伝える） |
| `/municipality/` | 市町村（配分・換金・回収） |
| `/supplier/?wid=W01` | 事業者（換金） |
| `/donor/` | 寄付者 |

デモの流れは次のとおり。デモの1日は2分。

1. 避難所で受付する
2. 受益者アプリで希望用品を伝える
3. 避難所で購入する
4. 避難所で受け取る
5. 事業者で換金する

詳しくは `codes/api/README.md`・`codes/frontend/README.md`・`codes/setup/README.md` を見る。
