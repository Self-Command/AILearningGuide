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
| Chrome (latest, 2026-12-31) | 167 (in-app Chromium, controller run) | ✅ `rendered: Hello from the sandbox …`; in-frame button click increments count (React events work) | ✅ fetch/XHR/WebSocket all `blocked:`; `probe finished`; no `LEAK` | not yet run (needs manual `location.href` from frame console) | 0 (relay drops inner beats) | ✅ wrapper beats froze; `stall: frame rebuilt` every 3 s, no crash | ✅ 1 | not yet run | **Loop freezes ALL frames on the page, not only its own wrapper:** the idle hello and network frames stopped heartbeating too and were rebuilt every 3 s. Same renderer process for every srcdoc frame on this origin. Consequence for the spec: one hung courseware stalls every sandbox on screen; the host must rebuild all of them (today it does). |
| Firefox (latest) | | | | | | | | | |
| Safari (latest) | | | | | | | | | |
| Windows WebView2 (`npm run tauri dev`) | | | | | | | | | |
| macOS WKWebView | | | | | | | | | |
| Linux WebKitGTK | | | | | | | | | |

## Known finding (from the Task 4 review, to be confirmed here)

The watchdog's heartbeat lives in the **outer wrapper** frame. The Task 4 review assumed an infinite loop in the **inner courseware** frame would not stop it, so the host would not rebuild a hung courseware. **Chrome says otherwise:** in the loop case the wrapper's heartbeat count froze at 1 and the host rebuilt the frame every `stallMs` (3 s). Both frames are `srcdoc` documents in the same renderer process, so the inner loop blocks the wrapper's timers too. The single-layer watchdog therefore does terminate a hung courseware in Chrome. Record what each platform does; a platform where wrapper beats keep rising while the courseware is hung is the one that needs the two-layer heartbeat.

Second, confirmed: the wrapper's relay only forwards `log`, `error` and `navigated` (`src/sandbox/wrapper.ts`, the inner-frame relay condition). An inner `heartbeat` message is **dropped** and never reaches the host, so `Inner beats` reads 0 on every platform even though the inner frame is posting. That is expected today; the task that adds the two-layer heartbeat must add `heartbeat` to the relay.

Chrome result (2026-12-31, this machine): hello renders (`rendered: Hello from the sandbox …`), all three network paths blocked, loop → wrapper heartbeat stops → rebuild every 3 s, `ready = 1`, no navigation.

### What was fixed while building this spike

Two defects were only visible in a real browser and are fixed in this commit:

• The wrapper wrote the courseware into `inner.contentDocument` synchronously; in Chrome that document is still `null` at that moment (`TypeError: Cannot read properties of null (reading 'open')`). It now hands the courseware over as the inner frame's `srcdoc` and writes directly only under jsdom.
• `bundleJsx` emitted `React.createElement` calls (a global that does not exist in the frame) because the `jsx: "automatic"` option was lost when the bundler moved from `transform` to `build`. It is restored.

## If a platform fails on inline scripts

Symptom: nothing renders in any frame, console shows a CSP violation for an inline `<script>`. Record the exact console line here. The fallback is `dangerousDisableAssetCspModification: ["script-src"]` in `src-tauri/tauri.conf.json` (and an explicit `script-src` there) — do **not** add `'unsafe-eval'` to the parent page.

## Notes on the test suite

`npx vitest run` prints `Not implemented: navigation to another Document` (from jsdom's virtual console) during `CoursewareFrame.test.tsx`. This is expected: jsdom does not implement frame navigation, and the test asserts the production path (the wrapper's load counter) rather than the navigation itself. It is not a regression.
