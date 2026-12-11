// index.html の「お金の流れ」の段（1/7〜OVERVIEW）を、矢印が伸びるアニメーションにして GIF に書き出す
// 使い方：node render-gif.mjs [出力先]   （既定はリポジトリ直下の money-flow.gif）
// index.html 自体は変えず、ページの FLIGHTS / render を外から使って1コマずつ撮る
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// playwright-core の場所（npx のキャッシュ）。環境変数で差し替えられる
const PW = process.env.PLAYWRIGHT_CORE ?? "/Users/at/.npm/_npx/e41f203b7505f1fb/node_modules/playwright-core/index.mjs";
const { chromium } = await import(pathToFileURL(PW).href);

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? resolve(here, "../../money-flow.gif"));
const FPS = 15;
const WIDTH = 960; // GIF の横幅（px）

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(resolve(here, "index.html")).href + "?step=4");
await page.waitForFunction(() => document.querySelector("#flow.on"));

// 段ごとの時間割を作り、時刻 t を描く関数をページに入れる
const duration = await page.evaluate(() => {
  document.getElementById("controls").style.display = "none";
  const DRAW = 0.9, GAP = 0.15, LEAD = 0.5, HOLD = 1.6, FADE = 0.3;
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const NODES = ["donor", "city", "resident", "shelter", "supplier"];

  // 各段の開始時刻と、その段で動く矢印の動き出し時刻
  const plan = [];
  let t = 0;
  for (let k = 0; k <= OVERVIEW; k++) {
    const fs = FLIGHTS.filter((f) => (k === OVERVIEW ? f.k !== "pill" : f.s === k));
    const starts = new Map(fs.map((f, i) => [f, t + LEAD + (k === OVERVIEW ? 0 : i * (DRAW + GAP))]));
    const end = k === OVERVIEW ? t + LEAD + DRAW : t + LEAD + fs.length * (DRAW + GAP);
    plan.push({ k, t0: t, starts, t1: end + (k === OVERVIEW ? HOLD + 1.4 : HOLD) });
    t = plan.at(-1).t1;
  }

  // 線の長さと、矢印の先の記号（伸びきってから付ける）
  for (const f of FLIGHTS) {
    f.len = f.path.getTotalLength();
    f.marker = f.path.getAttribute("marker-end");
    f.dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    f.dot.setAttribute("r", f.k === "pill" ? "8" : "11");
    f.dot.setAttribute("fill", f.path.getAttribute("stroke"));
    document.getElementById("lines").appendChild(f.dot);
  }
  // 点線（pill）は、伸びた長さぶんだけ「10 10」を並べる
  const dashes = (f, u) => {
    const L = f.len * u;
    if (f.k !== "pill") return `${L} ${f.len + 1}`;
    const a = [];
    for (let s = 0; s < L; s += 20) a.push(Math.min(10, L - s), 10);
    return (a.length ? a.join(" ") + " " : "0 0 ") + `0 ${f.len + 1}`;
  };
  const opa = (k, n) => (SCENES[k].nodes.includes(n) ? 1 : 0.3);

  window.frame = (tt) => {
    const sc = plan.findLast((p) => tt >= p.t0) ?? plan[0];
    const k = sc.k;
    render(k);
    // 主体の明るさは前の段からなめらかに変える
    const w = ease(clamp((tt - sc.t0) / FADE));
    const prev = Math.max(0, k - 1);
    for (const n of NODES) $("n-" + n).style.opacity = opa(prev, n) + (opa(k, n) - opa(prev, n)) * w;
    $("score").style.opacity = opa(prev, "score") + (opa(k, "score") - opa(prev, "score")) * w;
    $("fund-city").style.opacity = $("n-city").style.opacity;
    const cap = document.querySelectorAll("#flow .cap")[k];
    cap.style.opacity = w;
    cap.style.transform = `translateY(${(1 - w) * 14}px)`;
    $("tag-expired").style.opacity = k === 6 ? w : 0;

    for (const f of FLIGHTS) {
      const st = sc.starts.get(f);
      if (st === undefined) { f.dot.style.display = "none"; continue; }
      const u = ease(clamp((tt - st) / DRAW));
      f.path.setAttribute("stroke-dasharray", dashes(f, u));
      if (u >= 1) f.path.setAttribute("marker-end", f.marker);
      else f.path.removeAttribute("marker-end");
      const p = f.path.getPointAtLength(f.len * u);
      f.dot.setAttribute("cx", p.x);
      f.dot.setAttribute("cy", p.y);
      f.dot.style.display = tt >= st && u < 1 ? "" : "none";
      // ラベルは線が半分を過ぎたら出す
      const lw = ease(clamp((tt - st - DRAW * 0.45) / 0.35));
      f.el.style.opacity = lw;
      f.path.style.display = tt >= st ? "" : "none";
    }
  };
  return t;
});

const total = Math.round(duration * FPS);
// パレットを作ってから GIF にする（色数を抑えつつ見た目を保つ）
const ff = spawn("ffmpeg", [
  "-y", "-v", "error", "-f", "image2pipe", "-framerate", String(FPS), "-i", "-",
  "-vf", `scale=${WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
  "-loop", "0", out,
], { stdio: ["pipe", "inherit", "inherit"] });
for (let i = 0; i <= total; i++) {
  await page.evaluate((t) => window.frame(t), i / FPS);
  const buf = await page.screenshot({ type: "png" });
  if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
}
ff.stdin.end();
await new Promise((r) => ff.on("close", r));
await browser.close();
console.log(`書き出しました：${out}（${duration.toFixed(1)} 秒, ${total + 1} コマ）`);
