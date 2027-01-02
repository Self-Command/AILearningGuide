import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Production acceptance: the real build, the real UI, a real model.
 *
 * Every milestone is screenshotted into `e2e-output/` so a reviewer can see what the
 * learner sees without re-running anything. The provider is configured through the Settings
 * page exactly as a user would; nothing is seeded into localStorage behind the UI's back.
 *
 * Selectors below were read from the components, not guessed:
 * - Settings / provider form: src/components/CloudProviderSettings.tsx, SettingsSelect.tsx
 * - Model slots: src/chat/ui/ModelPicker.tsx (`select#model-picker-<slot>`)
 * - Chat panel: src/chat/ui/ChatPanel.tsx, ThreadView.tsx, MessageParts.tsx, SourceCard.tsx
 * - Studio: src/course-studio/ui/StudioPanel.tsx, src/chat/tools/course-studio-tools.ts
 * - Install: src/user-courses/ui/MyCoursesPanel.tsx
 */

const PROVIDER = process.env.E2E_PROVIDER ?? "zhipu";
const MODEL = process.env.E2E_MODEL ?? "glm-5.4";
const API_KEY = process.env.E2E_API_KEY ?? "";
const SEARCH_KEY = process.env.E2E_SEARCH_KEY ?? "";

test.skip(!API_KEY, "E2E_API_KEY is not set — the production acceptance run needs a real key");

/** The 13 presets src/chat/providers/presets.ts ships; the Settings page must offer every one. */
const PRESET_NAMES = [
  "OpenAI",
  "Anthropic",
  "Google",
  "OpenRouter",
  "DeepSeek",
  "Groq",
  "Together AI",
  "Mistral",
  "xAI",
  "Zhipu AI (GLM)",
  "Ollama",
  "LM Studio",
  "OpenAI-compatible",
];

let shotIndex = 0;

/** `e2e-output/NN-name.png`; the counter advances per call so two shots never share a file. */
const shot = async (page: Page, name: string) => {
  shotIndex += 1;
  await page.screenshot({ path: `e2e-output/${String(shotIndex).padStart(2, "0")}-${name}.png`, fullPage: false });
};

/** A studio screenshot with the five-step tracker scrolled into view, so the status is visible. */
const shotStudio = async (page: Page, name: string) => {
  await panel(page).locator(".studio-steps").scrollIntoViewIfNeeded();
  await shot(page, name);
};

const panel = (page: Page) => page.locator("aside.chat-panel[aria-label=Chat]");
const composer = (page: Page) => panel(page).getByRole("textbox", { name: "Message" });

/**
 * Navigate like a first-time learner and clear the welcome tour the same way they would. Every
 * test starts from a fresh browser profile, so the three-step tour (`role=dialog`, Onboarding.tsx)
 * covers the page on the first visit; "Skip tour" is the control it offers.
 */
async function visit(page: Page, path: string) {
  await page.goto(path);
  const tour = page.getByRole("dialog").filter({ hasText: /Welcome to Discover AI/i });
  if (await tour.isVisible({ timeout: 1_500 }).catch(() => false)) {
    await tour.getByRole("button", { name: "Skip tour" }).click();
    await expect(tour).toBeHidden();
  }
}

/**
 * A failed run is written INTO the assistant bubble as its text with `status: "error"`
 * (use-chat-runtime.ts:218, 258) — the bubble carries no error class. These are the runtime's
 * own auth messages, the ones a misconfigured provider produces; none may survive a passing run.
 */
const RUNTIME_ERROR =
  /Choose a model in Settings|is not configured\.|Re-enter your API key|HTTP 401|HTTP 403|invalid api key|incorrect api key|authentication_error/i;

