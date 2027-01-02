import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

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

/** The studio flow makes 21 real section calls plus outline, research, lab and checkpoint. */
const STUDIO_FLOW_TIMEOUT = 75 * 60_000;
const ASK_TIMEOUT = 8 * 60_000;
const OUTLINE_WAIT = 2 * 60_000;
const RESEARCH_TIMEOUT = 10 * 60_000;
const SECTION_TIMEOUT = 8 * 60_000;
const LAB_TIMEOUT = 8 * 60_000;
const CHECKPOINT_TIMEOUT = 8 * 60_000;
const START_TIMEOUT = 30_000;

let shotIndex = 0;
let currentStage = "setup";
let consoleLines: string[] = [];

/** Never let a provider key reach a log, a diagnostic file or an uploaded artifact. */
function redact(text: string): string {
  let out = text;
  for (const secret of [API_KEY, SEARCH_KEY]) {
    if (secret) out = out.split(secret).join("***");
  }
  return out;
}

/** One line per milestone in the test log, with the current stage kept for failure diagnostics. */
function stage(message: string) {
  currentStage = message;
  console.log(`[e2e] ${new Date().toISOString()} ${redact(message)}`);
}

/** `e2e-output/NN-name.png`; the counter advances per call so two shots never share a file. */
const shot = async (page: Page, name: string) => {
  shotIndex += 1;
  const file = `e2e-output/${String(shotIndex).padStart(2, "0")}-${name}.png`;
  await mkdir("e2e-output", { recursive: true });
  await page.screenshot({ path: file, fullPage: false, timeout: 30_000 });
  console.log(`[e2e] screenshot ${file} (${redact(currentStage)})`);
};

/** A studio screenshot with the five-step tracker scrolled into view, so the status is visible. */
const shotStudio = async (page: Page, name: string) => {
  await panel(page).locator(".studio-steps").scrollIntoViewIfNeeded({ timeout: 15_000 });
  await shot(page, name);
};

const panel = (page: Page) => page.locator("aside.chat-panel[aria-label=Chat]");
const composer = (page: Page) => panel(page).getByRole("textbox", { name: "Message" });
const studioPanel = (page: Page) => page.locator(".studio-panel");
const tourDialog = (page: Page) => page.getByRole("dialog").filter({ hasText: /Welcome to Discover AI/i });

/** The route's own landmark; the default home view renders first on a direct deep link. */
function readyLocator(page: Page, path: string): Locator {
  if (path.startsWith("/#/settings")) return page.locator("main.settings-screen");
  if (path.startsWith("/#/connections")) return page.locator("main.connections-screen");
  if (path === "/" || path === "") return page.locator("main.home-screen");
  return page.locator("main.module-workspace");
}

/**
 * Navigate like a first-time learner and clear the welcome tour the same way they would. The
 * tour mounts after the first route effect and covers the app with an inert overlay, so a slow
 * bootstrap must never let a click race it: wait for the route content, then give the tour a
 * bounded window to appear before dismissing it.
 */
async function visit(page: Page, path: string) {
  stage(`visit ${path}`);
  await page.goto(path);
  const ready = readyLocator(page, path);
  await expect(ready, `Route content for ${path} did not render`).toBeVisible({ timeout: 30_000 });
  const tour = tourDialog(page);
  if (await tour.isVisible().catch(() => false)) {
    stage(`dismiss welcome tour on ${path}`);
    await tour.getByRole("button", { name: "Skip tour" }).click();
    await expect(tour).toBeHidden({ timeout: 10_000 });
  }
  await expect(ready, `Route content for ${path} disappeared after dismissing the tour`).toBeVisible();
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
  stage("open chat panel");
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
  stage(`ask the guide: ${text.slice(0, 60)}${text.length > 60 ? "…" : ""}`);
  const before = await page.locator(".chat-message--assistant").count();
  await composer(page).fill(text);
  await composer(page).press("Enter");
  const reply = page.locator(".chat-message--assistant").nth(before);
  await expect(reply).toBeVisible({ timeout });
  await expect(reply).toContainText(/[\p{L}]{4,}/u, { timeout });
  await expect(page.locator("button[aria-label=Stop]")).toHaveCount(0, { timeout });
  stage("the guide finished replying");
  return reply;
}

