# 09 Testnetでの検証チェックシート

00〜08で台帳に送ることにしたトランザクションを並べ、Testnetで本当に通るかを1つずつ確かめるための表。M0で、上から順に実際に送って確かめる。

- 「期待」が「拒否」の行は、台帳が拒否することを確かめる。拒否されなかったら設計の前提が崩れる。
- 結果の欄には、通ったか（✅／❌／⚠️）、結果コード、トランザクションのハッシュ（先頭8桁）を書く。全桁は `codes/check-xrpl/results/*.json` にある。
- 「崩れたとき」の欄は、期待どおりにならなかった場合の代替案。空欄は、代替がなく設計を見直す必要がある項目。
- 金額はすべて少額（RLUSDは0.01〜1、MPTは数単位）。ローカルフォーセットの残高（29 RLUSD）を使い切らないようにする。

対象：Testnet（rippled 3.5.0-rc6）。0〜9章は `codes/check-xrpl` の9本で実行した（まとめは `codes/check-xrpl/NEXT_ACTIONS.md`）。10章の DN-6 は setup で実行した。10章のほかの項目はまだ実行していない。

## 検証に使うアカウント

| 略号 | 役 | 作り方 |
|---|---|---|
| L | ローカルフォーセット（`rPAB9nr3…`） | 作成済み。XRPとRLUSDを配る |
| MI | 市町村の発行用 | Lから送金 |
| MB | 市町村の給付用（避難所ごとに1つ） | Lから送金 |
| MO | 市町村の自主財源用 | Lから送金 |
| MF | 市町村の基金の受け取り用 | Lから送金 |
| D | 寄付者（子ども基金）の寄付用 | Lから送金 |
| SH | 避難所 | Lから送金 |
| SH2 | 別の市町村の避難所（拒否の確認用） | Lから送金 |
| RT | 受付端末 | Lから送金 |
| SU | 事業者 | Lから送金 |
| IB | IDブリッジ | Lから送金 |
| OR | 被害オラクル（7章の確認だけで使った。2026-12-10 に不要） | Lから送金 |
| C1・C2 | 市民 | Lから送金 |

## 0. 前提

| ID | 確かめること | 送るもの・読むもの | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| T0-1 | 使うamendmentが有効か | `feature`：BatchV1_1（Testnetでの名前）、fixBatchV1_2、PermissionDelegationV1_1、TokenEscrow、MPTokensV1、Credentials、PermissionedDomains、PriceOracle | すべて enabled | Devnetに移り、提出物で説明する | 01 | ✅ すべて enabled |
| T0-2 | リザーブの額 | `server_info` の reserve_base・reserve_inc | 値を記録し、市民1人あたりの負担を計算する | — | 01 | ✅ reserve_base 1 XRP、reserve_inc 0.2 XRP。市民1人あたり：MPToken×1（市分）、Credential×2（所在・本人確認）、Delegate×2（避難所へのPayment、受付端末への受諾）で 1＋0.2×5＝2 XRP |
| T0-3 | Lからの送金でアカウントを作れるか | Payment（XRP、L→新しいアドレス） | tesSUCCESS。XRPのフォーセットを叩くのはLだけで済む | XRPのフォーセットを間隔を空けて叩く | 01 | ✅ 各スクリプトのアカウントはLからの送金で作れた（`lib.ts`） |

## 1. RLUSD

| ID | 確かめること | 送るもの（送る人） | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| R-1 | RLUSDを配れるか | TrustSet（MO・SU など）、Payment RLUSD（L→MO など） | tesSUCCESS。発行体の RequireDestinationTag・DepositAuth は、発行体宛ての送付にしか影響しない | — | 01 | ✅ tesSUCCESS（TrustSet `2325B379`・`F1C1C1FC`、Payment `F5C595EA`）。Lの開始時の残高 29 RLUSD |

## 2. MPT（発行・保有の許可・回収）

