// 表示の書式。額は USD（1 MPT ＝ 1 USD）で小数2桁

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const money = (v) => (Math.round(Number(v ?? 0) * 100) / 100).toFixed(2);
export const num = (v) => `<span class="num">${esc(v)}</span>`;
export const sum = (values) => values.reduce((a, b) => a + b, 0);

const pad = (n) => String(n).padStart(2, "0");
/** 時刻（14:32） */
export const time = (iso) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** 秒まで（14:32:05）。デモの「1日」は2分なので、締め切りは秒まで出す */
export const timeSec = (iso) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
/** 日付と時刻（12月10日 14:32） */
export const dateTime = (iso) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${time(iso)}`;
};
/** 残り時間（あと1分20秒）。過ぎていれば null */
export const remain = (iso, now = Date.now()) => {
  const s = Math.floor((Date.parse(iso) - now) / 1000);
  if (s < 0) return null;
  const m = Math.floor(s / 60);
  return m > 0 ? `あと${m}分${pad(s % 60)}秒` : `あと${s}秒`;
};
/** 品目と数の並び（水 2・おむつ 1） */
export const itemsText = (items, names) =>
  Object.entries(items ?? {})
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${names(k)} ${n}`)
    .join("・");
