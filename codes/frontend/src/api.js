// API（codes/api）を呼ぶ薄い包み。Vite の /api の中継を通す（vite.config.js）。
// デモなのでエラー処理は最小限：失敗したら API の error の文言で例外にする。
// 台帳に取引を送る操作では、送っているあいだに取引の一覧を出す（txOverlay.js）。
import { withTxOverlay } from "./txOverlay.js";

function request(method, path, body) {
  return method === "GET" ? send(method, path, body) : withTxOverlay(method, path, () => send(method, path, body));
}

async function send(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${method} ${path} が失敗しました（${res.status}）`);
  return data;
}

export const api = {
  get: (path) => request("GET", path),
  post: (path, body = {}) => request("POST", path, body),
  del: (path) => request("DELETE", path),
};

// world は何度も使うので1回だけ読む
let worldPromise;
export const getWorld = () => (worldPromise ??= api.get("/world"));

/** 一定の間隔で読み直す（デモの「1日」は2分なので、画面は数秒ごとに更新する） */
export function poll(fn, ms = 3000) {
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      await fn();
    } catch (e) {
      console.error(e);
    }
    if (!stopped) setTimeout(tick, ms);
  };
  tick();
  return () => (stopped = true);
}
