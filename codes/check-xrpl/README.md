# check_xrpl

設計が前提にしているXRPLの機能が、Testnetで想定どおりに動くかを確かめるスクリプト。項目は `spec/layers/10-xrpl-features.md`（機能ごとの前提）と `spec/layers/09-testnet-checks.md`（トランザクションごとの期待）に対応する。

| スクリプト | 機能 | 09の項目 | RLUSD | 所要 |
|---|---|---|---|---|
| `01-mpt.ts` | MPT | M-1〜M-11 | 使わない | 約1分 |
| `02-mpt-escrow.ts` | MPTのエスクロー | E-1〜E-11 | 使わない | 約3分 |
| `03-check.ts` | Check（RLUSD） | R-1〜R-7 | 1 使って戻す | 約2分 |
| `04-credential.ts` | Credential | C-1〜C-6 | 使わない | 約2分 |
| `05-delegation.ts` | 委任 | D-1〜D-7 | 使わない | 約1分 |
| `06-batch.ts` | Batch | B-1〜B-9 | 0.6 使って戻す（`NO_RLUSD=1` で B-8 を飛ばす） | 約2分 |
| `07-oracle.ts` | Price Oracle | O-1〜O-4 | 使わない | 約1分 |
| `08-read.ts` | 読み取り | V-1〜V-3 | 使わない | 約3分 |
| `09-permissioned-domain.ts` | Permissioned Domains（任意） | PD-1〜PD-3 | 使わない | 約2分 |

各スクリプトの先頭のコメントに、何を確かめるかを書いてある。amendment（T0-1）とリザーブ（T0-2）は各スクリプトの最初に記録する。

## 実行

```sh
cd hackathon/codes/check-xrpl
pnpm exec tsx 01-mpt.ts
NO_RLUSD=1 pnpm exec tsx 06-batch.ts
```

`hackathon/codes` の pnpm ワークスペースの1つ（`@bck2026/check-xrpl`）。先に `hackathon/codes` で `pnpm install` しておく。

- ローカルフォーセット（`hackathon/.state/local-faucet.json`）が要る。アカウントは毎回新しく作り、XRPはローカルフォーセットから配る（足りなければXRPのフォーセットで補充する）。
- 同じローカルフォーセットから送るので、スクリプトは1本ずつ順に動かす（並べて動かすとシーケンスがぶつかる）。
- 結果は画面に出し、`results/<スクリプト名>.json` にも書く（ハッシュとエクスプローラのURLつき）。

## 判定

| 記号 | 意味 |
|---|---|
| ✅ | 期待どおり。「拒否」が期待の項目は、台帳が拒否したら ✅ |
| ⚠️ | 拒否はされたが、結果コードが期待と違う |
| ❌ | 期待と違う（通るはずが拒否された、拒否されるはずが通った） |
| ℹ️ | 判定せずに値を記録した（手数料、所要時間など） |

## しくみ（lib.ts）

xrpl.js の `Wallet.sign` は送信前に手元で中身を検査するので、「台帳が拒否するはず」のトランザクション（9件のBatch、1025バイトのメタデータなど）が台帳に届かない。`lib.ts` は検査を通さずに直接署名して送り、台帳が返した結果コードをそのまま記録する。Batch の共同署名（BatchSigners）も `lib.ts` で付ける。
