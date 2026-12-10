# check_xrpl の結果と次のアクション

`codes/check-xrpl` の9本を Testnet（rippled 3.5.0-rc6）で実行した結果（`results/*.json`、2026-12-02）から、設計と実装で次にやることをまとめる。項目IDは `spec/layers/09-testnet-checks.md` に対応する。

## 結果の要約

| 区分 | 件数 | 内容 |
|---|---|---|
| ❌ | 1 | PD-2：MPTの発行に DomainID を付けると temDISABLED |
| ⚠️ | 0 | — |
| 期待と細部が違う（✅だが要反映） | 3 | B-4、B-5、M-11 の結果コード・挙動 |
| 設計に効く記録値（ℹ️） | 4 | D-4、D-6、E-10、T0-2／B-9／V-3 |
| 未実行 | 1 | PD-3（PD-2 が通らないため） |

PD-2 を除き、設計の前提（MPT、MPTのエスクロー、Check、Credential、委任、Batch、Price Oracle、読み取り）はすべて期待どおりに動いた。特に、レビュー（`spec/review-layers.md`）で未確認としていた次の3点が確かめられた。

- Batch の内側で委任（Delegate）が使える（B-2、B-3）。B3 の代替案（受付端末を発行者にする）は不要。
- 受付②の内側8件（CredentialCreate・CredentialAccept×2・EscrowCreate×5）が1件の Batch で通る（B-3）。
- 同じ Batch の中で、前の内側の結果を後ろで使える（B-6 の EscrowFinish → Payment、B-8 の CheckCash → RLUSD Payment）。

## 期待と違った点

| ID | 期待 | 結果 | 意味 |
|---|---|---|---|
| PD-2 | DomainID つきの MPTokenIssuanceCreate が通る | temDISABLED | Testnet では MPT の保有をドメインで縛れない。MPT の DomainID は Single Asset Vault の amendment にも依存するとみられ、Testnet では無効（レビューの照会結果）。要確認 |
| B-4 | temMALFORMED | `invalidTransaction`（Batch has too many inner transactions.） | 台帳に届く前にサーバーが拒否する。手数料はかからない。拒否されること自体は期待どおり |
| B-5 | Batch 全体が無効になる | 外側は tesSUCCESS、内側はすべて未適用 | 外側は台帳に入り、手数料が取られる。**外側の結果だけでは成功と判定できない** |
| M-11 | 拒否 | tecPATH_PARTIAL | 拒否されるので設計は変わらない。エラー表示の対応表に入れる |

## 次のアクション

### 1. 設計（memos）に反映する

| # | やること | 根拠 | 反映先 |
|---|---|---|---|
| 1-1 | C1（所在Credentialを台帳に強制させる）は Permissioned Domains を使わず、今の設計（受付の Batch で市町村側の MPTokenAuthorize を送る）のまま進める。説明文書では「Testnet では MPT とドメインの結び付けが無効のため、保有の許可で代替した」と書く | PD-2 | 03、04、08、`spec/review-layers.md` C1 |
| 1-2 | Batch を送るサービスは、外側の結果ではなく内側のトランザクションがすべて台帳に入ったかで成功を判定する。失敗時は外側の手数料が引かれることも前提にする | B-5 | 03、04、06 |
| 1-3 | 脅威モデルに「市民→避難所の Payment の委任では、避難所が市民のアカウントから XRP を任意の宛先に送れる」と書く。市民のアカウントの XRP をリザーブ分だけにする運用を緩和策として添える | D-4 | 08（脅威モデル）、05 |
| 1-4 | 移動・退所の手順で、市民→避難所の委任は市町村からは消せない（tecNO_ENTRY）前提にする。市町村は保有の許可の取り消し（M-10）と所在Credentialの削除（C-4）で止め、委任の削除は鍵を預かる形ならアプリが、本人の端末なら本人が送る | D-6、M-10、E-9 | 03（移動・退所）、05 |
| 1-5 | Clawback はエスクロー中の額に届かない（給付用の残高だけ 850→0、エスクロー 50 は残る）ことを書く。エスクロー中の分は CancelAfter 後の EscrowCancel で戻す | E-10、E-7 | 03 |
| 1-6 | リザーブを確定値で計算する。reserve_base 1 XRP・reserve_inc 0.2 XRP なので、市民1人あたり 1 + 0.2×5（MPToken×2、Credential×2、Delegate×1）＝ **2 XRP**。D-7（受諾の委任）を使うなら Delegate がもう1つ増えて 2.2 XRP。給付用はエスクロー1本につき 0.2 XRP（E-11）。setup で配る XRP の額に入れる | T0-2、E-11 | 01、C10 |
| 1-7 | デモで見せる数字として、受付から検証済みまで **2.7 秒**、受付② の手数料 **130 drops**、換金の手数料 **104 drops** を使う | V-3、B-9 | 08（筋書き）、C8 |
| 1-8 | 09 のチェックシートの「結果」欄と、10 のチェックボックスを今回の結果で埋める（ハッシュは `results/*.json` から） | 全項目 | 09、10 |

### 2. 実装（service・lib）に入れる

| # | やること | 根拠 |
|---|---|---|
| 2-1 | Batch の送信結果を、内側のトランザクションのハッシュを引いて1件ずつ確かめる共通関数にする（`lib.ts` の判定を流用） | B-5 |
| 2-2 | 送信前に内側の件数を数え、8件を超えたら送らない | B-4 |
| 2-3 | 結果コードの対応表（tecNO_AUTH、tecPATH_PARTIAL、terNO_DELEGATE_PERMISSION、tecEXPIRED など）を作り、画面のエラー表示に使う | M-5、M-11、D-5、R-4 |
| 2-4 | ledger-view の集計は account_tx の履歴から組み立てる（V-1 で再構成できることを確認済み）。読み取りは各サービスで行い、画面はそれを読む | V-1、V-2 |

### 3. 追加で確かめる

| # | やること | 理由 |
|---|---|---|
| 3-1 | PD-2 の temDISABLED の原因を rippled のソースで確かめ、Devnet（Single Asset Vault 有効）で PD-2・PD-3 を流す。通っても Testnet では使わないので、説明文書の「将来の拡張」に載せるための材料にとどめる | PD-2、PD-3 |
| 3-2 | V-2 は 10 秒間（5回）しか試していない。デモの画面の更新間隔で数分間叩き、公開サーバーの制限に当たるかを記録する | V-2 |
| 3-3 | 1日1本の給付エスクロー（A3）で、市分4本＋県分1本を作った後の注文（B-6）を、日をまたぐ FinishAfter で通しで確かめる | A3、B-3、B-6 |
| 3-4 | ローカルフォーセットの RLUSD の残り（開始時 29）を記録し、デモと再現に足りるかを見る | R-1、A6 |
