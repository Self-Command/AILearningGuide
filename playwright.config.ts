import { defineConfig } from "@playwright/test";

/**
 * Production acceptance tests. They run against `vite preview` (a real `npm run build` output),
 * drive a headless Chromium through the real UI, and screenshot every milestone. The provider
 * key comes from the environment so it never appears in the repository.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 240_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:4173",
    headless: true,
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  outputDir: "e2e-output",
});