/** Opens the chat from a lab page and waits for a usable composer. */
async function openChat(page: Page) {
  await page.getByRole("button", { name: "Ask the guide" }).click();
  await expect(panel(page)).toBeVisible();
  // Either a thread is already showing or the panel offers to start one; the panel decides
  // asynchronously, so wait for whichever it is instead of sampling once.
  const start = panel(page).getByRole("button", { name: "Start a conversation" });
  await expect(start.or(composer(page)).first()).toBeVisible({ timeout: 15_000 });
  if (await start.isVisible().catch(() => false)) await start.click();
  await expect(composer(page)).toBeVisible();
}

/** Sends one message and waits for the assistant's reply to stop streaming with real text in it. */
async function ask(page: Page, text: string, timeout = 120_000): Promise<Locator> {
  const before = await page.locator(".chat-message--assistant").count();
  await composer(page).fill(text);
  await composer(page).press("Enter");
  const reply = page.locator(".chat-message--assistant").nth(before);
  await expect(reply).toBeVisible({ timeout });
  await expect(reply).toContainText(/[A-Za-z]{4,}/, { timeout });
  await expect(page.locator("button[aria-label=Stop]")).toHaveCount(0, { timeout });
  return reply;
}

/** Waits for a studio step to leave `running` and returns its final status. */
async function waitForStep(page: Page, step: string, timeout: number) {
  const item = panel(page).locator(`[data-testid=studio-step-${step}]`);
  // The build starts the step a moment after the click; wait for it to leave `idle` (or finish
  // at once) before waiting for it to stop running, or `idle` would read as "finished".
  await expect(item).not.toHaveAttribute("data-status", "idle", { timeout });
  await expect(item).not.toHaveAttribute("data-status", "running", { timeout });
  return item.getAttribute("data-status");
}

