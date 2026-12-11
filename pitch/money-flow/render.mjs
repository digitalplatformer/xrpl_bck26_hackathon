// index.html を1コマずつ撮って mp4 にする
// 使い方：node render.mjs [出力先] [--stills 秒,秒,...]
//   --stills を付けると、指定した秒の静止画（PNG）だけを書き出す（確認用）
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// playwright-core の場所（npx のキャッシュ）。環境変数で差し替えられる
const PW = process.env.PLAYWRIGHT_CORE ?? "/Users/at/.npm/_npx/e41f203b7505f1fb/node_modules/playwright-core/index.mjs";
const { chromium } = await import(pathToFileURL(PW).href);

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const stillsIdx = args.indexOf("--stills");
const out = resolve(args[0] && !args[0].startsWith("--") ? args[0] : resolve(here, "../money-flow-pitch.mp4"));
const FPS = 30;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(resolve(here, "index.html")).href + "?capture");
await page.evaluate(() => window.ready);

if (stillsIdx >= 0) {
  // 確認用の静止画
  const times = args[stillsIdx + 1].split(",").map(Number);
  mkdirSync(dirname(out), { recursive: true });
  for (const t of times) {
    await page.evaluate((t) => window.render(t), t);
    await page.screenshot({ path: `${out}-${String(t).padStart(5, "0")}.png` });
  }
  await browser.close();
  process.exit(0);
}

const duration = await page.evaluate(() => window.DURATION);
const ff = spawn("ffmpeg", ["-y", "-v", "error", "-f", "image2pipe", "-framerate", String(FPS), "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "medium", "-movflags", "+faststart", out], { stdio: ["pipe", "inherit", "inherit"] });
const total = Math.round(duration * FPS);
for (let i = 0; i <= total; i++) {
  await page.evaluate((t) => window.render(t), i / FPS);
  const buf = await page.screenshot({ type: "png" });
  if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
  if (i % 150 === 0) console.log(`${i}/${total}`);
}
ff.stdin.end();
await new Promise((r) => ff.on("close", r));
await browser.close();
console.log(`書き出しました：${out}`);
