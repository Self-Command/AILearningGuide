# Sandbox spike results

Run `npm run dev`, open <http://localhost:1420/scripts/sandbox-spike.html>, and fill this in once per platform. The page mounts the real `CoursewareFrame` for each case and counts every heartbeat that reaches the host, tagged by which frame sent it.

Date of run: 2026-12-31 · Branch: `feat/foundation-sandbox-validator` · Commit: ________

## How to read each column

| Column | What to do | Pass looks like |
|---|---|---|
| Engine | Open the page | "Engine ready in N ms" (N ≈ 500 on a fast machine; record it). The hello button enables. |
| Hello JSX renders | Press **Run hello JSX** | Inside the frame: heading "Hello from the sandbox" and a button; clicking the button increments the count. No `bundle-error` block. |
| fetch blocked | Press **Run network attempt** | Log shows `blocked:…` lines for fetch, XHR and WebSocket and ends with `probe finished`. **No line starting `LEAK:`.** |
| navigation reported | In the hello case, run `location.href = "https://evil.example/"` from the frame console, or add a link and click it | Log shows `navigated: …`; `navigations` increments by 1; the frame stays mounted (the wrapper rebuilds it). |
| loop → inner heartbeat stops | Press **Run infinite loop** | `Inner beats` rises a few times, then **freezes** after "inner loop starting". Record the last inner beat count. (Today the wrapper relay drops inner beats, so this counter may read 0 — record it either way; see "Known finding".) |
| loop → stall ≤ 4 s | Same case | **Platform-dependent.** In Chrome the courseware shares the wrapper's renderer process, so the loop freezes the wrapper's own timers and the watchdog rebuilds the frame every `stallMs` (3 s). In a browser that isolates frames into separate processes the wrapper heartbeat keeps running and the watchdog will NOT fire — record which behaviour you see. Either answer is useful; a crash or a frozen page is the only failure. |
| ready = 1 per mount | Watch `ready` on a fresh page load, before pressing anything | Exactly 1 for each mounted frame. More than 1 on a fresh load is a finding (the `srcdoc` + explicit-write path is not idempotent). |
| Background tab 10 min | Run all three cases, switch tabs for 10 minutes, return | At most one `stall: frame rebuilt` per case; no crash; counters resume. |

## Results

| Platform | Engine (ms) | Hello JSX renders | fetch blocked | navigation reported | loop → inner heartbeat stops (last count) | loop → stall ≤ 4 s | ready = 1 | Background tab | Notes |
|---|---|---|---|---|---|---|---|---|---|
| Chrome (latest, 2026-12-31) | 167 (in-app) / 156 (headless) | ✅ `rendered: Hello from the sandbox …`; in-frame button click increments count (React events work) | ✅ fetch/XHR/WebSocket all `blocked:`; `probe finished`; no `LEAK`; console shows 8 CSP `connect-src 'none'` violations | ✅ `navigations` 0→1; top page stays on the spike URL; console: `Framing 'https://evil.example/' violates "frame-src 'none'"` | 0 (relay drops inner beats) | ✅ `stalls`=2 in 7 s, `status: rebuilt after stall`, 6 `stall: frame rebuilt` lines, no crash | ✅ 1 | not yet run | **Loop freezes ALL frames on the page, not only its own wrapper:** the idle hello and network frames stopped heartbeating too and were rebuilt every 3 s (in-app run). Headless run: hello frame kept beating (64→66) while the loop frame was rebuilt. Same renderer process for every srcdoc frame on this origin. Consequence for the spec: one hung courseware stalls every sandbox on screen; the host must rebuild all of them (today it does). |
| Edge (latest, 2026-12-31) | 195 (headless) | ✅ same as Chrome | ✅ same as Chrome | ✅ same as Chrome | 0 | ✅ same as Chrome (`stalls`=2, rebuilt) | ✅ 1 | not yet run | Identical to Chrome (both Chromium). |
| Firefox 162 (Playwright, 2026-12-31) | 449 (headless) | ✅ `rendered: Hello from the sandbox …` | ✅ fetch/XHR `blocked:`; WebSocket refused as `NS_ERROR_CONTENT_BLOCKED` (Firefox's CSP error name, so the probe's `onerror` prints a different string — it IS blocked); `probe finished`; no `LEAK` | ✅ **Blocked silently by CSP; no event by design.** Firefox enforces `frame-src 'none'` *before* the inner frame navigates, so the wrapper's second-`load` counter never fires and the host receives no `navigated` event. The navigation does not happen — which is the correct outcome. A `beforeunload` hook would never fire here either (CSP runs first), so no hook was added. `navigations` stays 0 and that is the expected value. | 0 | ❌ **No recovery observed (in-page watchdog).** The loop froze the page and no `stall: frame rebuilt` line was written within the 7 s window; the host watchdog itself runs on the frozen page. Not a crash of the top page, but the hung courseware is not rebuilt. **Remediation:** the `SharedWorker` supervisor (row below) runs off the main thread and is meant to close exactly this gap. | ✅ 1 | not yet run | The in-page watchdog cannot recover a hung frame in Firefox because it shares the frozen main thread. The out-of-page supervisor is the fix; verify it with the row below. |
| Safari (latest) | | | | | | | | | not available on this Windows machine |
| Windows WebView2 (`npm run tauri dev`) | — | — | — | — | — | — | — | — | **Blocked on this machine:** `cargo` cannot link (`link.exe` not found — no Visual Studio / Build Tools installed), so `tauri dev` cannot compile here. This is an environment gap, not a branch issue (`src-tauri/` is untouched). WebView2 is Chromium-based and is expected to match the Edge row; verify on a machine with the MSVC toolchain before Stage 6 of the spec. |
| macOS WKWebView | | | | | | | | | |
| Linux WebKitGTK | | | | | | | | | |