| ID | 確かめること | 送るもの（送る人） | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| M-1 | 給付MPTを発行できるか | MPTokenIssuanceCreate（MI。フラグは CanEscrow・CanTransfer・RequireAuth・CanClawback、AssetScale＝2、MaximumAmount、メタデータにドナー・条件・期限） | tesSUCCESS。市分・基金分の2種類を作る | — | 01、03 | ✅ tesSUCCESS `EACDF536`。Flags 0x6c、AssetScale 2、MaximumAmount 1000 |
| M-2 | メタデータの上限 | M-1 のメタデータを1024バイトと1025バイトで送る | 1024は通り、1025は**拒否** | 書く項目を減らす | 01 | ✅ 1024 tesSUCCESS `F670F0B0`、1025 temMALFORMED `0B93163F` |
| M-3 | 保有の申し込みが先に要るか | MPTokenAuthorize（MI、Holder＝C1）を、C1の申し込みより前に送る | **拒否**（申し込みがないため） | — | 04（受付のBatchの順序） | ✅ tecOBJECT_NOT_FOUND `6FC45146` |
| M-4 | 保有の申し込みと許可 | MPTokenAuthorize（C1）→ MPTokenAuthorize（MI、Holder＝C1） | どちらも tesSUCCESS | — | 03、04 | ✅ 申し込み `70E40CE5`、許可 `E7991407` |
| M-5 | 許可のない人に送れないか | Payment MPT（MB→C2。C2は未許可） | **拒否**（tecNO_AUTH） | — | 03 | ✅ tecNO_AUTH `2313F6F6` |
| M-6 | 発行と送付 | Payment MPT（MI→MB）、Payment MPT（MB→C1） | tesSUCCESS。OutstandingAmount が増える | — | 03 | ✅ `593A9B02`・`FF3A1A6C`。OutstandingAmount 0→500 |
| M-7 | 別の市町村の避難所に送れないか | Payment MPT（C1→SH2。SH2は保有を許可されていない） | **拒否**（tecNO_AUTH） | — | 03（移動・退所） | ✅ tecNO_AUTH `8ABA3F13` |
| M-8 | 発行体に返すと消えるか | Payment MPT（SU→MI） | tesSUCCESS。OutstandingAmount が減る | — | 03（換金） | ✅ `2FCBC779`。500→470 |
| M-9 | 回収 | Clawback（MI、Holder＝C1、MPT） | tesSUCCESS。RequireAuth と併用できる | — | 03 | ✅ `633280B7`。残高 70→50 |
| M-10 | 保有の許可を取り消せるか | MPTokenAuthorize（MI、Holder＝C1、tfMPTUnauthorize）のあと、MB→C1 に送る | 取り消しは成功し、その後の送付は**拒否** | — | 03（移動・退所） | ✅ 取り消し `01B13906`、送付 tecNO_AUTH `683F26BF` |
| M-11 | 発行上限 | MaximumAmount を超える額を MI→MB に送る | **拒否** | 市町村のサービスで確かめる | 03（発行上限） | ✅ tecPATH_PARTIAL `62DE0FE9`（発行済み450、上限1000に対して551） |

## 3. MPTのエスクロー（給付エスクロー）

| ID | 確かめること | 送るもの（送る人） | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| E-1 | 発行体以外からMPTをエスクローできるか | EscrowCreate（MB→C1、MPT、FinishAfter＝1分後、CancelAfter＝3分後） | tesSUCCESS | — | 03 | ✅ `B5EF0333` |
| E-2 | 発行体は自分のMPTをエスクローできないか | EscrowCreate（MI→C1、MPT） | **拒否** | — | 01（給付用を分ける理由） | ✅ tecNO_PERMISSION `884BBF5E` |
| E-3 | CancelAfter だけのエスクローは作れないか | EscrowCreate（MB→C1、CancelAfter だけ） | **拒否**（temMALFORMED） | — | 03 | ✅ temMALFORMED `F61C50FB` |
| E-4 | FinishAfter より前に完了できないか | EscrowFinish（SH、FinishAfter の前） | **拒否**（tecNO_PERMISSION） | — | 03 | ✅ tecNO_PERMISSION `19171D1F` |
| E-5 | 宛先以外が完了できるか | EscrowFinish（SH、FinishAfter と CancelAfter の間） | tesSUCCESS。MPTはC1に入る | 宛先（C1）が送る | 03、04 | ✅ `B27E4F7B`。C1 0→100 |
| E-6 | CancelAfter の後に完了できないか | EscrowFinish（SH、CancelAfter の後） | **拒否** | — | 03 | ✅ tecNO_PERMISSION `4F0D61FC` |
| E-7 | 期限切れを誰でも戻せるか | EscrowCancel（L、CancelAfter の後） | tesSUCCESS。MPTはMBに戻る | キーパーが送る | 03 | ✅ `2188ED01`。MB 700→800 |
| E-8 | 許可のない宛先へのエスクロー | EscrowCreate（MB→C2。C2は未許可） | **拒否**（作成時）。作成時に通るなら、完了時に拒否されるかを確かめる | — | 04 | ✅ 作成時に tecNO_AUTH `89F5CA01` |
| E-9 | 完了前に保有の許可を取り消したとき | E-1 と同じものを作り、MI が C1 の許可を取り消してから EscrowFinish | 完了が**拒否**され、CancelAfter の後に戻せる | — | 03（移動・退所） | ✅ 完了 tecNO_AUTH `3DEBEEBA`、期限後の取消 tesSUCCESS `8116147F` |
| E-10 | エスクロー中の額は回収できないか | エスクロー中に Clawback（MI、Holder＝MB） | エスクローの分は回収されない | — | 03 | ✅ `8EB96D0D`。給付用の残高 850→0、エスクローの50は残る |
| E-11 | エスクローのリザーブの負担 | E-1 の前後でMBの OwnerCount を見る | MB（作成者）の OwnerCount が1増える | — | 01（リザーブ） | ✅ 1→2 |

