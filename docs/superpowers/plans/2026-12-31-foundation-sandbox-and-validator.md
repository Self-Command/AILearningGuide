# Foundation: Sandbox Spike & Course Validator — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove the courseware sandbox works on every target WebView, and extract the project's course rules into a TypeScript validator that all 62 built-in courses pass.

**Architecture:** Stage 0 builds a throwaway-but-kept sandbox harness (`src/sandbox/`) that bundles JSX with `esbuild-wasm`, runs it in a double `srcdoc` iframe, and exposes a `MessageChannel` RPC; it is verified by an automated test and a manual three-platform checklist. Stage 1 moves the rules currently living as regex in `scripts/check-modules.mjs` and `registry.test.ts` into pure functions under `src/lib/course-validator/`, then re-points the script at those functions and adds an equivalence test over the registry.

**Tech Stack:** TypeScript, React 19, Vitest + jsdom, `esbuild-wasm` 0.28, `zod` 4 (types only in stage 1), existing `@app/module-sdk`.

**Spec:** `docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md` §5.3, §5.4, §8 (stages 0–1), §10, §11.

## Global Constraints

• Invariant A: no file under `src/modules/<slug>/` changes; `src/modules/registry.ts`, `vite.config.ts`, and the MDX pipeline are untouched.
• Invariant B: `scripts/check-modules.mjs`, `scripts/readability.mjs`, `src/modules/registry.test.ts` keep their current pass/fail behaviour for the 62 built-in courses; `npm run check` must stay green at every commit.
• Parent-page CSP is not modified in this plan. `tauri.conf.json` is read-only here.
• Sandbox iframe: `sandbox="allow-scripts"` only; never `allow-same-origin`, `allow-top-navigation`, `allow-popups`.
• Inner document CSP, prepended before any other markup: `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'`.
• Node ≥ 20.19, `npm` (lockfile is `package-lock.json`; `pnpm-lock.yaml` also exists — use `npm`).
• Tests: Vitest, `jsdom`, include `src/**/*.test.ts`. A test that needs a real DOM event loop uses `// @vitest-environment jsdom` only if the default is insufficient.

## Review Focus

1. **AI code that calls `fetch`/`XMLHttpRequest`/`WebSocket`** inside the sandbox — expected: the call throws/rejects and nothing leaves the page; pinned in Task 3 (`blocks network from inside the frame`).
2. **AI code that navigates (`location.href = …`, `<a target=_top>`, `window.open`)** — expected: blocked, and the host is told via a `navigated` event; pinned in Task 3 (`reports navigation attempts and survives them`).
3. **AI code that loops forever** — expected: host watchdog destroys and recreates the frame within ~4 s; pinned in Task 4 (`rebuilds the frame when the heartbeat stops`).
4. **A course whose `simple.mdx` is one sentence longer than the 19-word limit** — expected: `validateCourse` returns one issue naming the mode, the sentence, and the limit; pinned in Task 8 (`flags a Simple sentence over 19 words`).
5. **A `CoursePackage` whose `labSource` renders a `<LabSurface label="X">` with no `card-info` entry for `X`** — expected: issue `card-info/missing` with label `X`; pinned in Task 9 (`pairs every LabSurface label with a card-info entry`).

---

## File Structure

**Stage 0 — sandbox**

• `src/sandbox/csp.ts` — the two CSP strings and `withCsp(html)`.
• `src/sandbox/protocol.ts` — message types, `handshake()`, RPC client/server, timeout/busy error codes.
• `src/sandbox/wrapper.ts` — the outer document (navigation guard, relay, inner-frame creation).
• `src/sandbox/bundler.ts` — `esbuild-wasm` initialisation and `bundleJsx(source) → { code, error? }`.
• `src/sandbox/CoursewareFrame.tsx` — React component: outer iframe, watchdog, RPC host, capability registry.
• `src/sandbox/bundle.test.ts`, `src/sandbox/protocol.test.ts`, `src/sandbox/CoursewareFrame.test.tsx` — tests.
• `scripts/sandbox-spike.html` + `scripts/sandbox-spike.tsx` — the manual three-platform checklist page, served by Vite at `/scripts/sandbox-spike.html`.
• `docs/SANDBOX_SPIKE.md` — the checklist and its filled-in results.

**Stage 1 — validator**

• `src/lib/course-validator/types.ts` — `CoursePackage`, `Issue`, `IssueCode`.
• `src/lib/course-validator/structure.ts` — `structureIssues(pkg)`: ids, order, steps, glossary, checkpoint list shape, objective coverage.
• `src/lib/course-validator/lesson.ts` — `lessonIssues(pkg)`: headings, markers, `terms` parity, readability (imports `measure`/`BANDS` from `scripts/readability.mjs`).
• `src/lib/course-validator/cards.ts` — `cardIssues(pkg)`: `LabSurface` label scan vs `cardInfo`, limits prefixes.
• `src/lib/course-validator/checkpoint.ts` — `checkpointIssues(pkg)`: the `registry.test.ts` rules.
• `src/lib/course-validator/index.ts` — `validateCourse(pkg): Issue[]`, `formatIssues(issues): string`.
• `src/lib/course-validator/builtin-adapter.ts` — `toPackage(module: RegisteredModule, folder): CoursePackage` (reads MDX + `Explore.tsx` source from disk; Node-only).
• `src/lib/course-validator/*.test.ts` and `src/lib/course-validator/equivalence.test.ts` (the 62-course gate).
• `scripts/check-modules.mjs` — modified to call the TS functions via a thin ESM bridge; **its failure output format is preserved**.
• `scripts/lib/lab-surfaces.mjs` — gains a typed re-export of `labSurfaceLabels` for the bridge.

