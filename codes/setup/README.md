# setup

API（`codes/api`）の①〜⑧が前提にする台帳の状態を、XRPL Testnet 上に1コマンドで作る。手順は `spec/layers/01`「初期設定（setup）」の0〜9。設計は `spec/specs/2026-12-08-setup-design.md`。

手順0 残高の確認 → 1 アカウント → 2 RLUSD のトラストラインと送金 → 3 市分MPT・基金分MPTの発行 → 4 保有の許可 → 5 役割の証明 → 6 委任 → 7 給付用への補充 → 8 寄付（Batch） → 9 `world.json`・`keys.json` の書き出し。

品目の一覧と倍率の表は config（`codes/packages/config/src/constants.ts`）に持ち、`world.json` に書くだけで、台帳（Price Oracle など）には置かない。

## 配った RLUSD を戻す

```sh
pnpm --filter @bck2026/setup reclaim -- --dry-run   # 戻せる額を出すだけ
pnpm --filter @bck2026/setup reclaim                # keys.json の各アカウントの RLUSD を全額ローカルフォーセットに送る
```

`--state <dir>` で keys.json のあるディレクトリを変えられる（既定は `codes/.state`。前の setup の記録を戻すとき用）。ローカルフォーセットの鍵は setup と同じ `FAUCET_KEY_PATH`。XRP は戻さない。setup をやり直す（`codes/.state/` を消す）前に流す。

## 動かし方

```sh
cd codes
pnpm install
pnpm --filter @bck2026/setup start -- --lead-minutes 30 --amount-scale 0.01
```

`pnpm ... start --` の後ろの引数は、先頭の `--` ごと setup に渡る。setup は先頭の `--` を読み飛ばす。

終わると `world.json` のパスと、寄付ごとの Batch のハッシュを出す。失敗したときは結果コードの文言とエクスプローラーの URL を出し、終了コード 1 で止まる。

### 引数

| 引数 | 既定値 | 意味 |
|---|---|---|
| `--reception-at <ISO 8601>` | なし | 受付の予定時刻（タイムゾーンつき。例 `2026-12-10T15:00+09:00`）。期限（割引の終わり、換金の締め切りなど）はここから数える。`--lead-minutes` とは同時に使えない |
| `--lead-minutes <正の整数>` | 30 | 今から受付の予定時刻までの分数。`--reception-at` がないときに使う |
| `--amount-scale <正の数>` | 1 | デモの額（自主財源 100 RLUSD、寄付1件 20 RLUSD など）に掛ける倍率。Testnet の RLUSD を節約するときは `0.01`。掛けた結果はすべて 0.01 単位で表せなければならない |

受付の予定時刻と倍率は `setup-state.json` に保存する。取引の記録が1件でもあれば、2回目以降は保存した値を使い、引数が違えば「保存した値（…）を使います。やり直すには codes/.state/ を消してください」と出す。記録が1件もないうち（手順0で止まったときなど）は、次に流したときの引数で上書きする。

### 環境変数

| 環境変数 | 既定値 | 意味 |
|---|---|---|
| `XRPL_WSS` | `wss://s.altnet.rippletest.net:51233` | 接続先。取引が台帳にあるか確かめられずに止まったときは、履歴を持つノードを指定して流し直す |
| `XRPL_MAX_FEE_XRP` | `0.01` | 1件の取引に払う手数料の上限（XRP）。xrpl.js の autofill が求めた手数料をこの値で頭打ちにする（xrpl.js の既定 2 XRP は使わない）。正の数でなければ接続の前に止まる。寄付の Batch でも、ふつうは数十 drops で収まる |
| `FAUCET_KEY_PATH` | `hackathon/.state/local-faucet.json` | ローカルフォーセット（XRP と RLUSD を配るアカウント）の鍵。`{ "seed": "..." }` の JSON |

接続先は2段で確かめる。接続の前に、`XRPL_WSS` が `wss://`、または手元のノード（`ws://localhost`・`ws://127.0.0.1`）でなければ止まる。接続した後、手順0の最初で `server_info` の `network_id` が 1（Testnet）であることを確かめ、違う（Mainnet の 0 など）か `network_id` を返さないノードなら、何も送らずに「接続先が Testnet ではありません（network_id …、XRPL_WSS …）」で止まる。

ローカルフォーセットの RLUSD が足りなければ、手順0が必要な額と https://tryrlusd.com/ で受け取る手順を出して止まる。XRP だけが足りなければ、Testnet のフォーセットで補って進む。

### 別のマシンで流すとき

setup のコードは、このマシンに依存しない（接続先とローカルフォーセットの鍵は上の環境変数で変えられ、出力はそのマシンの `codes/.state/` に書く）。ただし **ローカルフォーセットとその RLUSD は、流す環境ごとに用意し直す**。鍵（`.state/local-faucet.json`）は git に入っておらず、マシンの間で共有しない。

その環境で、流す前に次を用意する。

