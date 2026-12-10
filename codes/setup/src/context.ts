import type { Client, Wallet } from "xrpl";
import type { demoAmounts } from "./args.ts";
import type { Progress } from "./progress.ts";

/** setup の各手順が受け取るもの */
export interface SetupContext {
  client: Client;
  progress: Progress;
  /** ローカルフォーセット */
  faucet: Wallet;
  /** 鍵の名前（World.accounts のパス）→ Wallet */
  wallets: Record<string, Wallet>;
  /** 受付の予定時刻（期限の起点） */
  receptionAt: Date;
  amounts: ReturnType<typeof demoAmounts>;
  /** 手順名、メッセージ、ハッシュ（あればエクスプローラーの URL も出す）を1行で出す */
  log(step: string, msg: string, hash?: string): void;
}

/** setup の手順1つ */
export type Step = (ctx: SetupContext) => Promise<void>;
