# api

XRPL を扱う API。画面（`codes/ui`）より先に作る。

- Node.js 24 以上（組み込みの `node:sqlite` を使う）、TypeScript、[Hono](https://hono.dev/)
- データベースは今は SQLite。後で PostgreSQL に移すので、SQL は方言のない一般的なものだけを書き、`src/db.ts` の `Database` インターフェースを通して使う
- SQLite のデータ（`data/`）は git に入れない

## 動かし方

```sh
cd codes
pnpm install
pnpm --filter @bck2026/api dev    # http://localhost:8787
curl localhost:8787/health        # {"status":"ok","database":"ok"}
```

| 環境変数 | 既定値 | 意味 |
|---|---|---|
| `PORT` | `8787` | 待ち受けるポート |
| `DATABASE_PATH` | `data/api.sqlite3` | SQLite のファイル（`codes/api` からの相対パス） |

## 台帳の設定（world.json）

起動時に `@bck2026/config` の `readWorld()` で `codes/.state/world.json` を読む。このファイルは setup（`pnpm --filter @bck2026/setup start`）が書き出すので、setup の後でないとない。

- 読めたとき：`台帳の設定を読みました（発行用 <発行用のアドレス>）` を出す
- ないとき：`world.json がありません（setup の前は台帳を使う API は動きません）` を出す
- 壊れているなど、ほかの理由で読めないとき：`world.json を読めませんでした（<理由>）` を出す

どの場合も起動は続ける。`/health` は world.json がなくても使える。world.json がないときは、台帳を使うエンドポイントは 503 を返す。world.json があるときは keys.json（setup が書く鍵）も読む。

| 環境変数 | 既定値 | 意味 |
|---|---|---|
| `DAY_SECONDS` | `120` | デモの「1日」の長さ（秒）。給付エスクローの日ごとの区切り |
| `GRACE_SECONDS` | `30` | 給付エスクローの猶予（その日の終わりから失効までの秒） |
| `DISPATCH_AUTO` | `1` | `0` なら発注で配達を作らず、`POST /municipality/dispatches` でまとめて割り振る（spec 11） |
| `XRPL_WSS` | Testnet | 接続先（`@bck2026/xrpl-kit`） |

## エンドポイント

番号は `spec/overview-flow.html` の①〜⑧。①寄付は setup が行う。応答の `transactions`・`transaction` には取引のハッシュとエクスプローラーの URL が入る。

| メソッド | パス | 主体 | 中身 |
|---|---|---|---|
| GET | `/health` | — | データベースに `SELECT 1` を送り、成功なら 200 `{"status":"ok","database":"ok"}`、失敗なら 503 |
| GET | `/scores` | 市町村 | 被害スコアの履歴と `version`（履歴全体の sha256）。台帳には書かない（07）。初回は避難所の地区を被害区分に合う値（小 22・中 47・大 86）で始める。その後は夜のバッチ（`POST /demo/next-day`）で1日ずつ足す |
| GET | `/demo/day` | 市町村 | デモの「いま何日目か」（`{ day, maxDays }`）。台帳の時刻とは別に持つ |
| POST | `/demo/next-day` | 市町村 | デモ用の夜のバッチ。その日の被害スコアを事前データ（`SETTINGS.scoreByDay`）から公開して、次の日にする。市町村の画面の「次の日へ」 |
| POST | `/scores` | 市町村 | `{district, score, from?}` を履歴に足す（過去の行は変えない） |
| GET | `/rates` | 市町村 | 避難所ごとのいまのスコア・区分・倍率 |
| POST | `/id-bridge/verifications` | IDブリッジ | `{ppid, citizenId}`。PPID ごとに1つのアドレスにだけ `FLOOD26:ID:VERIFIED` を出す。別の組み合わせは 409 |
| POST | `/id-bridge/people` | IDブリッジ | `{name, birth}`（birth は8桁）。名前と生年月日の人を探し、いなければその場でアカウントを作る（鍵を作り、ローカルフォーセットから 2 XRP を送る。ID は C07 から）。続けて本人確認の Credential を出す。setup の市民（C01〜C06）は日本語・英語どちらの名前でも見つかる（`src/people.ts`） |
| GET | `/people` | — | 受付できる人の一覧（名前・生年月日・受け取り方。鍵は返さない）。画面の名前の表に足す |
| POST | `/shelters/:sid/receptions` | ② 避難所 | `{citizenId, days?}`（days は1〜5、既定5）。本人確認があり有効な所在がないことを台帳で確かめ（なければ 400・409）、委任と受付①（保有の準備）、受付②（所在 Credential と給付エスクロー）を受付端末が送る。`elapsedMs` は受付にかかった時間 |
| POST | `/shelters/:sid/requests` | ④ 受益者・代表者 | `{citizenId, items: {water, food, diaper}, staffId?}`。今日伝えられる量（手元の市分＋今日の給付、おむつは割引込み）を超えると 400。台帳には書かない |
| GET | `/shelters/:sid/requests` | 避難所 | 申告の一覧 |
| POST | `/shelters/:sid/orders` | ⑥ 避難所 | 19:00 の発注。割引（おむつの50％、枠の分まで）を当て、払える人だけを含め、その人の今日の給付エスクローを EscrowFinish で完了させる。事業者への割り振り（11）まで進める（`DISPATCH_AUTO=0` なら配達は作らない） |
| GET | `/shelters/:sid/deliveries` | 避難所 | 配達の一覧 |
| POST | `/shelters/:sid/deliveries/:did/receive` | ⑤⑦ 避難所 | `{received?: {品目: 届いた数}}`（省くと全部届いた）。届いた分の割引後の額を市民→避難所の Payment（委任）で集め、交換の Batch（市分・基金分の支払いと、事業者の 1 drop の納品の記録。両者が署名）を送る |
| POST | `/municipality/allocations` | ③ 市町村 | 基金分の配分。在所者1人あたり 2（amountScale を掛ける）まで、減った分を基金の受け取り用から避難所へ。Memo に配分の ID と元の寄付。受付（`/shelters/:sid/receptions`）のあとと夜のバッチ（`/demo/next-day`）のあとに自動で流れるので、ふだんは呼ばなくてよい |
| POST | `/municipality/dispatches` | 市町村 | まだ割り振っていない発注を、市町村と事業者のエージェントの合意で事業者に割り振り、配達を作る（spec 11）。応答は需要・条件・各回の割り当てと ACK/NACK・`planHash` |
| GET | `/municipality/dispatches` | 市町村 | 割り振りの記録 |
| PUT | `/suppliers/:wid/offer` | 事業者 | 事業者のエージェントの条件 `{stock?, maxStops?, exclude?}`（既定：在庫 水500・食料500・おむつ200、回れる数2） |
| POST | `/municipality/clawbacks` | 市町村 | 避難所に残った基金分・市分を Clawback し、未配分の基金分を発行用に返す。`?force=1` なしでは world.json の締め切り（回収の目安）の後だけ送る。画面は `?force=1` で送る。換金には締め切りを設けない（事業者はいつでも換金できる） |
| GET | `/suppliers/:wid/deliveries` | 事業者 | その事業者の配達と換金の状態 |
| POST | `/suppliers/:wid/redemptions` | ⑧ 事業者 | まだ換金していない交換について、品目の一覧と基金分の使途を照合し、交換の時点の倍率で RLUSD を払う換金の Batch（返却2件と支払い2件。Memo にスコア・倍率・履歴の version）を送る |
| POST | `/keeper/cancellations` | キーパー | 期限を過ぎた給付エスクローを EscrowCancel で給付用に戻す |
| GET | `/citizens/:cid` | 市民 | 所在の期限、市分の残高、給付エスクロー、申告 |
| DELETE | `/shelters/:sid/requests/:cid` | 受益者 | 発注の前に、伝えた申告を取り消す |

画面（`codes/frontend`）用の読み取り。台帳には書かない。

| メソッド | パス | 中身 |
|---|---|---|
| GET | `/world` | 画面が使う公開の設定（避難所・事業者・市民のアドレス、値段、倍率、期限、寄付、1日の長さなど） |
| GET | `/shelters/:sid/overview` | 避難所の残高（基金分の枠・給付用）、在所者（今日伝えられる量・今日の給付エスクロー）、申告、発注、配達 |
| GET | `/citizens/:cid/view` | 市民の状態と、今日伝えられる量（`available`）・今日の給付エスクロー |
| GET | `/municipality/overview` | 財源の残高、事業者の残高、避難所ごとの給付、市民、倍率、配分、配達、換金 |
| GET | `/suppliers/:wid/redemptions` | その事業者の換金 |

### 残高はデータベースの仕訳から出す（journal）

画面に出す残高（市分MPT・基金分MPT・RLUSD）は、台帳に聞かずにデータベースの `journal` の表から出す（`src/journal.ts`）。台帳への問い合わせは1回 0.5秒ほどかかり、画面が数秒ごとに読み直すと遅いため。

- API が台帳に送った取引が tesSUCCESS になったら、残高の動き（アカウント・資産・額）を、取引のハッシュつきで1行ずつ記録する。記録は台帳の包み（`withJournal`。submit・batch・sendMany）で行う
- 最初の残高は、setup が送った額（world.json の補充・自主財源・寄付）から作る。行には world の `createdAt` を付けるので、setup をやり直しても前の記録とは混ざらない
- 画面用の読み取り（`/municipality/overview`・`/shelters/:sid/overview`・`/citizens/:cid/view`）の「いま」も、台帳の時刻ではなく手元の時計で出す
- 台帳を読むのは、受付の前の二重受給の確認（Credential）と、保有の準備が済んでいるかの確認だけ
- 台帳の残高を動かすのは setup と API だけの前提。デモなので、台帳とずれても直さない

### 在所者を先に受け付ける（seed）

```sh
pnpm --filter @bck2026/api seed    # S01 に C02・C03・C04、S02 に C05、S03 に C06 を受け付ける（api/src/seed.ts）
```

IDブリッジの本人確認（`verifyIdentity`）と②受付（`receive`）を、API と同じ `DATABASE_PATH` に向けて流す。受付の記録（給付エスクロー）は API のデータベースに入るので、setup ではなくここで流す。給付エスクローは受付の時刻から数えるので、デモの直前に流す。C04 だけは 1日 15秒・猶予 5秒 × 2日で受け付け、給付エスクローが台帳の時刻で期限を過ぎるまで待ってから終わる（1分ほど）。デモの開始時に、キーパーの「期限切れの給付を戻す」で戻せるものを用意しておくため。最後に基金分の配分（`autoAllocate`）を流す。偽の台帳（`dev:mock`）では起動時に流す。

### デモの流れの例

```sh
curl -XPOST localhost:8787/id-bridge/verifications -H 'content-type: application/json' -d '{"ppid":"P-001","citizenId":"C01"}'
curl -XPOST localhost:8787/shelters/S01/receptions   -H 'content-type: application/json' -d '{"citizenId":"C01","days":3}'
curl -XPOST localhost:8787/municipality/allocations
curl -XPOST localhost:8787/shelters/S01/requests     -H 'content-type: application/json' -d '{"citizenId":"C01","items":{"diaper":1,"water":2}}'
curl -XPOST localhost:8787/shelters/S01/orders                 # 1日目の FinishAfter の後に
curl localhost:8787/shelters/S01/deliveries
curl -XPOST localhost:8787/shelters/S01/deliveries/<配達ID>/receive
curl -XPOST localhost:8787/suppliers/W01/redemptions
curl -XPOST localhost:8787/keeper/cancellations                # 申告しなかった日の給付が期限を過ぎた後に
```

### 仕様との違い・決めたこと

- 市民の XRP はリザーブの分（2 XRP）しかないので、受付の前に避難所が 0.02 XRP を送り、委任（DelegateSet）は Batch の外で市民が送る（03 の「入れられなければ①の前に単独で送る」の形）。
- 身分証のない人（`FLOOD26:ID:STAFF`）と在所の延長は作っていない。
- 受付に来た人が setup の市民（C01〜C06）でなければ、その場でアカウントを作る。鍵は DB の `people` の表に平文で残し（デモなので）、API の起動時に読み込む。XRP はローカルフォーセット（`FAUCET_KEY_PATH`、既定はリポジトリ直下の `.state/local-faucet.json`）から送る。
- 受付は、給付用の残高で出せる日数までにする（5日分に足りなければ足りる日数、0日分なら 409）。
- 値段は事業者の仮の値（水 0.1・食料 0.2・おむつ 0.4 USD × amountScale）。`--amount-scale 0.01` では端数が 0.01 未満になるので、デモは amountScale 1 で流す。
- 換金の対象の交換、在所者数、給付エスクローの OfferSequence は API のデータベースの記録から読む（交換の時刻は台帳の閉じた時刻）。

## 偽の台帳で動かす（Testnet・setup なし）

```sh
pnpm --filter @bck2026/api dev:mock    # MOCK_LEDGER=1、DB はメモリ
```

`src/mock-ledger.ts` が、送った取引を残高（MPT・RLUSD）・Credential・エスクローの記録に当てるだけの台帳の代わりになる（署名も検証もしない）。起動ごとに鍵を作り直し、setup の後の状態（給付用への補充・寄付・基金の受け取り用）から始める。画面の確認用。

## テスト

```sh
pnpm --filter @bck2026/api test        # 規則（rules.test.ts）と、偽の台帳で②〜⑧を通す（flow.test.ts）
pnpm --filter @bck2026/api typecheck
```

Testnet には送らない。Testnet で通すのは setup の後。