/** Waits for a studio step to leave `idle` (bounded) and then to leave `running` (bounded). */
async function waitForStep(page: Page, step: string, timeout: number, startTimeout = START_TIMEOUT) {
  const item = panel(page).locator(`[data-testid=studio-step-${step}]`);
  await expect(item, `step "${step}" never started`).not.toHaveAttribute("data-status", "idle", { timeout: startTimeout });
  await expect(item, `step "${step}" did not finish`).not.toHaveAttribute("data-status", "running", { timeout });
  return (await item.getAttribute("data-status")) ?? "missing";
}

/** Waits for one lesson heading row to finish, failing fast when it parks in error. */
async function waitForSectionDone(page: Page, index: number, timeout: number) {
  const section = studioPanel(page).getByTestId(`section-${index}`);
  let status = "";
  await expect
    .poll(async () => {
      status = (await section.getAttribute("data-status")) ?? "missing";
      return status;
    }, { message: `section ${index} never started`, timeout: START_TIMEOUT, intervals: [250, 500, 1_000] })
    .toMatch(/^(running|done|error)$/);
  if (status !== "done") {
    await expect
      .poll(async () => {
        status = (await section.getAttribute("data-status")) ?? "missing";
        return status;
      }, { message: `section ${index} did not finish`, timeout, intervals: [1_000, 2_000, 5_000] })
      .toMatch(/^(done|error)$/);
  }
  if (status !== "done") {
    const text = await section.innerText().catch(() => "");
    throw new Error(`section ${index} finished as ${status}: ${redact(text).slice(0, 600)}`);
  }
}

