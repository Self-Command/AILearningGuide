import path from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import mdx from "@mdx-js/rollup";
import remarkFrontmatter from "remark-frontmatter";
import { providerPresets } from "./src/chat/providers/presets";

const host = process.env.TAURI_DEV_HOST;
// GitHub Pages serves the site from /<repo>/, so the Pages workflow sets BASE_PATH.
const base = process.env.BASE_PATH || "/";

/**
 * Browser-side provider proxy. Most vendor APIs (OpenAI, Anthropic, Google, Zhipu, …) send no
 * CORS headers, so a browser cannot call them directly; the dev and preview servers forward
 * `/provider-proxy/<id>/…` to the vendor's base url with the same path and headers. A static
 * host (Pages) provides the same routes at the edge or the desktop app is used instead.
 */
const providerProxy = Object.fromEntries(
  providerPresets
    .filter((preset) => preset.baseUrl && !preset.baseUrl.startsWith("http://localhost"))
    .map((preset) => [
      `/provider-proxy/${preset.id}`,
      {
        target: preset.baseUrl,
        changeOrigin: true,
        rewrite: (path: string) => path.replace(new RegExp(`^/provider-proxy/${preset.id}`), ""),
      },
    ]),
);
const proxy = { ...providerProxy };

export default defineConfig({
  base,
  plugins: [
    mdx({
      remarkPlugins: [remarkFrontmatter],
    }),
    react(),
  ],
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./src"),
      "@app/module-sdk": path.resolve(__dirname, "./src/module-sdk/index.ts"),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    proxy,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  preview: {
    proxy,
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});

