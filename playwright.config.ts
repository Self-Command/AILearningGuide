import { defineConfig } from "@playwright/test";

/**
 * Production acceptance tests. They run against `vite preview` (a real `npm run build` output),
 * drive a headless Chromium through the real UI, and screenshot every milestone. The provider
 * key comes from the environment so it never appears in the repository.
 */
export default defineConfig({
  testDir: "./e2e",
  // Playwright starts the production preview itself and waits for the port, so the workflow
  // only has to build and run the tests. `reuseExistingServer` keeps a local run from
  // colliding with a preview the developer already started.
  webServer: {
    command: "npm run preview -- --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: true,
    timeout: 60_000,
  },
  timeout: 240_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:4173",
    headless: true,
    viewport: { width: 1440, height: 900 },
    // Every UI action and navigation is bounded: a missing or blocked control must fail the
    // acceptance run with diagnostics instead of waiting until the whole test times out.
    actionTimeout: 30_000,
    navigationTimeout: 60_000,
    screenshot: "only-on-failure",
    // The live run receives a real provider key and the trace captures network
    // payloads and browser storage. Keep it off so a failed artifact can never
    // publish credentials alongside the screenshots.
    trace: "off",
  },
  outputDir: "e2e-output",
});