## 4. Credential

| ID | 確かめること | 送るもの（送る人） | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| C-1 | 所在Credential | CredentialCreate（MI→C1、`FLOOD26:LOC:S07`、Expiration）→ CredentialAccept（C1） | tesSUCCESS。account_objects で見える | — | 03、04 | ✅ 発行 `D6C80966`、受諾 `1728B33B`。Flags 0x10000 |
| C-2 | 発行者の違うCredentialを後から受諾できるか | CredentialCreate（IB→C1、URIつき）。しばらくしてから CredentialAccept（C1） | tesSUCCESS | — | 07（本人確認Credential） | ✅ 発行 `33332A7C`、受諾 `7C58AA3E` |
| C-3 | 同じCredentialの重複 | C-1 と同じ（発行者・宛先・種類）で CredentialCreate | **拒否**（tecDUPLICATE） | 更新の前に CredentialDelete を入れる | 03・04（延長） | ✅ tecDUPLICATE `E7F066B7`。延長のBatchの先頭に CredentialDelete を入れる（EXT-1） |
| C-4 | 発行者による取り消し | CredentialDelete（MI） | tesSUCCESS | — | 03（移動・退所） | ✅ `DDEBB210` |
| C-5 | 期限切れを誰でも消せるか | Expiration の後に CredentialDelete（L） | tesSUCCESS | — | 03 | ✅ 期限前は tecNO_PERMISSION `D4CE4771`、期限後は tesSUCCESS `C5E8FF8A` |
| C-6 | 役割の証明 | CredentialCreate（MI→SH `ROLE:SHELTER:S07`、MI→SU `ROLE:SUPPLIER:W01`）と受諾 | tesSUCCESS | — | 01 | ✅ SHELTER `FDB10376`／`CD9FD359`、SUPPLIER `36F19FC8`／`52BF6230` |

## 5. Permission Delegation（委任）

