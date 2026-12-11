import { Hono } from "hono";
import type { Database } from "./db.ts";
import { LedgerError, type Ledger } from "./ledger.ts";
import { withJournal } from "./journal.ts";
import { identify, listPeople, setHow } from "./people.ts";
import * as svc from "./services.ts";

/**
 * API のルート。主体ごとにパスを分ける（01）。ledger がないとき（setup の前）は、台帳を使うルートは 503 を返す。
 * 番号は spec/overview-flow.html の①〜⑧。
 */
export function createApp(db: Database, rawLedger?: Ledger) {
  const app = new Hono();
  // 送った取引の残高の動きをデータベースに記録する（画面の残高はここから出す。journal.ts）
  const ledger = rawLedger && withJournal(db, rawLedger);

  // ヘルスチェック。データベースに SELECT 1 を送り、応答があれば ok を返す。
  app.get("/health", async (c) => {
    try {
      await db.query("SELECT 1 AS ok");
      return c.json({ status: "ok", database: "ok" });
    } catch {
      return c.json({ status: "error", database: "error" }, 503);
    }
  });

  const deps = (): svc.Deps => {
    if (!ledger) throw new LedgerError("world.json がありません（setup の前は台帳を使う API は動きません）");
    return { db, ledger };
  };

  app.onError((e, c) => {
    if (e instanceof svc.ApiError) return c.json({ error: e.message }, e.status);
    if (e instanceof LedgerError && !ledger) return c.json({ error: e.message }, 503);
    console.error(e);
    return c.json({ error: e.message, ...(e instanceof LedgerError && e.detail ? { detail: e.detail } : {}) }, 500);
  });

  // 市町村：被害スコアの履歴と倍率（台帳の外で公開する。07）
  app.get("/scores", async (c) => c.json(await svc.getScores(deps())));
  app.post("/scores", async (c) => c.json(await svc.addScore(deps(), await c.req.json())));
  app.get("/rates", async (c) => c.json(await svc.getRates(deps())));
  // デモの日：いま何日目か、と夜のバッチ（その日の被害スコアを公開して次の日にする）
  app.get("/demo/day", async (c) => c.json(await svc.getDemoDay(deps())));
  app.post("/demo/next-day", async (c) => c.json(await svc.runNightBatch(deps())));

  // IDブリッジ：本人確認の Credential（PPID ごとに1つのアドレス）
  app.post("/id-bridge/verifications", async (c) => c.json(await svc.verifyIdentity(deps(), await c.req.json())));
  // IDブリッジの照会：名前と生年月日の人を探し、いなければその場でアカウントを作って、本人確認の Credential を出す
  app.post("/id-bridge/people", async (c) => c.json(await identify(deps(), await c.req.json())));
  // 受付できる人の一覧（画面の名前の表に足す。鍵は返さない）
  app.get("/people", async (c) => c.json(await listPeople(deps())));

  // ② 避難所の受付：所在 Credential と市分の給付エスクロー
  app.post("/shelters/:sid/receptions", async (c) => {
    const body = await c.req.json();
    const r = await svc.receive(deps(), c.req.param("sid"), body);
    await setHow(db, body.citizenId, body.how);
    // 受付で在所者が増えたので、基金分を自動で配分する（③）
    await svc.autoAllocate(deps());
    return c.json(r);
  });
  // ④ 希望用品の申告（受益者アプリか代表者。台帳には書かない）
  app.post("/shelters/:sid/requests", async (c) => c.json(await svc.submitRequest(deps(), c.req.param("sid"), await c.req.json())));
  app.delete("/shelters/:sid/requests/:cid", async (c) => c.json(await svc.cancelRequest(deps(), c.req.param("sid"), c.req.param("cid"))));
  app.get("/shelters/:sid/requests", async (c) => c.json(await svc.listRequests(deps(), c.req.param("sid"))));
  // ⑥ 19:00 の発注（給付エスクローの完了と、事業者への割り振り）
  app.post("/shelters/:sid/orders", async (c) => c.json(await svc.placeOrder(deps(), c.req.param("sid"))));
  app.get("/shelters/:sid/deliveries", async (c) => c.json(await svc.listDeliveries(deps(), { shelterId: c.req.param("sid") })));
  // ⑤ 届いた分の集金 と ⑦ 交換の Batch
  app.post("/shelters/:sid/deliveries/:did/receive", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json(await svc.receiveDelivery(deps(), c.req.param("sid"), c.req.param("did"), body));
  });

  // ③ 市町村：基金分の配分（在所者数に比例。減った分の補充を兼ねる）
  app.post("/municipality/allocations", async (c) => c.json(await svc.allocateFund(deps())));
  // 市町村：翌日の配達の割り振り（市町村と事業者のエージェントの合意。11）
  app.post("/municipality/dispatches", async (c) => c.json(await svc.dispatchPending(deps())));
  app.get("/municipality/dispatches", async (c) => c.json(await svc.listDispatches(deps())));
  // 市町村：換金の締め切りの後の Clawback（?force=1 で締め切りの前でも送る。デモ用）
  app.post("/municipality/clawbacks", async (c) => c.json(await svc.clawback(deps(), c.req.query("force") === "1")));

  // ⑧ 事業者の換金
  app.get("/suppliers/:wid/deliveries", async (c) => c.json(await svc.listDeliveries(deps(), { supplierId: c.req.param("wid") })));
  app.post("/suppliers/:wid/redemptions", async (c) => c.json(await svc.redeem(deps(), c.req.param("wid"))));
  // 事業者のエージェントの条件（在庫・回れる数・行けない避難所。11）
  app.put("/suppliers/:wid/offer", async (c) => c.json(await svc.setSupplierOffer(deps(), c.req.param("wid"), await c.req.json())));

  // キーパー：期限切れの給付エスクローの EscrowCancel
  app.post("/keeper/cancellations", async (c) => c.json(await svc.cancelExpired(deps())));

  // 市民の状態（給付エスクロー、残高、申告）
  app.get("/citizens/:cid", async (c) => c.json(await svc.citizenStatus(deps(), c.req.param("cid"))));

  // 画面用の読み取り（codes/frontend）
  app.get("/world", (c) => c.json(svc.worldInfo(deps())));
  app.post("/shelters/:sid/distributions", async (c) => c.json(await svc.setDistribution(deps(), c.req.param("sid"), await c.req.json())));
  app.get("/shelters/:sid/overview", async (c) => c.json(await svc.shelterOverview(deps(), c.req.param("sid"))));
  app.get("/suppliers/:wid/redemptions", async (c) => c.json(await svc.listRedemptions(deps(), c.req.param("wid"))));
  app.get("/municipality/overview", async (c) => c.json(await svc.municipalityOverview(deps())));
  app.get("/citizens/:cid/view", async (c) => c.json(await svc.citizenView(deps(), c.req.param("cid"))));

  return app;
}