/** Generates one lesson heading through its own row, logging and screenshotting before and after. */
async function generateSectionWithEvidence(page: Page, index: number, guidance?: string) {
  const studio = studioPanel(page);
  const section = studio.getByTestId(`section-${index}`);
  await expect(section).toBeVisible({ timeout: START_TIMEOUT });
  const heading = (await section.locator("strong").first().innerText().catch(() => `section ${index}`)).trim();
  if (guidance !== undefined) {
    await section.getByLabel("Optional guidance for this section").fill(guidance);
    stage(`section ${index} "${heading}": learner guidance saved`);
  }
  const before = (await section.getAttribute("data-status")) ?? "missing";
  stage(`section ${index} "${heading}": before generation (status=${before})`);
  await shotStudio(page, `section-${index}-before`);
  await section.getByRole("button", { name: /Generate section|Retry section/ }).click();
  stage(`section ${index} "${heading}": generation started`);
  await waitForSectionDone(page, index, SECTION_TIMEOUT);
  await expect(section.locator("[data-done=true]")).toHaveCount(3, { timeout: START_TIMEOUT });
  stage(`section ${index} "${heading}": after generation (status=done, 3 reading modes)`);
  await shotStudio(page, `section-${index}-generated`);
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
  stage(`slot ${slot}: waiting for live discovery of ${value}`);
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
  stage(`slot ${slot}: selected live-discovered ${value}`);
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test.describe.configure({ mode: "serial" });

// The app's own progress lines (the studio's step log, page errors) belong in the test log so a
// failed run can be read without a trace.
test.beforeEach(async ({ page }) => {
  currentStage = "setup";
  consoleLines = [];
  const remember = (line: string) => {
    consoleLines.push(redact(line));
    if (consoleLines.length > 500) consoleLines.shift();
  };
  page.on("console", (message) => {
    remember(`[console:${message.type()}] ${message.text()}`);
    if (message.type() === "error" || /^\[studio\]/.test(message.text())) {
      console.log(`[page] ${redact(message.text())}`);
    }
  });
  page.on("pageerror", (error) => {
    const line = `[pageerror] ${String(error)}`;
    remember(line);
    console.log(redact(line).slice(0, 300));
  });
  // A late welcome tour must never block an action indefinitely: if it appears while a click
  // is waiting for actionability, dismiss it the same way a learner does.
  await page.addLocatorHandler(tourDialog(page), async () => {
    stage("welcome tour appeared late; dismissing it");
    await page.evaluate(() => {
      const skip = document.querySelector<HTMLElement>(".onboarding__skip");
      if (skip) skip.click();
    }).catch(() => undefined);
  });
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status === "passed" || testInfo.status === "skipped") return;
  const slug = currentStage.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "unknown";
  let url = "";
  let title = "";
  let bodyText = "";
  let html = "";
  let steps: Record<string, string> = {};
  let sections: Record<string, string> = {};
  try { url = page.url(); } catch { /* page already closed */ }
  try { title = await page.title(); } catch { /* page already closed */ }
  try { bodyText = await page.locator("body").innerText({ timeout: 5_000 }); } catch { /* page already closed */ }
  try { html = await page.content(); } catch { /* page already closed */ }
  try {
    steps = await page.locator("[data-testid^=studio-step-]").evaluateAll((nodes) =>
      Object.fromEntries(nodes.map((node) => [node.getAttribute("data-testid") ?? "", node.getAttribute("data-status") ?? ""])),
    );
  } catch { /* studio not mounted */ }
  try {
    sections = await page.locator("[data-testid^=section-]").evaluateAll((nodes) =>
      Object.fromEntries(nodes.map((node) => [node.getAttribute("data-testid") ?? "", node.getAttribute("data-status") ?? ""])),
    );
  } catch { /* lessons surface not mounted */ }

  await mkdir("e2e-output", { recursive: true }).catch(() => undefined);
  const diagnostics = {
    test: testInfo.title,
    status: testInfo.status,
    currentStage,
    url: redact(url),
    title: redact(title),
    studioSteps: steps,
    lessonSections: sections,
    console: consoleLines,
    pageText: redact(bodyText).slice(0, 30_000),
    pageHtml: redact(html).slice(0, 250_000),
  };
  const jsonPath = `e2e-output/failure-${slug}.json`;
  await writeFile(jsonPath, `${JSON.stringify(diagnostics, null, 2)}\n`).catch(() => undefined);
  let pngPath = "";
  try {
    shotIndex += 1;
    pngPath = `e2e-output/failure-${String(shotIndex).padStart(2, "0")}-${slug}.png`;
    await page.screenshot({ path: pngPath, fullPage: false, timeout: 15_000 });
  } catch { /* page already closed */ }
  await testInfo.attach("failure-diagnostics", { path: jsonPath, contentType: "application/json" }).catch(() => undefined);
  if (pngPath) await testInfo.attach("failure-screenshot", { path: pngPath, contentType: "image/png" }).catch(() => undefined);
  console.log(`[e2e][failure] stage="${redact(currentStage)}" status=${testInfo.status} url=${redact(url)} title="${redact(title)}"`);
  console.log(`[e2e][failure] diagnostics=${jsonPath}${pngPath ? ` screenshot=${pngPath}` : ""}`);
  for (const line of consoleLines.slice(-40)) console.log(`[e2e][failure-console] ${line}`);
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
  stage(`configureProvider: open connection settings for ${PROVIDER}/${MODEL} (key supplied: ${API_KEY ? "yes" : "no"})`);
  await visit(page, "/#/settings?tab=connection");
  stage(`configureProvider: choose provider ${PROVIDER}`);
  await page.locator('button[aria-labelledby^="cloud-provider-label"]').click();
  await page.getByRole("option", { name: new RegExp(`^${escapeRegExp(PROVIDER)}`, "i") }).click();
  stage("configureProvider: fill API key (value is never logged)");
  await page.getByLabel(/API key/i).first().fill(API_KEY);
  // Vendors with curated models show a Model select; one without shows a free-text Model ID.
  // Either way the form refuses to store until a model is chosen, so pick it before "Store securely".
  // The Model trigger is labelled by `#cloud-model-label`; a name match would also hit the
  // sidebar's "Model merging" lab button.
  const modelSelect = page.locator('button[aria-labelledby^="cloud-model-label"]');
  const modelField = page.getByLabel(/Model ID/i).first();
  await expect(modelSelect.or(modelField).first(), "No model control rendered for the selected provider").toBeVisible({ timeout: 10_000 });
  if (await modelSelect.isVisible().catch(() => false)) {
    stage(`configureProvider: choose catalog model ${MODEL}`);
    await modelSelect.click();
    await page.getByRole("option").filter({ has: page.locator("strong", { hasText: new RegExp(`^${escapeRegExp(MODEL)}$`) }) }).click();
  } else {
    stage(`configureProvider: enter model ID ${MODEL}`);
    await modelField.fill(MODEL);
  }
  await shot(page, "settings-filled");
  stage("configureProvider: store the key securely");
  await page.getByRole("button", { name: /Store securely/i }).first().click();
  await expect(page.locator(".provider-status").first()).toContainText(/in this browser|OS keychain/i, { timeout: 10_000 });
  await shot(page, "settings-key-stored");
  await expect(page.locator(".provider-connection")).toContainText("Cloud guide ready");
  await expect(page.locator(".provider-connection")).toContainText(new RegExp(escapeRegExp(MODEL), "i"));
  stage("configureProvider: discover live models for chat, generate and review slots");
  await pickSlot(page, "chat");
  await pickSlot(page, "generate");
  await pickSlot(page, "review");
  await shot(page, "settings-slots");
  stage(`configureProvider: ready with live-discovered ${PROVIDER}/${MODEL} in all three slots`);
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
  stage("configure web search");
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
  test.setTimeout(STUDIO_FLOW_TIMEOUT);
  await configureProvider(page);
  await visit(page, "/#/attention");
  await openChat(page);
  stage("studio: open the empty Studio tab");
  await panel(page).getByRole("tab", { name: "Studio" }).click();
  await expect(page.getByText(/No course is in progress/)).toBeVisible();
  await shot(page, "studio-empty");

  // A course is started by asking the guide, which calls `course_start` (course-studio-tools.ts:105).
  stage("studio: ask the guide to start the Chinese derivatives course and stop at the outline");
  await panel(page).getByRole("tab", { name: "Threads" }).click();
  const reply = await ask(
    page,
    "请帮我生成一门中文课程，主题是高等数学中的导数：什么是导数、导数的几何意义、以及基本求导法则。" +
      "受众是学完高中数学、刚开始学微积分的大学生。大纲生成后先停下来给我看。",
    ASK_TIMEOUT,
  );
  await expect(reply).not.toContainText(RUNTIME_ERROR);

  stage("studio: verify the outline step is done");
  await panel(page).getByRole("tab", { name: "Studio" }).click();
  const studio = studioPanel(page);
  await expect(studio).toBeVisible();
  await expect(studio.locator("[data-testid=studio-step-outline]")).toHaveAttribute("data-status", "done", { timeout: OUTLINE_WAIT });
  await expect(studio.getByRole("button", { name: "Confirm outline and start research" })).toBeEnabled({ timeout: START_TIMEOUT });
  await shotStudio(page, "studio-outline");
  stage("studio: outline done and screenshotted");

  // Confirmation A starts research only. Lesson content stays untouched until the learner asks for
  // a specific section, so a long course can be produced and reviewed one section at a time.
  stage("studio: confirm outline and start research");
  await studio.getByRole("button", { name: "Confirm outline and start research" }).click();
  const researchStatus = await waitForStep(page, "research", RESEARCH_TIMEOUT);
  await shotStudio(page, "studio-research");
  expect(researchStatus, 'step "research" did not finish cleanly').toBe("done");
  stage("studio: research done");

  stage("studio: open the Lessons surface");
  await studio.getByRole("button", { name: "Lessons" }).click();
  const firstSection = studio.getByTestId("section-1");
  await expect(firstSection).toBeVisible();

  stage("studio: generate section 1 with learner guidance");
  await generateSectionWithEvidence(
    page,
    1,
    "用中文直观解释这一节，并加入一个与导数几何意义相关、步骤完整的例题。",
  );

  // Every remaining heading is generated through its own row, so the acceptance run proves the
  // course is built section by section rather than in one whole-course request.
  for (let index = 2; index <= 7; index += 1) {
    stage(`studio: generate remaining section ${index}/7`);
    await generateSectionWithEvidence(page, index);
  }
  await expect(studio.locator("[data-testid=studio-step-content]")).toHaveAttribute("data-status", "done", { timeout: START_TIMEOUT });
  await shotStudio(page, "studio-content");
  stage("studio: all seven lesson sections generated one by one");

  // Labs and the checkpoint are a separate phase, only started once the learner asks
  // for them. This keeps a long section-generation phase resumable and observable.
  stage("studio: build lab and checkpoint");
  const finish = studio.getByRole("button", { name: "Finish course: build lab and checkpoint" });
  await expect(finish).toBeEnabled({ timeout: START_TIMEOUT });
  await finish.click();
  for (const [step, timeout] of [["lab", LAB_TIMEOUT], ["checkpoint", CHECKPOINT_TIMEOUT]] as const) {
    stage(`studio: waiting for ${step} step`);
    const status = await waitForStep(page, step, timeout);
    await shotStudio(page, `studio-${step}`);
    expect(status, `step "${step}" did not finish cleanly`).toBe("done");
    stage(`studio: ${step} step done`);
  }

  // Confirmation point B is only reachable on a course that passes the full validator.
  stage("studio: confirm and validate");
  const confirmB = studio.getByRole("button", { name: "Confirm and validate" });
  await expect(confirmB).toBeEnabled({ timeout: 60_000 });
  await shotStudio(page, "studio-all-steps-done");
  await confirmB.click();
  await expect(studio.getByText("Validated, ready to install.")).toBeVisible({ timeout: 60_000 });
  await shotStudio(page, "studio-validated");
  stage("studio: validation confirmed");

  // Install from Settings → My courses; the button is enabled only for a validated package.
  stage("studio: install the validated course from Settings → My courses");
  await visit(page, "/#/settings?tab=courses");
  const install = page.getByRole("button", { name: "Install from studio" });
  await expect(install).toBeEnabled({ timeout: START_TIMEOUT });
  await install.click();
  const rows = page.locator(".my-courses__row");
  await expect(rows).toHaveCount(1, { timeout: START_TIMEOUT });
  await expect(rows.first()).toContainText(/导数/);
  await expect(rows.first().locator("[data-course-status=validated]")).toHaveText(/Validated/i);
  await shot(page, "my-courses-installed");
  stage("studio: course installed");

  // Open the generated course with the same sidebar entry a learner uses, then prove the
  // generated lab actually mounted and its controls work inside the real double iframe.
  // `UserExplore` -> `CoursewareFrame` -> wrapper-created inner frame -> `#lab-root`.
  stage("studio: open the installed course and interact with its live lab");
  await visit(page, "/");
  const generated = page.locator(".module-link").filter({ hasText: /导数/ }).first();
  await expect(generated).toBeVisible({ timeout: START_TIMEOUT });
  await generated.click();
  await expect(page.locator(".user-lab")).toHaveAttribute("data-user-lab-status", "ready", {
    timeout: 90_000,
  });
  const outer = page.frameLocator('iframe[title="courseware-sandbox"]');
  const liveLab = outer.frameLocator("iframe");
  const labRoot = liveLab.locator("#lab-root");
  await expect(labRoot).toBeVisible({ timeout: START_TIMEOUT });
  await expect(labRoot).not.toHaveText(/^$/);
  const control = labRoot
    .locator(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
        '[role="button"]:not([aria-disabled="true"]), [role="slider"]',
    )
    .first();
  await expect(control).toBeVisible({ timeout: START_TIMEOUT });
  const before = await labRoot.innerHTML();
  const controlKind = await control.evaluate((element) => {
    if (element instanceof HTMLInputElement) return `input:${element.type}`;
    if (element instanceof HTMLSelectElement) return "select";
    return element.tagName.toLowerCase();
  });
  stage(`studio: live lab control is ${controlKind}`);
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
  stage("studio: live lab interaction changed the rendered lab");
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