## Manual rows added after the supervisor landed

| Check | Platform | Expected | Result |
|---|---|---|---|
| SharedWorker supervisor detects a hang while the main thread is busy | Firefox (latest) | The frame is rebuilt ≤ 4 s after the courseware hangs, even when the host's own timers are blocked. The host shows `stall: frame rebuilt` for that frame. | not yet run (manual) |
| SharedWorker supervisor falls back cleanly | Firefox with `dom.workers.sharedWorkers.enabled = false`, or any browser without `SharedWorker` | The in-page watchdog takes over; behaviour is identical to the pre-supervisor build (rebuild on a missed heartbeat when the main thread is free). | not yet run (manual) |

The supervisor's logic is pinned by `src/sandbox/supervisor.core.test.ts` (beats prevent a stall; a silent gap reports once; a late beat re-arms; disconnect stops reporting). jsdom has no `SharedWorker`, so the two rows above are the only proof of the worker's behaviour in a real browser — the same situation as the Rust tests on the machine that wrote them.

## Known finding (from the Task 4 review, to be confirmed here)

The watchdog's heartbeat lives in the **outer wrapper** frame. The Task 4 review assumed an infinite loop in the **inner courseware** frame would not stop it, so the host would not rebuild a hung courseware. **Chrome says otherwise:** in the loop case the wrapper's heartbeat count froze at 1 and the host rebuilt the frame every `stallMs` (3 s). Both frames are `srcdoc` documents in the same renderer process, so the inner loop blocks the wrapper's timers too. The single-layer watchdog therefore does terminate a hung courseware in Chrome.

The platform that still needs help is the one where the HOST's main thread is the thing that freezes — Firefox, per the results table. That is what the `SharedWorker` supervisor (`src/sandbox/supervisor.worker.ts`) addresses: it ticks on its own thread, so a frozen main thread cannot stop it from noticing a silent frame. The host keeps its in-page watchdog as the fallback for browsers without `SharedWorker`.

Second, confirmed: the wrapper's relay only forwards `log`, `error` and `navigated` (`src/sandbox/wrapper.ts`, the inner-frame relay condition). An inner `heartbeat` message is **dropped** and never reaches the host, so `Inner beats` reads 0 on every platform even though the inner frame is posting. That is expected and left as is: the supervisor is fed by the WRAPPER's heartbeat (relayed by the host as a `beat` to the worker), which is the signal that already proved reliable in Chrome. Relaying the inner heartbeat too would be a separate change and is not needed for stall detection.

Chrome result (2026-12-31, this machine): hello renders (`rendered: Hello from the sandbox …`), all three network paths blocked, loop → wrapper heartbeat stops → rebuild every 3 s, `ready = 1`, no navigation.

### What was fixed while building this spike

Two defects were only visible in a real browser and are fixed in this commit:

• The wrapper wrote the courseware into `inner.contentDocument` synchronously; in Chrome that document is still `null` at that moment (`TypeError: Cannot read properties of null (reading 'open')`). It now hands the courseware over as the inner frame's `srcdoc` and writes directly only under jsdom.
• `bundleJsx` emitted `React.createElement` calls (a global that does not exist in the frame) because the `jsx: "automatic"` option was lost when the bundler moved from `transform` to `build`. It is restored.

## If a platform fails on inline scripts

Symptom: nothing renders in any frame, console shows a CSP violation for an inline `<script>`. Record the exact console line here. The fallback is `dangerousDisableAssetCspModification: ["script-src"]` in `src-tauri/tauri.conf.json` (and an explicit `script-src` there) — do **not** add `'unsafe-eval'` to the parent page.

## Notes on the test suite

`npx vitest run` prints `Not implemented: navigation to another Document` (from jsdom's virtual console) during `CoursewareFrame.test.tsx`. This is expected: jsdom does not implement frame navigation, and the test asserts the production path (the wrapper's load counter) rather than the navigation itself. It is not a regression.