1. ローカルフォーセットにする Testnet のアカウントと、その鍵を `{ "seed": "..." }` の JSON で置き、`FAUCET_KEY_PATH` でそのパスを指す（`hackathon/.state/local-faucet.json` に置けば指定は要らない。`.state` は git に入らない）
2. そのアカウントに RLUSD（発行体 `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`）のトラストラインを張り、https://tryrlusd.com/ で RLUSD を入れる。必要な額は「自主財源 100 ＋ 寄付 20 × 2」に `--amount-scale` を掛けたもの（倍率 1 なら 140、0.01 なら 1.4）
3. XRP は用意しなくてよい（足りなければ setup が Testnet のフォーセットで補う）

用意の背景は `spec/layers/01-setup-and-packages.md` の「RLUSDの入手」。用意が足りなければ、手順0が何も送らずに止まって案内を出す。

## 出力（`codes/.state/`）

`codes/.state/` は git に入れない（`.gitignore` 済み）。

| ファイル | 権限 | 中身 |
|---|---|---|
| `world.json` | 通常 | 公開してよい値。役割ごとのアドレス、RLUSD の発行体と通貨コード、市分・基金分MPTの `mpt_issuance_id` とメタデータ、避難所・事業者・品目・倍率、期限の絶対時刻、寄付の記録（Batch の外側と内側のハッシュ）、デモの額と倍率 |
| `keys.json` | 0600 | 役割ごとの seed。API と setup だけが読む。**共有しない** |
| `setup-state.json` | 0600 | setup の記録。済んだ手順と取引のハッシュ、送ったが結果を記録していない取引、受付の予定時刻と倍率。**各アカウントの seed も入る（`wallet:<鍵の名前>`）ので、`keys.json` と同じく共有しない** |

`world.json` と `keys.json` は `.tmp` に書いてから置き換える。JSON として読めないファイルがあれば、そのパスと「壊れています」を出して止まる。

## 途中で止まったとき

原因を直してから、**同じコマンドを流し直す**。済んだ手順は飛ばし、続きから進む。

setup は取引を署名した後、送る前にハッシュと、取引が入りうる台帳の範囲を `setup-state.json` に記録する。流し直したときは、記録したハッシュで台帳を引き、入っていれば送り直さない。入っていないと確定したとき（範囲の台帳をすべて探して見つからない、tec などで失敗した）だけ送り直す。ノードが範囲の台帳を持っておらず確かめられなければ止まるので、`XRPL_WSS` に履歴を持つノードを指定して流し直す。

送ったときのサーバーの返事が `tel…`・`tef…` でも、すぐには「入らなかった」と決めない。これらは暫定の結果で、取引は後から別のサーバーで台帳に入りうる。LastLedgerSequence を過ぎるまで台帳を引き、範囲をすべて探して見つからないと確かめてから「入っていない」とする。すぐに確定するのは `tem…`（取引の形の誤り）だけ。

寄付の Batch も、ほかの取引と同じ扱いにする。外側が tesSUCCESS で台帳に入らなければ止まり、流し直すと台帳を引いて、入っていないと確定してから Batch を送り直す。Batch が通らないときに2つの取引に分けて送る切り替えはしない。外側が入ったのに内側がすべて tesSUCCESS でなければ、下の「手で直す必要がある止まり方」になる。

### 最初からやり直す

`codes/.state/` を消して流し直す。新しいアカウントを作り直し、受付の予定時刻と倍率も今回の引数になる。前回 Testnet に作ったアカウントと、そこに配った XRP・RLUSD は Testnet 上に残る（setup は消さない）。

### 手で直す必要がある止まり方

次の止まり方は、流し直しても同じところで止まる（二重に送らないため）。`setup-state.json` を直すときは、setup を止めた状態で編集し、権限 0600 を保つ。

| 止まり方（出る文言） | 原因 | 直し方 |
|---|---|---|
| `寄付のBatchの外側は台帳に入りましたが、内側が台帳に入っていません` | 寄付の Batch の外側は tesSUCCESS で台帳に入ったが、内側が未適用か、片方だけ入った。メッセージに「台帳から求め直したもの」とあれば、検証待ちで止まった後の流し直しで、内側のハッシュを台帳の JSON から求め直している（送ったときのハッシュと違う可能性がある） | エクスプローラーで外側のハッシュの内側を確かめる。両方とも入っていなければ（基金の受け取り用に RLUSD も基金分MPTも入っていない）、`done` から `donation-batch:<寄付 ID>` を消して流し直す（Batch を送り直す）。両方入っていれば、`done` に `donation:<寄付 ID>` を `{ "value": { "id", "rlusd", "fundMpt", "hash": 外側のハッシュ, "innerHashes": { "rlusd", "fundMpt" } } }` の形で足して流し直す。片方だけ入っていたら（ALLORNOTHING なので本来は起きない）、入っていない方を寄付の Memo（`donation_id`・`purpose`・`discount_rate`）をつけて手で送り、そのうえで `donation:<寄付 ID>` を同じ形で足す |
| `寄付のBatchの結果を確かめられませんでした` | 寄付の Batch の外側か内側が台帳にあるか確かめられなかった | 流し直すと台帳を引き直す。続くときは `XRPL_WSS` に履歴を持つノードを指定して流し直す。台帳で内側が入っていないと分かったら、上の行と同じように直す |