| ID | 確かめること | 送るもの（送る人） | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| D-1 | 発行用から受付端末への委任 | DelegateSet（MI、Authorize＝RT、CredentialCreate・MPTokenAuthorize）→ RTが Account＝MI・Delegate＝RT で CredentialCreate | tesSUCCESS。台帳に送った人（RT）が残る | RTを所在Credentialの発行者にする | 01、04 | ✅ 委任 `FB5E9BD1`、CredentialCreate `4E715908`、MPTokenAuthorize `4E35CB97`。Account＝発行用・Delegate＝受付端末が残る |
| D-2 | 給付用から受付端末への委任 | DelegateSet（MB、Authorize＝RT、EscrowCreate）→ RTが Account＝MB で EscrowCreate | tesSUCCESS | — | 01、04 | ✅ 委任 `6524E1B9`、EscrowCreate `8FE8E11E` |
| D-3 | 市民から避難所へのMPTの送付の委任 | DelegateSet（C1、Authorize＝SH、Payment）→ SHが Account＝C1 で MPTを送る | tesSUCCESS | 鍵を預かる形ならアプリが送る | 01、04 | ✅ 委任 `8DFC42B1`、送付 `25FD5466`（避難所 0→20） |
| D-4 | 委任の範囲の広さ（脅威モデル用） | D-3 の委任で、SHが Account＝C1 から XRP を任意の宛先に送る | 通る（＝種類の単位でしか絞れない）ことを記録する | — | 01、03、説明文書 | ✅（記録）tesSUCCESS `4A8E2017`。XRP 1 を L に送れた |
| D-5 | 委任していない種類は送れないか | RTが Account＝MI で MPTokenIssuanceCreate | **拒否**（terNO_DELEGATE_PERMISSION。台帳に入らず、手数料も取られない） | — | 01 | ✅ terNO_DELEGATE_PERMISSION `86DD06DD` |
| D-6 | 委任の取り消しは委任した人だけか | DelegateSet（MI、Authorize＝SH）で C1→SH の委任を消そうとする／C1 が空の Permissions で消す | MIは**できない**、C1はできる | — | 01、03（移動・退所） | ✅ MI は tecNO_ENTRY `70D61541`（委任は残る）。C1 は tesSUCCESS `7A434E3A`、その後の送付は terNO_DELEGATE_PERMISSION `76FAEE23` |
| D-7 | 受諾の委任 | DelegateSet（C1、Authorize＝別のアカウント、CredentialAccept）→ 委任先が受諾 | tesSUCCESS | 本人が毎回署名する | 05 | ✅ 委任 `488A0561`、受諾 `5251063F`。延長では委任先を受付端末にする（EXT-1） |

## 6. Batch

| ID | 確かめること | 送るもの | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| B-1 | 複数アカウントのBatch（委任なし） | Batch（ALLORNOTHING）：MPTokenAuthorize（C1）、MPTokenAuthorize（MI、Holder＝C1）。BatchSigners に C1 | tesSUCCESS。順序どおりに通る | — | 04（受付①） | ✅ `23D6B3A4`。内側2件とも tesSUCCESS |
| B-2 | Batchの内側で委任を使えるか | B-1 の MI の分を、Account＝MI・Delegate＝RT にして、外側をRTが送る | tesSUCCESS | — | 04 | ✅ `01CCB9F2`。内側2件とも tesSUCCESS |
| B-3 | 受付②（内側8件） | CredentialCreate（MI、委任）、CredentialAccept×2（C1）、EscrowCreate×5（MB、委任） | tesSUCCESS。8件すべて通る | 市分の日数を減らす | 03、04 | ✅ `DFC9CB87`。内側8件とも tesSUCCESS |
| B-4 | 内側の上限 | B-3 に1件足して9件 | **拒否** | — | 03 | ✅ サーバーが台帳に入れる前に拒否（invalidTransaction「Batch has too many inner transactions.」）。手数料は取られない |
| B-5 | 全部か無しか | B-3 の中の1件を必ず失敗する内容にする（未許可の宛先へのエスクロー） | 内側は何も残らない | — | 03 | ⚠️ 外側は tesSUCCESS `A551299B` で台帳に入り、手数料が取られる。内側はすべて未適用で、Credentialも残らない。成功は内側が台帳に入ったかで判定する |
| B-6 | 完了と送付を同じBatchで送れるか | EscrowFinish（SH）、Payment MPT（Account＝C1、Delegate＝SH、→SH） | tesSUCCESS。完了した額をそのまま送れる | 完了と送付を別のトランザクションにする | 04 | ✅ `8B5D7913`。内側すべて tesSUCCESS。この仕様では、完了は19:00、送付は受け取りのときに分けて送る（どちらも単独で通ることは E-5・D-3 で確認済み） |
| B-7 | 両者が内側を持つBatch | Payment 給付MPT（SH→SU）、Payment MPT（SU→SH）。BatchSigners に SU | tesSUCCESS | — | 04、06 | ✅ `184317B2`。内側3件とも tesSUCCESS。事業者の側を納品の記録にした形は EX-1 で確かめる |
| B-8 | 換金のBatch（4アカウント） | Payment 給付MPT（SU→MI）、別アカウントによるRLUSDの受け取り（CheckCash）、そのアカウントからの Payment RLUSD（→SU）、Payment RLUSD（MO→SU）。BatchSigners に2アカウント | tesSUCCESS。同じBatchの中で入ったRLUSDを払える | — | 03、06 | ✅ `6A2AFE2F`。内側すべて tesSUCCESS、事業者が 0.48 RLUSD を受け取る。換金のBatch（返却2件、MF→SU・MO→SU の支払い2件）はこの形に収まる |
| B-9 | Batchの手数料 | B-3・B-8 の手数料 | 値を記録する | — | 08（説明文書の数字） | ✅ 受付② 130 drops、換金 104 drops |