/** Picks `PROVIDER/MODEL` from the live models the picker discovers for that account. */
async function pickSlot(page: Page, slot: "chat" | "generate" | "review") {
  const value = `${PROVIDER}/${MODEL}`;
  const picker = page.locator(`.model-picker[data-slot=${slot}]`);
  const select = picker.locator(`select#model-picker-${slot}`);
  await expect(select).toBeVisible();
  // Do not mask failed discovery with the manual-entry fallback: this acceptance run must prove
  // that the live models endpoint returned the selected provider/model and that the browser
  // reached it through the production preview proxy.
  const option = select.locator(`option[value="${value}"]`);
  await expect(option, `Live model discovery must return ${value}`).toHaveCount(1, { timeout: 45_000 });
  // Storing the provider config pre-fills each slot, so the option initially exists as the
  // "entered by hand" fallback. Waiting for that suffix to disappear proves discovery actually
  // replaced it with the live-list entry instead of merely reusing the pre-filled value.
  await expect(option, `Live model discovery must replace the fallback for ${value}`).not.toContainText(
    "(entered by hand)",
    { timeout: 45_000 },
  );
  await select.selectOption(value);
  await expect(select).toHaveValue(value, { timeout: 10_000 });
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test.describe.configure({ mode: "serial" });

// The app's own progress lines (the studio's step log, page errors) belong in the test log so a
// failed run can be read without a trace.
test.beforeEach(async ({ page }) => {
  page.on("console", (message) => {
    if (message.type() === "error" || /^\[studio\]/.test(message.text())) console.log(`[page] ${message.text()}`);
  });
  page.on("pageerror", (error) => console.log(`[pageerror] ${String(error).slice(0, 300)}`));
});

test("the learning map loads with the 62 built-in labs", async ({ page }) => {
  await visit(page, "/");
  await expect(page.getByRole("heading", { name: "Learn AI." })).toBeVisible();
  await expect(page.getByText(/62 labs/).first()).toBeVisible();
  await shot(page, "learning-map");
});

test("the provider list offers every preset", async ({ page }) => {
  await visit(page, "/#/settings?tab=connection");
  await page.locator('button[aria-labelledby^="cloud-provider-label"]').click();
  const listbox = page.getByRole("listbox");
  await expect(listbox).toBeVisible();
  for (const name of PRESET_NAMES) {
    // The option's accessible name is "<label><description>"; match the label node exactly so
    // "OpenAI" does not also resolve "OpenAI-compatible".
    await expect(listbox.getByRole("option").filter({ has: page.locator("strong", { hasText: new RegExp(`^${escapeRegExp(name)}$`) }) })).toHaveCount(1);
  }
  await expect(listbox.getByRole("option")).toHaveCount(PRESET_NAMES.length);
  await shot(page, "provider-list");
  await page.keyboard.press("Escape");
  await expect(listbox).toBeHidden();
});

/**
 * Configures the provider through the Settings page exactly as a learner does: vendor, key,
 * model, store, then the three job slots. Every test starts from a fresh browser profile, so
 * each one that talks to the model goes through this.
 */
async function configureProvider(page: Page) {
  await visit(page, "/#/settings?tab=connection");
  await page.locator('button[aria-labelledby^="cloud-provider-label"]').click();
  await page.getByRole("option", { name: new RegExp(`^${escapeRegExp(PROVIDER)}`, "i") }).click();
  await page.getByLabel(/API key/i).first().fill(API_KEY);
  // Vendors with curated models show a Model select; one without shows a free-text Model ID.
  // Either way the form refuses to store until a model is chosen, so pick it before "Store securely".
  // The Model trigger is labelled by `#cloud-model-label`; a name match would also hit the
  // sidebar's "Model merging" lab button.
  const modelSelect = page.locator('button[aria-labelledby^="cloud-model-label"]');
  if (await modelSelect.isVisible().catch(() => false)) {
    await modelSelect.click();
    await page.getByRole("option").filter({ has: page.locator("strong", { hasText: new RegExp(`^${escapeRegExp(MODEL)}$`) }) }).click();
  }
  const modelField = page.getByLabel(/Model ID/i).first();
  if (await modelField.isVisible().catch(() => false)) {
    await modelField.fill(MODEL);
  }
  await shot(page, "settings-filled");
  await page.getByRole("button", { name: /Store securely/i }).first().click();
  await expect(page.locator(".provider-status").first()).toContainText(/in this browser|OS keychain/i, { timeout: 10_000 });
  await shot(page, "settings-key-stored");
  await expect(page.locator(".provider-connection")).toContainText("Cloud guide ready");
  await expect(page.locator(".provider-connection")).toContainText(new RegExp(escapeRegExp(MODEL), "i"));

  // Every job's model slot, through the three pickers under "Models".
  await pickSlot(page, "chat");
  await pickSlot(page, "generate");
  await pickSlot(page, "review");
  await shot(page, "settings-slots");
}

test("a lab opens, its lesson renders, and the guide answers with the model", async ({ page }) => {
  await visit(page, "/#/attention");
  await expect(page.getByRole("heading", { name: "Attention", exact: true })).toBeVisible();
  await expect(page.getByText(/After this lab, you can/)).toBeVisible();
  await shot(page, "lab-attention");

  await configureProvider(page);
  // Back to the lab and ask the guide something the lesson answers.
  await visit(page, "/#/attention");
  await openChat(page);
  const reply = await ask(page, "In one sentence, why divide the scores by 8?");
  await expect(reply).not.toContainText(RUNTIME_ERROR);
  await expect(reply).toContainText(/\b8\b|√64|square root|eight/i);
  await shot(page, "guide-answer");
});

test("web search is wired and returns a cited answer", async ({ page }) => {
  test.skip(!SEARCH_KEY, "E2E_SEARCH_KEY is not set — the search engine needs its own key");
  await visit(page, "/#/settings?tab=connection");
  const search = page.locator(".web-search-settings");
  await search.getByLabel(/Search engine/i).selectOption(process.env.E2E_SEARCH_ENGINE ?? "tavily");
  await search.getByLabel(/API key/i).fill(SEARCH_KEY);
  await search.getByRole("button", { name: "Save" }).click();
  await expect(search.getByRole("status")).toHaveText(/Saved/i, { timeout: 10_000 });

  await visit(page, "/#/attention");
  await openChat(page);
  await panel(page).getByRole("button", { name: "Web search" }).click();
  await expect(panel(page).getByRole("button", { name: "Web search" })).toHaveAttribute("aria-pressed", "true");
  const reply = await ask(
    page,
    "What is the attention mechanism? Search the web for one source and cite it.",
    150_000,
  );
  await expect(reply).not.toContainText(RUNTIME_ERROR);
  // Every `source` part renders as `a.chat-source` (SourceCard.tsx:27).
  await expect(page.locator(".chat-message--assistant .chat-source").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "web-search-cited");
});

test("the studio builds a course through the guide, the learner validates it, and it is installed", async ({ page }) => {
  test.setTimeout(105 * 60_000);
  await configureProvider(page);
  await visit(page, "/#/attention");
  await openChat(page);
  await panel(page).getByRole("tab", { name: "Studio" }).click();
  await expect(page.getByText(/No course is in progress/)).toBeVisible();
  await shot(page, "studio-empty");

  // A course is started by asking the guide, which calls `course_start` (course-studio-tools.ts:105).
  await panel(page).getByRole("tab", { name: "Threads" }).click();
  await ask(
    page,
    "请帮我生成一门中文课程，主题是高等数学中的导数：什么是导数、导数的几何意义、以及基本求导法则。" +
      "受众是学完高中数学、刚开始学微积分的大学生。大纲生成后先停下来给我看。",
    240_000,
  );
  await panel(page).getByRole("tab", { name: "Studio" }).click();
  const studio = page.locator(".studio-panel");
  await expect(studio).toBeVisible();
  await expect(studio.locator("[data-testid=studio-step-outline]")).toHaveAttribute("data-status", "done", { timeout: 240_000 });
  await expect(studio.getByRole("button", { name: "Confirm outline and start research" })).toBeEnabled();
  await shotStudio(page, "studio-outline");

  // Confirmation A starts research only. Lesson content stays untouched until the learner asks for
  // a specific section, so a long course can be produced and reviewed one section at a time.
  await studio.getByRole("button", { name: "Confirm outline and start research" }).click();
  const researchStatus = await waitForStep(page, "research", 15 * 60_000);
  await shotStudio(page, "studio-research");
  expect(researchStatus, 'step "research" did not finish cleanly').toBe("done");

  await studio.getByRole("button", { name: "Lessons" }).click();
  const firstSection = studio.getByTestId("section-1");
  await expect(firstSection).toBeVisible();
  await firstSection.getByLabel("Optional guidance for this section").fill(
    "用中文直观解释这一节，并加入一个与导数几何意义相关、步骤完整的例题。",
  );
  await firstSection.getByRole("button", { name: "Generate section" }).click();
  await expect(firstSection).toHaveAttribute("data-status", "done", { timeout: 15 * 60_000 });
  await expect(firstSection.locator("[data-done=true]")).toHaveCount(3);
  await shotStudio(page, "studio-section-1-generated");

  // "Generate all" is explicit and still calls exactly the same per-section writer.
  await studio.getByRole("button", { name: "Generate all remaining sections" }).click();
  const contentStatus = await waitForStep(page, "content", 25 * 60_000);
  await shotStudio(page, "studio-content");
  expect(contentStatus, 'step "content" did not finish cleanly').toBe("done");

  // Labs and the checkpoint are a separate phase, only started once the learner asks
  // for them. This keeps a long section-generation phase resumable and observable.
  await studio.getByRole("button", { name: "Finish course: build lab and checkpoint" }).click();
  for (const step of ["lab", "checkpoint"]) {
    const status = await waitForStep(page, step, 15 * 60_000);
    await shotStudio(page, `studio-${step}`);
    expect(status, `step "${step}" did not finish cleanly`).toBe("done");
  }

  // Confirmation point B is only reachable on a course that passes the full validator.
  const confirmB = studio.getByRole("button", { name: "Confirm and validate" });
  await expect(confirmB).toBeEnabled({ timeout: 60_000 });
  await shotStudio(page, "studio-all-steps-done");
  await confirmB.click();
  await expect(studio.getByText("Validated, ready to install.")).toBeVisible({ timeout: 60_000 });
  await shotStudio(page, "studio-validated");

  // Install from Settings → My courses; the button is enabled only for a validated package.
  await visit(page, "/#/settings?tab=courses");
  const install = page.getByRole("button", { name: "Install from studio" });
  await expect(install).toBeEnabled();
  await install.click();
  const rows = page.locator(".my-courses__row");
  await expect(rows).toHaveCount(1, { timeout: 30_000 });
  await expect(rows.first()).toContainText(/导数/);
  await expect(rows.first().locator("[data-course-status=validated]")).toHaveText(/Validated/i);
  await shot(page, "my-courses-installed");

  // Open the generated course with the same sidebar entry a learner uses, then prove the
  // generated lab actually mounted and its controls work inside the real double iframe.
  // `UserExplore` -> `CoursewareFrame` -> wrapper-created inner frame -> `#lab-root`.
  await visit(page, "/");
  const generated = page.locator(".module-link").filter({ hasText: /导数/ }).first();
  await expect(generated).toBeVisible({ timeout: 30_000 });
  await generated.click();
  await expect(page.locator(".user-lab")).toHaveAttribute("data-user-lab-status", "ready", {
    timeout: 90_000,
  });
  const outer = page.frameLocator('iframe[title="courseware-sandbox"]');
  const liveLab = outer.frameLocator("iframe");
  const labRoot = liveLab.locator("#lab-root");
  await expect(labRoot).toBeVisible({ timeout: 30_000 });
  await expect(labRoot).not.toHaveText(/^$/);
  const control = labRoot
    .locator(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
        '[role="button"]:not([aria-disabled="true"]), [role="slider"]',
    )
    .first();
  await expect(control).toBeVisible({ timeout: 30_000 });
  const before = await labRoot.innerHTML();
  const controlKind = await control.evaluate((element) => {
    if (element instanceof HTMLInputElement) return `input:${element.type}`;
    if (element instanceof HTMLSelectElement) return "select";
    return element.tagName.toLowerCase();
  });
  if (controlKind === "input:range") {
    await control.focus();
    await control.press("ArrowRight");
  } else if (controlKind === "input:checkbox" || controlKind === "input:radio") {
    await control.check();
  } else if (controlKind === "input") {
    await control.fill("2");
  } else if (controlKind === "select") {
    const options = await control.locator("option").count();
    if (options > 1) await control.selectOption({ index: 1 });
    else await control.click();
  } else {
    await control.click();
  }
  await expect
    .poll(async () => labRoot.innerHTML(), { message: "the live lab control changed nothing", timeout: 15_000 })
    .not.toBe(before);
  await page.locator(".explore-scroll").scrollIntoViewIfNeeded();
  await shot(page, "installed-course-live-lab");
});

test("a built-in course still renders after everything above", async ({ page }) => {
  await visit(page, "/#/attention");
  await expect(page.getByRole("heading", { name: "Attention", exact: true })).toBeVisible();
  await expect(page.getByText(/After this lab, you can/)).toBeVisible();
  // The interactive lab area: `.explore-scroll[data-module=attention]` (ModuleWorkspace.tsx:377)
  // hosting the attention scope's example group (attention/Explore.tsx:295).
  const lab = page.locator('.explore-scroll[data-module="attention"]');
  await expect(lab).toBeVisible();
  await expect(lab.getByRole("group", { name: "Example inputs" })).toBeVisible();
  await shot(page, "builtin-lab-after-everything");
});