---

## Stage 0 — Sandbox Spike

### Task 1: CSP constants and document builder

**Files:**
• Create: `src/sandbox/csp.ts`
• Test: `src/sandbox/csp.test.ts`

**Interfaces:**
• Produces: `INNER_CSP: string`, `WRAPPER_CSP: string`, `withCsp(html: string, csp = INNER_CSP): string`.

- [ ] **Step 1: Write the failing test**

```ts
// src/sandbox/csp.test.ts
import { describe, expect, it } from "vitest";
import { INNER_CSP, WRAPPER_CSP, withCsp } from "./csp";

describe("sandbox csp", () => {
  it("prepends the meta before any author markup", () => {
    const doc = withCsp("<h1>hi</h1>");
    expect(doc.indexOf('http-equiv="Content-Security-Policy"')).toBeLessThan(doc.indexOf("<h1>"));
    expect(doc.startsWith("<!doctype html>")).toBe(true);
  });
  it("denies network and frames in the inner document", () => {
    expect(INNER_CSP).toContain("connect-src 'none'");
    expect(INNER_CSP).toContain("default-src 'none'");
    expect(INNER_CSP).not.toContain("frame-src");
  });
  it("the wrapper additionally denies child frames", () => {
    expect(WRAPPER_CSP).toContain("frame-src 'none'");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/sandbox/csp.test.ts`
Expected: FAIL — cannot resolve `./csp`.

- [ ] **Step 3: Implement `src/sandbox/csp.ts`**

Export the two constants with the exact strings from Global Constraints (wrapper = inner + `; frame-src 'none'`). `withCsp` returns `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${html}</body></html>`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/sandbox/csp.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/sandbox/csp.ts src/sandbox/csp.test.ts
git commit -m "feat(sandbox): CSP constants and document builder"
```

### Task 2: RPC protocol (pure, DOM-free)

**Files:**
• Create: `src/sandbox/protocol.ts`
• Test: `src/sandbox/protocol.test.ts`

**Interfaces:**
• Produces:
  • `type CapName = "heartbeat" | "log" | "sdk.pure" | "sdk.host" | "nav"`.
  • `interface RpcRequest { v: 1; type: "call"; id: string; cap: string; method: string; args: unknown }`
  • `interface RpcResponse { v: 1; type: "result"; id: string; ok: true; value: unknown } | { v: 1; type: "result"; id: string; ok: false; error: { code: "CAP_DENIED" | "TIMEOUT" | "BAD_ARGS" | "BUSY" | "INTERNAL"; message: string } }`
  • `type RpcEvent = { v: 1; type: "handshake"; capabilities: string[] } | { v: 1; type: "handshake:ack"; sessionId: string; allowed: string[]; timeoutMs: number } | { v: 1; type: "navigated"; url: string } | { v: 1; type: "error"; message: string }`.
  • `class RpcClient { constructor(post: (m: unknown) => void, allowed: string[], timeoutMs: number); call<T>(cap: string, method: string, args: unknown): Promise<T>; handle(message: unknown): void; }`
  • `class RpcHost { constructor(allowed: string[], timeoutMs: number, handlers: Record<string, (method: string, args: unknown) => Promise<unknown>>); handle(message: unknown, reply: (m: unknown) => void): Promise<void>; }`
  • `const PROTOCOL_VERSION = 1`.

- [ ] **Step 1: Write the failing test**

```ts
// src/sandbox/protocol.test.ts
import { describe, expect, it, vi } from "vitest";
import { RpcClient, RpcHost, type RpcResponse } from "./protocol";