## 7. Price Oracle

> 2026-12-10 に不要になった（被害スコアは台帳に書かず、市町村のサービスが API で公開する。07）。この章は確認の記録として残す。

| ID | 確かめること | 送るもの（送る人） | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| O-1 | 地区のスコアを書けるか | OracleSet（OR、Provider、AssetClass、URI。PriceDataSeries に BaseAsset＝地区のコード（例 `Z01`）、QuoteAsset＝`USD`、AssetPrice＝スコア、Scale＝0） | tesSUCCESS。地区のコードを通貨コードとして受け付ける | 地区のコードを40桁の16進の通貨コードにする | 07 | ✅ `36207844` |
| O-2 | 1オブジェクトの件数の上限 | PriceDataSeries を10件と11件で送る | 10件は通り、11件は**拒否** | 地区が10を超えたら OracleDocumentID を分ける | 07 | ✅ 10件 `F4802D6A`、11件 temARRAY_TOO_LARGE `CD49E720` |
| O-3 | LastUpdateTime の制約 | 台帳の時刻から300秒を超えてずれた値で送る | **拒否** | — | 07 | ✅ 400秒前・400秒後とも tecINVALID_UPDATE_TIME（`B3CEF94C`・`BD501BF9`） |
| O-4 | 書いた値を読めるか | ledger_entry（oracle）、get_aggregate_price | 書いたスコアと LastUpdateTime が読める | — | 03（倍率）、07 | ✅ `{"Z01":82,"Z02":55,"Z03":18,"Z04":61}`、get_aggregate_price も読める |

## 8. Permissioned Domains（使えなくても設計は成り立つ）

| ID | 確かめること | 送るもの（送る人） | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| PD-1 | ドメインを作れるか | PermissionedDomainSet（MI、AcceptedCredentials＝MIの `FLOOD26:LOC:S07`） | tesSUCCESS | — | 03 | ✅ `2CEE81CF` |
| PD-2 | MPTの保有をドメインで縛れるか | MPTokenIssuanceCreate に DomainID を付ける | 通れば、受付から市町村側の MPTokenAuthorize を外せる | 使わない | 03 | ❌ temDISABLED `F46A6105`。使わない。説明文書の「将来の拡張」にする |
| PD-3 | Credentialの期限切れで送付が止まるか | PD-2 が通った場合、C1のCredentialが期限切れになった後に MB→C1 に送る | **拒否** | — | 03 | — PD-2 が通らないので実行していない |

## 9. 読み取りと集計

| ID | 確かめること | 読むもの | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| V-1 | 消えたオブジェクトを履歴から追えるか | account_tx | 完了・取消したエスクローなど、消えたオブジェクトを額つきで再構成できる | 各サービスが送った時点で記録する | 01（ledger-view） | ✅ エスクロー（完了0.3・取消0.2。第三者が送った完了・取消も作成者の履歴に載る）。Check（換金・失効）も同様に再構成できた |
| V-2 | 公開サーバーの制限 | account_tx を数秒ごとに数分間叩く | 制限に当たるかと、その間隔を記録する | 集計をサービスで行い、画面はそれを読む | 01（ledger-view） | ✅ 2秒ごとに10秒間で成功5回・エラー0回。数分間の確認は未実施（NEXT_ACTIONS 3-2） |
| V-3 | 受付から給付までの秒数 | 受付のBatchの送信時刻と、検証済みの台帳の close_time | 差を記録する（デモで見せる数字） | — | 08 | ✅ 2.7秒 |

## 10. 寄付・交換・本人確認・延長

### 寄付のBatch

