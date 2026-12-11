import { resolve } from "node:path";
import { defineConfig } from "vite";

// 画面ごとの HTML（マルチページ）。API へは /api で中継する（CORS を避ける）
const pages = ["index", "shelter/index", "beneficiary/index", "municipality/index", "supplier/index", "donor/index"];

export default defineConfig({
  server: {
    port: Number(process.env.PORT ?? 5173),
    proxy: {
      "/api": {
        target: process.env.API_URL ?? "http://localhost:8787",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ""),
      },
    },
  },
  build: {
    rollupOptions: {
      input: Object.fromEntries(pages.map((p) => [p, resolve(import.meta.dirname, `${p}.html`)])),
    },
  },
});
