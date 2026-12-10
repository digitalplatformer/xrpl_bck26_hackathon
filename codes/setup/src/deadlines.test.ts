import { expect, it } from "vitest";
import { computeDeadlines } from "./deadlines.ts";

it("受付の予定時刻にオフセットを足した UTC の ISO", () => {
  expect(computeDeadlines(new Date("2026-12-10T06:00:00Z"))).toEqual({
    discountEnd: "2026-12-10T06:06:00.000Z",
    fundRedeemDeadline: "2026-12-10T06:08:00.000Z",
    t2City: "2026-12-10T06:10:00.000Z",
    cityRedeemDeadline: "2026-12-10T06:12:00.000Z",
  });
});