基金分MPTは基金の受け取り用（MF）に入り、市町村が避難所に配分する。配分のPayment（MF→SH）は、発行者以外どうしのMPTの送付で、M-6（MB→C1）で確かめた形と同じ。

| ID | 確かめること | 送るもの（送る人） | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| DN-6 | 寄付者と市町村が署名するBatchで、RLUSDのPaymentと基金分MPTのPaymentを送れるか | TrustSet（D・MF）、MPTokenAuthorize（MF）、MPTokenAuthorize（MI、Holder＝MF）を先に送る。Batch（ALLORNOTHING）：Payment RLUSD（D→MF）、Payment 基金分MPT（MI→MF、Memoに寄付のID・使途・割引率）。外側はD、BatchSigners に MI | tesSUCCESS。内側2件とも台帳に入る。MIの署名がないと送れない | — | 01、03（寄付） | ✅ setup（`--amount-scale 0.01`）で2件とも通った。DN-001：外側 tesSUCCESS `04E2B5CE`（台帳 316827）、内側 RLUSD 0.2 `97F9B278`・基金分MPT 0.1 `B092CCCC` ともに tesSUCCESS。DN-002：外側 tesSUCCESS `CF5A95EA`（台帳 316829）、内側 `0C55BE89`・`70E0AF71` ともに tesSUCCESS。外側の手数料 60 drops（BatchSigners 1人）。台帳の外側の RawTransactions から求め直した内側のハッシュは、送ったときの記録と一致した。基金の受け取り用の残高は RLUSD 0.4・基金分 0.2。MIの署名がない場合は試していない |

### 交換のBatch（両方の署名）

| ID | 確かめること | 送るもの | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| EX-1 | 事業者の納品の記録を内側に入れられるか | Batch（ALLORNOTHING）：Payment 市分MPT（SH→SU）、Payment 基金分MPT（SH→SU）、AccountSet（SU、変更なし、Memoに品目・数量・分類のコード・配達のID）。BatchSigners に SU | tesSUCCESS。SUの署名がないと送れない | EX-2 の形にする | 04・06（交換） | □ |
| EX-2 | 納品の記録を1 dropのPaymentにした場合 | EX-1 の AccountSet を Payment（SU→SH、1 drop XRP、同じMemo）に替える | tesSUCCESS | — | 04・06（交換） | □ |
| EX-3 | Memoの大きさ | 3品目分の行（分類のコード・数量・代金・基金の負担額）と購入のID・配達のID・避難所のIDを書いたMemo | 通る。上限を記録する | 行の中身を短いコードにする | 04（割引のルール）、03（換金の照合） | □ |

### 本人確認と在所の延長

| ID | 確かめること | 送るもの | 期待 | 崩れたとき | メモ | 結果 |
|---|---|---|---|---|---|---|
| DG-1 | 受付のBatch①の中で、市民が委任を設定できるか | 受付①の内側に DelegateSet（C1、Authorize＝SH、Payment）と DelegateSet（C1、Authorize＝RT、CredentialAccept）を入れる | tesSUCCESS。内側がすべて台帳に入る | 委任の設定を受付のBatchの外で、初回の受付の直後に送る | 03、04 | □ |
| ID-1 | 本人確認Credentialを受付のBatchの中で受諾できるか | CredentialCreate（IB→C1、本人確認の種類）を先に送り、受付②の内側で CredentialAccept（C1） | tesSUCCESS | 受諾を受付のBatchの外で送る | 07、C-2・B-3 と同じ形 | □ |
| EXT-1 | 延長のBatch | DelegateSet（C1、Authorize＝RT、CredentialAccept）を初回に送っておく。DelegateSet（MI、Authorize＝RT）に CredentialDelete を含める。Batch：CredentialDelete（MI、委任、古い所在）、CredentialCreate（MI、委任）、CredentialAccept（C1、委任＝RT）、EscrowCreate×5（避難所の給付用、委任） | tesSUCCESS。内側8件。本人の署名なしで通る | 受諾だけ本人（またはアプリ）が別に送る | 03・04（延長）、C-3・D-7 | □ |

## 対象外

| 項目 | 理由 |
|---|---|
| Dynamic MPT（XLS-94） | Testnetで無効。使わない前提にする |
| tryrlusd.com の1回あたりの量 | 1回目は29 RLUSDだった。追加が要るときに記録する |