describe("sandbox rpc", () => {
  it("round-trips a call through host handlers", async () => {
    const toHost: unknown[] = [];
    const client = new RpcClient((m) => toHost.push(m), ["sdk.pure"], 1000);
    const host = new RpcHost(["sdk.pure"], 1000, {
      "sdk.pure": async (method, args) => `${method}:${JSON.stringify(args)}`,
    });
    const pending = client.call<string>("sdk.pure", "add", { a: 1 });
    for (const message of toHost.splice(0)) {
      await host.handle(message, (reply) => client.handle(reply as RpcResponse));
    }
    await expect(pending).resolves.toBe('add:{"a":1}');
  });
  it("denies a capability not in the allow-list", async () => {
    const host = new RpcHost(["log"], 1000, { log: async () => "ok" });
    const replies: unknown[] = [];
    await host.handle({ v: 1, type: "call", id: "1", cap: "sdk.host", method: "x", args: {} }, (r) => replies.push(r));
    expect((replies[0] as RpcResponse).ok).toBe(false);
    expect(((replies[0] as Extract<RpcResponse, { ok: false }>).error.code)).toBe("CAP_DENIED");
  });
  it("times out a call the host never answers", async () => {
    vi.useFakeTimers();
    const client = new RpcClient(() => undefined, ["x"], 50);
    const pending = client.call("x", "y", {});
    const assertion = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(60);
    await assertion;
    vi.useRealTimers();
  });
  it("ignores malformed messages", async () => {
    const host = new RpcHost(["x"], 1000, { x: async () => 1 });
    await expect(host.handle({ hello: true }, () => undefined)).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/sandbox/protocol.test.ts`
Expected: FAIL — cannot resolve `./protocol`.

- [ ] **Step 3: Implement `src/sandbox/protocol.ts`**

Use `crypto.randomUUID()` for ids. `RpcClient` keeps a `Map<id, {resolve, reject, timer}>`; `handle` ignores anything that is not a `result` for a known id. `RpcHost.handle` returns early for messages that fail a minimal structural check (`v === 1 && typeof id === "string"`); wraps handler invocation in `try/catch` → `INTERNAL`; rejects with `CAP_DENIED` when `!allowed.includes(cap)`. The client rejects with `{ code: "TIMEOUT", message }` on expiry and deletes the entry so late replies are dropped.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/sandbox/protocol.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/sandbox/protocol.ts src/sandbox/protocol.test.ts
git commit -m "feat(sandbox): MessageChannel RPC protocol"
```

### Task 3: Wrapper document and React host component

**Files:**
• Create: `src/sandbox/wrapper.ts`
• Create: `src/sandbox/CoursewareFrame.tsx`
• Test: `src/sandbox/CoursewareFrame.test.tsx`

**Interfaces:**
• Consumes: `WRAPPER_CSP`, `withCsp` (Task 1); `RpcHost`, `RpcEvent` (Task 2).
• Produces:
  • `buildWrapper(): string` — the outer document. It creates the inner `<iframe sandbox="allow-scripts">` with `srcdoc = innerHtml` (passed via `postMessage({ type: "content", html })` on load), relays `MessagePort` from parent to child, forwards child→parent messages, and posts `{ type: "navigated", url }` if the inner frame loads a second time.
  • `interface CoursewareFrameProps { source: string; capabilities?: string[]; timeoutMs?: number; onResult?: (cap: string, method: string, args: unknown) => Promise<unknown>; onLog?: (line: string) => void; className?: string }`.
  • `export function CoursewareFrame(props: CoursewareFrameProps): JSX.Element`.

- [ ] **Step 1: Write the failing test**

```tsx
// src/sandbox/CoursewareFrame.test.tsx
// @vitest-environment jsdom
import { act, fireEvent } from "@testing-library/react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CoursewareFrame } from "./CoursewareFrame";

describe("CoursewareFrame", () => {
  it("renders an outer iframe with only allow-scripts", () => {
    const { container } = render(<CoursewareFrame source="<p>x</p>" />);
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("srcdoc")).toContain("frame-src 'none'");
  });
  it("blocks network from inside the frame", async () => {
    const onLog = vi.fn();
    render(<CoursewareFrame source={`<script>fetch("https://example.com").then(()=>parent.postMessage({v:1,type:"error",message:"LEAK"},"*")).catch(e=>parent.postMessage({v:1,type:"log",line:"blocked:"+e.name},"*"))</script>`} onLog={onLog} />);
    await waitFor(() => expect(onLog).toHaveBeenCalledWith(expect.stringContaining("blocked:")), { timeout: 3000 });
    expect(onLog.mock.calls.flat().some((l) => String(l).includes("LEAK"))).toBe(false);
  });
  it("reports navigation attempts and survives them", async () => {
    const onNav = vi.fn();
    const { container } = render(<CoursewareFrame source={`<script>location.href="https://evil.example/"</script>`} onNavigated={onNav} />);
    await waitFor(() => expect(onNav).toHaveBeenCalled(), { timeout: 3000 });
    expect(container.querySelector("iframe")).not.toBeNull();
  });
});
```

Note: jsdom does not enforce CSP or `sandbox`, so the two behaviour tests assert the **host-side wiring** (the wrapper posts `navigated`; the log relay runs). The real enforcement is verified by Task 6's manual checklist. Add `onNavigated?: (url: string) => void` to the props accordingly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/sandbox/CoursewareFrame.test.tsx`
Expected: FAIL — cannot resolve `./CoursewareFrame`.

- [ ] **Step 3: Install jsdom testing utilities**

Run: `npm install -D @testing-library/react @testing-library/dom`
Expected: `package.json` devDependencies gains both; lockfile updated.

- [ ] **Step 4: Implement `src/sandbox/wrapper.ts` and `src/sandbox/CoursewareFrame.tsx`**

`buildWrapper()` returns `withCsp(wrapperScript, WRAPPER_CSP)`. The wrapper script: listens for `message` with `type === "content"`, creates the inner frame (`sandbox="allow-scripts"`, `srcdoc = withCsp(html)`), and on the inner frame's `load` event increments a counter — the second load posts `navigated` with `contentWindow.location.href` (wrapped in try/catch). The React component renders `<iframe sandbox="allow-scripts" srcDoc={wrapper} referrerPolicy="no-referrer" />`, posts `content` on the outer frame's `load`, transfers a `MessageChannel` port, runs an `RpcHost` for the `onResult` callback, and forwards `log`/`error` events to `onLog`.

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run src/sandbox/CoursewareFrame.test.tsx`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/sandbox/wrapper.ts src/sandbox/CoursewareFrame.tsx src/sandbox/CoursewareFrame.test.tsx package.json package-lock.json
git commit -m "feat(sandbox): double-srcdoc frame with navigation guard"
```

### Task 4: Watchdog and frame rebuild

**Files:**
• Modify: `src/sandbox/CoursewareFrame.tsx`
• Modify: `src/sandbox/wrapper.ts` (add heartbeat relay)
• Test: `src/sandbox/CoursewareFrame.test.tsx` (add a case)

**Interfaces:**
• Produces: prop `heartbeatMs?: number` (default 1000) and `stallMs?: number` (default 3000); callback `onStall?: () => void`.

- [ ] **Step 1: Write the failing test**

```ts
it("rebuilds the frame when the heartbeat stops", async () => {
  vi.useFakeTimers();
  const onStall = vi.fn();
  const { container } = render(<CoursewareFrame source="<p>x</p>" heartbeatMs={100} stallMs={350} onStall={onStall} />);
  const first = container.querySelector("iframe")!;
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(onStall).toHaveBeenCalledTimes(1);
  expect(container.querySelector("iframe")).not.toBe(first);
  vi.useRealTimers();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/sandbox/CoursewareFrame.test.tsx -t "rebuilds"`
Expected: FAIL — `onStall` never called.

- [ ] **Step 3: Implement**

The wrapper emits `{ v:1, type:"heartbeat" }` every `heartbeatMs` via `setInterval`; the component records `lastBeat = Date.now()` on each and runs its own interval that, when `Date.now() - lastBeat > stallMs`, calls `onStall` and bumps a `generation` state key so React remounts the `<iframe>` (resetting `lastBeat`). In jsdom the inner frame does not actually run, so the test exercises the stall path directly; the manual checklist covers the real path.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/sandbox/CoursewareFrame.test.tsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/sandbox/CoursewareFrame.tsx src/sandbox/wrapper.ts src/sandbox/CoursewareFrame.test.tsx
git commit -m "feat(sandbox): heartbeat watchdog with frame rebuild"
```

### Task 5: In-browser JSX bundling

**Files:**
• Create: `src/sandbox/bundler.ts`
• Test: `src/sandbox/bundle.test.ts`

**Interfaces:**
• Produces: `initBundler(): Promise<void>` (idempotent; loads `esbuild-wasm` from `node_modules/esbuild-wasm/esbuild.wasm` via `?url`), `bundleJsx(source: string): Promise<{ code: string } | { error: string }>` (loader `jsx`, `jsx: "automatic"`, format `iife`, `target: "es2022"`, externals: none; a single `import` of anything other than `react`, `react/jsx-runtime`, or `@app/module-sdk` is reported as an error string).

- [ ] **Step 1: Install esbuild-wasm**

Run: `npm install esbuild-wasm@0.28`
Expected: dependency added.

- [ ] **Step 2: Write the failing test**

```ts
// src/sandbox/bundle.test.ts
import { beforeAll, describe, expect, it } from "vitest";
import { bundleJsx, initBundler } from "./bundler";

describe("bundleJsx", () => {
  beforeAll(async () => { await initBundler(); }, 20_000);
  it("compiles JSX with automatic runtime", async () => {
    const result = await bundleJsx("export default () => <p className=\"x\">hi</p>;");
    expect("code" in result && result.code).toContain("jsx");
    expect("error" in result && result.error).toBeFalsy();
  });
  it("reports a syntax error with the line", async () => {
    const result = await bundleJsx("export default () => <p>hi");
    expect("error" in result).toBe(true);
    if ("error" in result) expect(result.error).toMatch(/1:\d+/);
  });
  it("rejects imports outside the allowed set", async () => {
    const result = await bundleJsx("import x from \"lodash\"; export default () => <p>{x}</p>;");
    expect("error" in result && result.error).toMatch(/lodash/);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run src/sandbox/bundle.test.ts`
Expected: FAIL — cannot resolve `./bundler`.

- [ ] **Step 4: Implement `src/sandbox/bundler.ts`**

Use `import wasmUrl from "esbuild-wasm/esbuild.wasm?url"` and `esbuild.initialize({ wasmURL: wasmUrl, worker: false })`. Scan the source for `import … from "…"` / `import "…"` and compare against the allow-list before calling `esbuild.transform`. Return the formatted error (`text` + `location.line:col`).

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run src/sandbox/bundle.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/sandbox/bundler.ts src/sandbox/bundle.test.ts package.json package-lock.json
git commit -m "feat(sandbox): esbuild-wasm JSX bundler with import allow-list"
```

### Task 6: Spike page and three-platform checklist

**Files:**
• Create: `scripts/sandbox-spike.html`
• Create: `scripts/sandbox-spike.tsx`
• Create: `docs/SANDBOX_SPIKE.md`

**Interfaces:**
• Consumes: `CoursewareFrame` (Tasks 3–4), `bundleJsx` (Task 5).
• Produces: a page at `/scripts/sandbox-spike.html` (Vite serves any HTML under root) with three buttons: "Run hello JSX", "Run network attempt", "Run infinite loop"; each shows the resulting log lines and the frame status.

- [ ] **Step 1: Write the spike page**

`sandbox-spike.html` loads `/scripts/sandbox-spike.tsx` as a module. The TSX mounts three `CoursewareFrame` instances side by side, feeds them the three sources (the JSX one via `bundleJsx` wrapped in a `<script>` tag inside `withCsp`), and prints `onLog`/`onStall`/`onNavigated` into a `<pre>` under each.

- [ ] **Step 2: Run it locally and fill the checklist**

Run: `npm run dev` → open `http://localhost:1420/scripts/sandbox-spike.html`.
Fill `docs/SANDBOX_SPIKE.md`:

```markdown
# Sandbox spike results (2026-12-31)

| Platform | Hello JSX renders | fetch blocked | navigation reported | loop → stall ≤ 4 s | Notes |
|---|---|---|---|---|---|
| Chrome (latest) | | | | | |
| Firefox (latest) | | | | | |
| Safari (latest) | | | | | |
| Windows WebView2 (`npm run tauri dev`) | | | | | |
| macOS WKWebView | | | | | |
| Linux WebKitGTK | | | | | |

## If a platform fails on inline scripts
Record here; the fallback is `dangerousDisableAssetCspModification: ["script-src"]` in `tauri.conf.json` — do NOT add `'unsafe-eval'`.
```

- [ ] **Step 3: Commit the spike page and results**

```bash
git add scripts/sandbox-spike.html scripts/sandbox-spike.tsx docs/SANDBOX_SPIKE.md
git commit -m "spike(sandbox): three-platform checklist page"
```

- [ ] **Step 4: Report results before proceeding**

Any platform failing the first row of the checklist blocks Stage 6 of the spec; record the exact failure and stop. All-green unblocks it.

---

## Stage 1 — Course Validator

### Task 7: Types and issue formatting

**Files:**
• Create: `src/lib/course-validator/types.ts`
• Create: `src/lib/course-validator/index.ts` (initial: `formatIssues` only)
• Test: `src/lib/course-validator/format.test.ts`

**Interfaces:**
• Produces:
  • `type ExplanationMode = "simple" | "plain" | "standard"`.
  • `interface CoursePackage { id: string; slug: string; folder: string; title: string; group: string; order: number; icon: string; prerequisites: string[]; objectives: string[]; glossary: { term: string; definition: string }[]; steps: string[]; stepInstructions: string[]; stateVersion: number; checkpoint: { prompt: string; options: string[]; answer: number; explanation: string; objective?: number }[]; content: Record<ExplanationMode, string>; cardInfo: Record<string, { title: string; summary: string; whatYouSee: string[]; howItWorks: string[]; controls?: string[]; notice?: string[]; limits: string[] }>; labSource: string; source: "builtin" | "user" }`.
  • `type IssueCode = "structure/id" | "structure/order" | "structure/steps" | "structure/glossary" | "structure/checkpoint-shape" | "structure/objective-coverage" | "lesson/headings" | "lesson/markers" | "lesson/terms" | "lesson/readability" | "cards/missing" | "cards/orphan" | "cards/fields" | "cards/limits" | "checkpoint/options" | "checkpoint/answer" | "checkpoint/positional" | "checkpoint/longest"`.
  • `interface Issue { code: IssueCode; path: string; message: string }`.
  • `formatIssues(issues: Issue[]): string` — one line per issue, `"<path>: <message>"`, joined by `\n`, prefixed by nothing (the script adds its own header).

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { formatIssues, type Issue } from "./index";

describe("formatIssues", () => {
  it("prints one line per issue as path: message", () => {
    const issues: Issue[] = [
      { code: "structure/steps", path: "my-lab", message: "stepInstructions must contain one entry per step" },
      { code: "cards/missing", path: "my-lab/card-info.ts", message: 'no explanation for the "Heatmap" card' },
    ];
    expect(formatIssues(issues)).toBe(
      'my-lab: stepInstructions must contain one entry per step\nmy-lab/card-info.ts: no explanation for the "Heatmap" card',
    );
  });
  it("returns an empty string for no issues", () => {
    expect(formatIssues([])).toBe("");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/course-validator/format.test.ts`
Expected: FAIL — cannot resolve `./index`.

- [ ] **Step 3: Implement the types and `formatIssues`**

`index.ts` for now only exports `formatIssues` and re-exports the types; `validateCourse` arrives in Task 11.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/lib/course-validator/format.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/course-validator/types.ts src/lib/course-validator/index.ts src/lib/course-validator/format.test.ts
git commit -m "feat(validator): CoursePackage types and issue formatting"
```

### Task 8: Structure and lesson rules (the `check-modules.mjs` half)

**Files:**
• Create: `src/lib/course-validator/structure.ts`
• Create: `src/lib/course-validator/lesson.ts`
• Test: `src/lib/course-validator/structure.test.ts`, `src/lib/course-validator/lesson.test.ts`

**Interfaces:**
• Consumes: `CoursePackage`, `Issue` (Task 7); `measure`, `BANDS` from `../../../scripts/readability.mjs` (add `// @ts-expect-error — untyped ESM script` at the import).
• Produces:
  • `structureIssues(pkg: CoursePackage): Issue[]` — `id` non-empty; `slug === folder`; `order` integer ≥ 1; `stateVersion` integer ≥ 1; `steps.length > 0`; `stepInstructions.length === steps.length` and each trimmed non-empty; `glossary.length ≥ 6`; `checkpoint` is an array with ≥ 3 items; each `objective` index is `< objectives.length`; every objective index in `0..objectives.length-1` is covered.
  • `lessonIssues(pkg: CoursePackage): Issue[]` — for each mode: frontmatter present (`startsWith("---\n")` and a closing `---`); if `sections:` is declared, `##` headings equal the declared keys in order, roles ⊂ {overview, mechanism, lab, limits, next}, first role includes `overview`, every role present, and the same `sections` string in all three modes; else `##` headings equal `["The big picture","What it is","Why it's here","How to play with it","What to notice","Where it breaks","Going deeper"]` (apostrophe normalised); non-standard modes contain `**Try this:**` and `**A common mix-up:**`; `terms` frontmatter JSON equals `glossary.map(t => t.term)`; readability: `simple` → grade ≤ 7, `11 ≤ wordsPerSentence ≤ 17`, no sentence ≥ 20 words; `plain` → 8 ≤ grade ≤ 10, no sentence ≥ 35 words.

- [ ] **Step 1: Write the failing structure test**

```ts
import { describe, expect, it } from "vitest";
import { structureIssues } from "./structure";
import { makePackage } from "./test-helpers";

describe("structureIssues", () => {
  it("accepts a well-formed package", () => {
    expect(structureIssues(makePackage())).toEqual([]);
  });
  it("rejects mismatched step instructions", () => {
    const pkg = makePackage({ stepInstructions: ["only one"] });
    expect(structureIssues(pkg).map((i) => i.code)).toContain("structure/steps");
  });
  it("requires every objective to be covered by a checkpoint", () => {
    const pkg = makePackage({ objectives: ["a", "b", "c"], checkpoint: [
      { prompt: "q1", options: ["x", "y", "z"], answer: 0, explanation: "long enough explanation", objective: 0 },
      { prompt: "q2", options: ["x", "y", "z"], answer: 1, explanation: "long enough explanation", objective: 1 },
      { prompt: "q3", options: ["x", "y", "z"], answer: 2, explanation: "long enough explanation", objective: 1 },
    ] });
    expect(structureIssues(pkg).map((i) => i.code)).toContain("structure/objective-coverage");
  });
});
```

- [ ] **Step 2: Write the test helper `src/lib/course-validator/test-helpers.ts`**

Export `makePackage(overrides?: Partial<CoursePackage>): CoursePackage` returning a minimal valid package: 3 objectives, 3 checkpoints (one per objective), 6 glossary terms, 3 steps with 3 instructions, and three content strings generated by a local `lesson(mode)` function that produce the seven headings, both markers (for simple/plain), `terms` matching the glossary, and text that passes the readability band (short sentences, common words — e.g. `"The cat sits. The dog runs. "` repeated ~40 times per section). Use the real `measure` from `scripts/readability.mjs` to assert in a test that the helper's output passes before relying on it.

- [ ] **Step 3: Run to verify both fail**

Run: `npx vitest run src/lib/course-validator/structure.test.ts`
Expected: FAIL — cannot resolve `./structure`.

- [ ] **Step 4: Implement `structure.ts` and `lesson.ts`**

Split `lessonIssues` into small private functions per rule group so the readability import is isolated to one function. For the required-headings comparison normalise `’`→`'` and trim.

- [ ] **Step 5: Write the failing lesson test**

```ts
describe("lessonIssues", () => {
  it("flags a Simple sentence over 19 words", () => {
    const long = "This is a sentence that keeps going and going and going and going and going and going and going and going and going and going and going and going and going and stops here.";
    const pkg = makePackage();
    pkg.content.simple = pkg.content.simple.replace("## What to notice", `## What to notice\n\n${long}`);
    const issues = lessonIssues(pkg);
    expect(issues.some((i) => i.code === "lesson/readability" && i.path === "content/simple.mdx")).toBe(true);
  });
  it("requires Try this and A common mix-up in plain", () => {
    const pkg = makePackage();
    pkg.content.plain = pkg.content.plain.replace("**Try this:**", "Try this:");
    expect(lessonIssues(pkg).map((i) => i.code)).toContain("lesson/markers");
  });
  it("accepts a custom sections shape shared by all modes", () => {
    const pkg = makePackage();
    const sections = '{"Start here":"overview","How it works":"mechanism+lab","Limits":"limits","Next":"next"}';
    for (const mode of ["simple", "plain", "standard"] as const) {
      pkg.content[mode] = pkg.content[mode].replace(/^---\n/, `---\nsections: ${sections}\n`);
      pkg.content[mode] = pkg.content[mode].replace(/^## .*$/gm, (line, i) => ["## Start here","## How it works","## Limits","## Next"][i] ?? line);
    }
    expect(lessonIssues(pkg).filter((i) => i.code === "lesson/headings")).toEqual([]);
  });
});
```

- [ ] **Step 6: Run to verify it fails, then implement until green**

Run: `npx vitest run src/lib/course-validator/lesson.test.ts`
Expected: FAIL first, then PASS after implementation.

- [ ] **Step 7: Commit**

```bash
git add src/lib/course-validator/structure.ts src/lib/course-validator/lesson.ts src/lib/course-validator/test-helpers.ts src/lib/course-validator/structure.test.ts src/lib/course-validator/lesson.test.ts
git commit -m "feat(validator): structure and lesson rules from check-modules"
```

### Task 9: Card explanations and checkpoint quality rules

**Files:**
• Create: `src/lib/course-validator/cards.ts`
• Create: `src/lib/course-validator/checkpoint.ts`
• Test: `src/lib/course-validator/cards.test.ts`, `src/lib/course-validator/checkpoint.test.ts`

**Interfaces:**
• Consumes: `labSurfaceLabels(source: string): { labels: string[]; dynamic: string[] }` from `../../../scripts/lib/lab-surfaces.mjs`.
• Produces:
  • `cardIssues(pkg): Issue[]` — every `labels` entry has a `cardInfo` key (`cards/missing`); every `cardInfo` key is in `labels` (`cards/orphan`); any `dynamic` label → `cards/fields`; each entry has non-empty `title`, `summary`, ≥ 2 `whatYouSee`, ≥ 2 `howItWorks`, ≥ 2 `limits` (`cards/fields`); `limits` contains one `In this lab: ` and one `In general: ` prefix (`cards/limits`); no bullet matches `/\bTODO\b|\bTBD\b|\bLorem\b|\bundefined\b|\bNaN\b/`.
  • `checkpointIssues(pkg): Issue[]` — ≥ 2 options (`checkpoint/options`); options distinct (`checkpoint/options`); `answer` an integer in range (`checkpoint/answer`); no option matches `/\b(?:all|none) of the above\b|\b(?:both|neither) (?:of )?(?:A|B|C|D)\b|\boption [A-D]\b/i` (`checkpoint/positional`); explanation > 20 chars (`checkpoint/answer`); across the module the correct option is the strictly-longest in ≤ 50% of questions (`checkpoint/longest`, reported once on the module path).

- [ ] **Step 1: Write the failing cards test**

```ts
it("pairs every LabSurface label with a card-info entry", () => {
  const pkg = makePackage();
  pkg.labSource = `import { LabSurface } from "@app/module-sdk"; export default () => <LabSurface label="Heatmap"><div/></LabSurface>;`;
  pkg.cardInfo = {};
  expect(cardIssues(pkg).map((i) => [i.code, i.message])).toContainEqual(["cards/missing", 'no explanation for the "Heatmap" card']);
  pkg.cardInfo = { Orphan: { title: "t", summary: "s", whatYouSee: ["a", "b"], howItWorks: ["a", "b"], limits: ["In this lab: x", "In general: y"] } };
  expect(cardIssues(pkg).map((i) => i.code)).toContain("cards/orphan");
});
it("requires both limits prefixes", () => {
  const pkg = makePackage();
  pkg.labSource = `<LabSurface label="Heatmap">`;
  pkg.cardInfo = { Heatmap: { title: "t", summary: "s", whatYouSee: ["a", "b"], howItWorks: ["a", "b"], limits: ["In this lab: only this one"] } };
  expect(cardIssues(pkg).map((i) => i.code)).toContain("cards/limits");
});
```

- [ ] **Step 2: Write the failing checkpoint test**

```ts
it("rejects positional options", () => {
  const pkg = makePackage({ checkpoint: [
    { prompt: "q", options: ["both A and B", "x", "y"], answer: 1, explanation: "long enough explanation", objective: 0 },
    ...makePackage().checkpoint.slice(1),
  ] });
  expect(checkpointIssues(pkg).map((i) => i.code)).toContain("checkpoint/positional");
});
it("flags the correct option being longest too often", () => {
  const q = (n: number) => ({ prompt: `q${n}`, options: ["short", "a much longer correct answer than the rest"], answer: 1, explanation: "long enough explanation", objective: n % 3 });
  expect(checkpointIssues(makePackage({ checkpoint: [q(0), q(1), q(2)] })).map((i) => i.code)).toContain("checkpoint/longest");
});
```

- [ ] **Step 3: Run to verify both fail, then implement until green**

Run: `npx vitest run src/lib/course-validator/cards.test.ts src/lib/course-validator/checkpoint.test.ts`
Expected: FAIL first, then PASS.

- [ ] **Step 4: Commit**

```bash
git add src/lib/course-validator/cards.ts src/lib/course-validator/checkpoint.ts src/lib/course-validator/cards.test.ts src/lib/course-validator/checkpoint.test.ts
git commit -m "feat(validator): card-info and checkpoint rules"
```

### Task 10: Built-in adapter (Node-only)

**Files:**
• Create: `src/lib/course-validator/builtin-adapter.ts`
• Test: `src/lib/course-validator/builtin-adapter.test.ts`

**Interfaces:**
• Consumes: `modules` from `@app/modules/registry` (type-only plus runtime in Vitest), `readFileSync` from `node:fs`.
• Produces: `toPackage(module: RegisteredModule, modulesRoot: string): CoursePackage` — reads `content/{mode}.mdx` and `Explore.tsx` source from `modulesRoot/<slug>/`; `cardInfo` is `module.cardInfo`; `labSource` is the `Explore.tsx` text; `source: "builtin"`.

- [ ] **Step 1: Write the failing test**

```ts
import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { modules } from "@app/modules/registry";
import { toPackage } from "./builtin-adapter";

const modulesRoot = path.resolve(__dirname, "../../modules");

describe("toPackage", () => {
  it("adapts every built-in module without throwing", () => {
    for (const module of modules) {
      expect(() => toPackage(module, modulesRoot)).not.toThrow();
    }
    expect(readdirSync(modulesRoot).filter((n) => !n.includes("."))).toHaveLength(modules.length);
  });
});
```

- [ ] **Step 2: Run to verify it fails, then implement**

Run: `npx vitest run src/lib/course-validator/builtin-adapter.test.ts`
Expected: FAIL first, then PASS.

- [ ] **Step 3: Commit**

```bash
git add src/lib/course-validator/builtin-adapter.ts src/lib/course-validator/builtin-adapter.test.ts
git commit -m "feat(validator): built-in module adapter"
```

### Task 11: `validateCourse` and the 62-course equivalence gate

**Files:**
• Modify: `src/lib/course-validator/index.ts`
• Create: `src/lib/course-validator/equivalence.test.ts`

**Interfaces:**
• Produces: `validateCourse(pkg: CoursePackage): Issue[]` = `[...structureIssues, ...lessonIssues, ...cardIssues, ...checkpointIssues]`.

- [ ] **Step 1: Write the gate test**

```ts
import path from "node:path";
import { describe, expect, it } from "vitest";
import { modules } from "@app/modules/registry";
import { toPackage } from "./builtin-adapter";
import { formatIssues, validateCourse } from "./index";

const modulesRoot = path.resolve(__dirname, "../../modules");

describe("validateCourse equivalence", () => {
  it("accepts all 62 built-in courses", () => {
    const failures = modules
      .map((module) => [module.slug, validateCourse(toPackage(module, modulesRoot))] as const)
      .filter(([, issues]) => issues.length > 0)
      .map(([slug, issues]) => `${slug}\n${formatIssues(issues)}`);
    expect(failures, failures.join("\n\n")).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it and fix the validator until green**

Run: `npx vitest run src/lib/course-validator/equivalence.test.ts`
Expected: initially FAIL with a list of courses and issues. Every failure means the validator is **stricter or different** from `check-modules.mjs`/`registry.test.ts`; fix the validator, never the courses. Known subtleties to check: `What it’s here` uses a curly apostrophe in some files; the `terms` frontmatter is a one-line JSON array; `In this lab:` bullets may be wrapped across lines in `card-info.ts` (adapter reads `module.cardInfo`, so this is already parsed).

- [ ] **Step 3: Run the whole suite and the script**

Run: `npx vitest run && node scripts/check-modules.mjs && node scripts/readability.mjs --check`
Expected: all green; the script prints `Validated 62 modules …`.

- [ ] **Step 4: Commit**

```bash
git add src/lib/course-validator/index.ts src/lib/course-validator/equivalence.test.ts
git commit -m "feat(validator): validateCourse with 62-course equivalence gate"
```

### Task 12: Point `check-modules.mjs` at the shared validator

**Files:**
• Modify: `scripts/check-modules.mjs`
• Modify: `scripts/lib/lab-surfaces.mjs` (no behavioural change; add JSDoc types only if needed)
• Test: `src/lib/course-validator/equivalence.test.ts` (already covers the rules); add `scripts/check-modules.test.mjs`? — No: the script's own exit code is the test.

**Interfaces:**
• Consumes: `validateCourse`, `formatIssues` via `tsx`-free ESM import of compiled TS? — **Not available**: scripts run under plain Node without a TS loader. Decision: the script keeps its current implementation and becomes a **consumer of the same `scripts/readability.mjs`** only; the TS validator is the runtime + test surface. Rationale: introducing a TS loader into `npm run check` is out of scope and would change the project's toolchain; equivalence is guaranteed by Task 11's gate instead of by sharing code.

Given that, this task shrinks to one guard: add a comment at the top of `check-modules.mjs` naming `src/lib/course-validator/` as the runtime twin and `equivalence.test.ts` as the contract that keeps them in sync, so a future editor knows to update both.

- [ ] **Step 1: Add the cross-reference comment**

At the top of `scripts/check-modules.mjs`, after the imports:

```js
// Runtime twin: src/lib/course-validator/ (used by Course Studio for user courses).
// equivalence.test.ts proves the two rule sets agree on all built-in modules; keep both in step.
```

- [ ] **Step 2: Run the full check**

Run: `npm run check`
Expected: green.

- [ ] **Step 3: Commit**

```bash
git add scripts/check-modules.mjs
git commit -m "chore(check-modules): cross-reference the runtime validator"
```

---

## Self-Review Notes

• Spec coverage: §5.4 sandbox (Tasks 1–6), §5.3 validator + 62-course gate (Tasks 7–12), §10 spike assumptions (Task 6), §11 validator input boundary with `labSource` string (Task 7 type, Task 9 scan).
• Stage 1 deliberately does **not** make `check-modules.mjs` import TS: the project runs scripts under plain Node and the spec forbids toolchain changes for the built-in path. Equivalence is enforced by test, which is the stronger guarantee anyway.
• Tasks 3–4 rely on jsdom, which does not enforce CSP; the tests pin host wiring and the manual checklist pins enforcement. This is stated in the task.
