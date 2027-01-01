import { expect, test, type Page } from "@playwright/test";

/**
 * Production acceptance: the real build, the real UI, a real model.
 *
 * Every milestone is screenshotted into `e2e-output/` so a reviewer can see what the
 * learner sees without re-running anything. The provider is configured through the Settings
 * page exactly as a user would; nothing is seeded into localStorage behind the UI's back.
 */

const PROVIDER = process.env.E2E_PROVIDER ?? "deepseek";
const MODEL = process.env.E2E_MODEL ?? "deepseek-chat";
const API_KEY = process.env.E2E_API_KEY ?? "";

test.skip(!API_KEY, "E2E_API_KEY is not set — the production acceptance run needs a real key");

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `e2e-output/${String(process.env.SHOT_INDEX ?? 0).padStart(2, "0")}-${name}.png`, fullPage: false });

test.describe.configure({ mode: "serial" });

test("the learning map loads with the 62 built-in labs", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Learn AI." })).toBeVisible();
  await expect(page.getByText(/62 labs/).first()).toBeVisible();
  await shot(page, "learning-map");
});

test("a lab opens, its lesson renders, and the guide answers with the model", async ({ page }) => {
  test.skip(!API_KEY);
  await page.goto("/#/attention");
  await expect(page.getByRole("heading", { name: "Attention", exact: true })).toBeVisible();
  await expect(page.getByText(/After this lab, you can/)).toBeVisible();
  await shot(page, "lab-attention");

  // Configure the provider through Settings, as a user does.
  await page.goto("/#/settings?tab=connection");
  await page.getByRole("button", { name: /deepseek/i }).first().click();
  const keyField = page.getByLabel(/API key/i).first();
  await keyField.fill(API_KEY);
  await page.getByRole("button", { name: /store securely/i }).first().click();
  await expect(page.getByText(/OS keychain|in this browser/i).first()).toBeVisible({ timeout: 10_000 });
  await shot(page, "settings-connection");

  const modelField = page.getByLabel(/Model ID/i).first();
  if (await modelField.isVisible().catch(() => false)) {
    await modelField.fill(MODEL);
    await page.getByRole("button", { name: /store securely/i }).first().click();
  }

  // Back to the lab and ask the guide something the lesson answers.
  await page.goto("/#/attention");
  await page.getByRole("button", { name: "Ask the guide" }).click();
  const composer = page.getByPlaceholder(/Ask about this lab/i);
  await composer.fill("In one sentence, why divide the scores by 8?");
  await composer.press("Enter");
  const reply = page.locator(".guide-message--guide, .chat-message--assistant, [data-role=assistant]").last();
  await expect(reply).toContainText(/\w{4,}/, { timeout: 90_000 });
  await expect(page.getByText(/8|√64|square root|eight/i).first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "guide-answer");
});

test("web search is wired and returns a cited answer", async ({ page }) => {
  test.skip(!API_KEY || !process.env.E2E_SEARCH_KEY);
  await page.goto("/#/attention");
  await page.getByRole("button", { name: "Ask the guide" }).click();
  await page.getByRole("button", { name: /^Web$/i }).click();
  const composer = page.getByPlaceholder(/Ask about this lab/i);
  await composer.fill("What is the attention mechanism? Search the web for one source.");
  await composer.press("Enter");
  await expect(page.locator(".chat-source, [data-kind=source], a[href^=http]").first()).toBeVisible({ timeout: 90_000 });
  await shot(page, "web-search-cited");
});

test("the studio builds a course, the learner confirms it, and it is installed", async ({ page }) => {
  test.skip(!API_KEY);
  await page.goto("/");
  await page.getByRole("button", { name: /Ask the guide|Open guide/i }).first().click().catch(async () => {
    await page.goto("/#/attention");
    await page.getByRole("button", { name: "Ask the guide" }).click();
  });
  await page.getByRole("tab", { name: /Studio/i }).click();
  const brief = page.getByPlaceholder(/describe|course|topic/i).first();
  await brief.fill("A 15-minute course on why neural networks need a non-linear activation, for a learner who has read the single-neuron lab.");
  await page.getByRole("button", { name: /Start|Generate outline|Build/i }).first().click();
  // The outline arrives from the model; confirm it when the button enables.
  const confirmOutline = page.getByRole("button", { name: /Confirm outline/i });
  await expect(confirmOutline).toBeEnabled({ timeout: 180_000 });
  await shot(page, "studio-outline");
  await confirmOutline.click();
  const confirmCourse = page.getByRole("button", { name: /Confirm course|Install/i });
  await expect(confirmCourse).toBeEnabled({ timeout: 600_000 });
  await shot(page, "studio-complete");
  await confirmCourse.click();
  // Installed: it appears under My courses.
  await page.goto("/#/settings?tab=courses");
  await expect(page.getByText(/non-linear|activation/i).first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "my-courses-installed");
});
