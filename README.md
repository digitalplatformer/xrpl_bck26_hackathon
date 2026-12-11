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

偽の台帳は、起動するたびに空の状態から始まる。起動時に、在所者（S01 の C02・C03・C04、S02 の C05、S03 の C06）を先に受け付けておく。

### Testnet で動かす

```sh
pnpm --filter @bck2026/setup start -- --amount-scale 1   # 台帳の準備（初回だけ）
pnpm api:dev                                             # API
pnpm api:seed                                            # 在所者を先に受け付け、期限切れの給付を作る（デモの直前に。API と別のターミナルで）
pnpm frontend:dev                                        # 画面
```

`api:seed` は、S01 に C02・C03、S02 に C05、S03 に C06 を受け付けておく（IDブリッジの本人確認と②受付。`api/src/seed.ts`）。C04 は給付を 1日 15秒 × 2日で受け付け、期限が過ぎるまで待つ（1分ほど）。デモでは市町村の「期限切れの給付を戻す」が最初から押せる。デモでは C01 を画面から受け付ける。給付エスクローは受付の時刻から数え、5日分（`DAY_SECONDS` 120 なら10分）で切れるので、デモの直前に流す。流し直すと、所在が有効な人は飛ばす。

setup が `codes/.state/` に `world.json` と鍵を書き出す。setup 1回で RLUSD を 140 使う（自主財源 100・寄付 40）。やり直すときは、`pnpm --filter @bck2026/setup reclaim` で配った RLUSD をローカルフォーセットに戻してから `codes/.state/` を消す。

### Docker でまとめて起動する

API と画面を Docker で立ち上げる（Node.js と pnpm は要らない）。`codes/.state/world.json`・`keys.json`（setup が書く）と `.state/local-faucet.json` が先に要る。

```sh
./setup.sh             # ビルドして API（:8787）と画面（:5173）を起動
docker compose down    # 止める
```

`codes/.state`・`.state`・`codes/api/data`（SQLite）はホストと共有するので、ローカルで動かすときと同じ状態を使う。接続先などは `XRPL_WSS`・`DAY_SECONDS` を環境変数で渡せる。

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

デモの画面ごとの操作と時間の決まりは `DEMO.md`。詳しくは `codes/api/README.md`・`codes/frontend/README.md`・`codes/setup/README.md` を見る。
