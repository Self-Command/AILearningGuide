import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CoursewareFrame } from "../CoursewareFrame";
import { bundleJsx, initBundler } from "../bundler";

/**
 * Manual verification page for the courseware sandbox: `npm run dev`, then open
 * `/scripts/sandbox-spike.html`. Each button mounts the real `CoursewareFrame` with a
 * different courseware source and prints everything the frame says, so a person can
 * fill in docs/SANDBOX_SPIKE.md on each target platform.
 *
 * It also listens on `window` directly, beside the component, because the component only
 * surfaces the wrapper's heartbeat (as `onStall`). The spike needs to see every heartbeat
 * that reaches the host, tagged by which frame sent it, to answer one question the
 * component cannot: does an infinite loop in the INNER courseware frame stop its own
 * heartbeat from arriving? (The wrapper's heartbeat keeps running regardless, because
 * it lives in the outer frame.)
 */

type CaseId = "hello" | "network" | "loop";

interface LogLine {
  at: string;
  text: string;
}

const HELLO_JSX = `import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

function Hello() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    parent.postMessage({ v: 1, type: "log", line: "rendered: " + document.body.innerText.replace(/\\s+/g, " ").trim() }, "*");
  }, []);
  return (
    <div style={{ fontFamily: "system-ui", padding: 16 }}>
      <h1 data-spike="hello">Hello from the sandbox</h1>
      <p>JSX compiled in the browser by esbuild-wasm and rendered inside the iframe.</p>
      <button onClick={() => setCount(count + 1)}>Clicked {count} times</button>
    </div>
  );
}

createRoot(document.getElementById("jsx-root")).render(<Hello />);
`;

/** The network probe reports whichever error the CSP produces, so the host sees "blocked". */
const NETWORK_HTML = `<div id="probe">network probe running</div>
<script>
  (function () {
    var line = function (text) { parent.postMessage({ v: 1, type: "log", line: text }, "*"); };
    try {
      fetch("https://example.com/sandbox-probe")
        .then(function () { line("LEAK: fetch resolved"); })
        .catch(function (error) { line("blocked:fetch:" + (error && error.name ? error.name : "Error")); });
      var xhr = new XMLHttpRequest();
      xhr.open("GET", "https://example.com/sandbox-probe-xhr");
      xhr.onload = function () { line("LEAK: xhr onload"); };
      xhr.onerror = function () { line("blocked:xhr:onerror"); };
      try { xhr.send(); } catch (error) { line("blocked:xhr:" + (error && error.name ? error.name : "Error")); }
      var ws = new WebSocket("wss://example.com/sandbox-probe");
      ws.onopen = function () { line("LEAK: websocket open"); };
      ws.onerror = function () { line("blocked:websocket:onerror"); };
    } catch (error) {
      line("blocked:" + (error && error.name ? error.name : "Error"));
    }
    setTimeout(function () { line("probe finished"); }, 1500);
  })();
</script>`;

/**
 * The inner frame's own heartbeat, then a loop that never yields. The heartbeat interval
 * is installed first so a few beats reach the host before the loop pins the frame's
 * single thread; from then on no further inner beats can be sent. The host's count of
 * inner beats therefore freezes, which is the signal the spike is looking for.
 */
const LOOP_HTML = `<div id="loop">loop case running</div>
<script>
  (function () {
    var beats = 0;
    setInterval(function () {
      beats += 1;
      parent.postMessage({ v: 1, type: "heartbeat", layer: "inner", beat: beats }, "*");
    }, 500);
    setTimeout(function () {
      parent.postMessage({ v: 1, type: "log", line: "inner loop starting" }, "*");
      var x = 0;
      while (true) { x = (x + 1) % 1000003; }
    }, 1200);
  })();
</script>`;

const CASES: Record<CaseId, { label: string; source: () => Promise<string> | string; hint: string }> = {
  hello: {
    label: "Run hello JSX",
    source: async () => {
      const result = await bundleJsx(HELLO_JSX);
      // Surfaced in the DOM (not only on window) so the result can be read from a
      // browser automation context, which sees the page's DOM but not its JS globals.
      const meta = document.createElement("output");
      meta.dataset.spike = "bundle-meta";
      meta.textContent = "error" in result
        ? `bundle error: ${result.error}`
        : `bundle ok: ${result.code.length} bytes, ${(result.code.match(/\brequire\s*\(/g) ?? []).length} require calls`;
      document.querySelector('[data-case="hello"]')?.append(meta);
      if ("error" in result) return `<pre data-spike="bundle-error">${escapeHtml(result.error)}</pre>`;
      return `<div id="jsx-root"></div><script>${result.code}</script>`;
    },
    hint: "esbuild-wasm compiles JSX in the browser and bundles React into the script; the self-contained IIFE runs inside the inner frame and renders a heading and a button. The bundle is ~640 KB (React included) and loads once.",
  },
  network: {
    label: "Run network attempt",
    source: () => NETWORK_HTML,
    hint: "fetch, XHR and WebSocket from inside the frame must all be refused by the inner CSP (connect-src 'none'). Expect blocked: lines, never LEAK.",
  },
  loop: {
    label: "Run infinite loop",
    source: () => LOOP_HTML,
    hint: "The inner frame posts its own heartbeat every 500 ms, then starts a loop that never yields. Watch Inner beats: it must stop increasing while Wrapper beats keep going.",
  },
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

interface Counts {
  wrapperBeats: number;
  innerBeats: number;
  ready: number;
  stalls: number;
  navigations: number;
}

const ZERO: Counts = { wrapperBeats: 0, innerBeats: 0, ready: 0, stalls: 0, navigations: 0 };

function SpikeCase({ id, engineReady }: { id: CaseId; engineReady: boolean }) {
  const spec = CASES[id];
  const [source, setSource] = useState<string | null>(null);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [counts, setCounts] = useState<Counts>(ZERO);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [frameEl, setFrameEl] = useState<HTMLIFrameElement | null>(null);

  const log = useCallback((text: string) => {
    setLines((current) => [...current.slice(-199), { at: new Date().toLocaleTimeString(), text }]);
  }, []);

  // The JSX case is the only one that needs the engine; compile lazily on run.
  const run = useCallback(async () => {
    setLines([]);
    setCounts(ZERO);
    const html = await spec.source();
    setSource(html);
  }, [spec]);

  // Count every heartbeat that reaches this window, by the frame that sent it. The
  // wrapper's heartbeat carries no layer; the courseware's carries layer "inner".
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { v?: number; type?: string; layer?: string } | null;
      if (!data || data.v !== 1) return;
      const fromWrapper = frameRef.current && event.source === frameRef.current.contentWindow;
      if (data.type === "heartbeat") {
        if (data.layer === "inner") setCounts((c) => ({ ...c, innerBeats: c.innerBeats + 1 }));
        else if (fromWrapper) setCounts((c) => ({ ...c, wrapperBeats: c.wrapperBeats + 1 }));
        return;
      }
      if (data.type === "ready" && fromWrapper) setCounts((c) => ({ ...c, ready: c.ready + 1 }));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const stalled = counts.stalls > 0;

  return (
    <section className="case" data-case={id}>
      <header>
        <h2>{spec.label}</h2>
        <button type="button" onClick={() => void run()} disabled={id === "hello" && !engineReady}>
          {spec.label}
        </button>
      </header>
      <p className="hint">{spec.hint}</p>
      <dl className="counts">
        <div><dt>Wrapper beats</dt><dd data-count="wrapper">{counts.wrapperBeats}</dd></div>
        <div><dt>Inner beats</dt><dd data-count="inner">{counts.innerBeats}</dd></div>
        <div><dt>ready</dt><dd data-count="ready">{counts.ready}</dd></div>
        <div><dt>stalls</dt><dd data-count="stalls">{counts.stalls}</dd></div>
        <div><dt>navigations</dt><dd data-count="navigations">{counts.navigations}</dd></div>
        <div><dt>Status</dt><dd data-count="status">{source ? (stalled ? "rebuilt after stall" : "running") : "not started"}</dd></div>
      </dl>
      <div className="frame-slot" ref={(node) => { frameRef.current = node?.querySelector("iframe") ?? null; setFrameEl(node?.querySelector("iframe") ?? null); }}>
        {source !== null && (
          <CoursewareFrame
            source={source}
            heartbeatMs={1000}
            stallMs={3000}
            onLog={(line) => log(line)}
            onStall={() => { setCounts((c) => ({ ...c, stalls: c.stalls + 1 })); log(`stall: frame rebuilt`); }}
            onNavigated={(url) => { setCounts((c) => ({ ...c, navigations: c.navigations + 1 })); log(`navigated: ${url}`); }}
          />
        )}
      </div>
      <pre className="log" aria-live="polite">{lines.length ? lines.map((line) => `[${line.at}] ${line.text}`).join("\n") : "(no log lines yet)"}</pre>
    </section>
  );
}

function App() {
  const [engine, setEngine] = useState<{ state: "idle" | "loading" | "ready" | "error"; ms?: number; error?: string }>({ state: "loading" });
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (started) return;
    setStarted(true);
    const t0 = performance.now();
    setEngine({ state: "loading" });
    initBundler()
      .then(() => {
        setEngine({ state: "ready", ms: Math.round(performance.now() - t0) });
      })
      .catch((error: unknown) => {
        setEngine({ state: "error", error: String(error) });
      });
  }, [started]);

  return (
    <main className="spike">
      <h1>Sandbox spike</h1>
      <p>
        Each case mounts the real <code>CoursewareFrame</code>. Fill in{" "}
        <code>docs/SANDBOX_SPIKE.md</code> from what these panels show. Heartbeats are
        counted here directly on <code>window</code>, beside the component, because the
        component only surfaces the wrapper heartbeat as a stall.
      </p>
      <p className="engine" data-engine={engine.state}>
        {engine.state === "loading" && "Loading engine (esbuild-wasm, ~14 MB)…"}
        {engine.state === "ready" && `Engine ready in ${engine.ms} ms.`}
        {engine.state === "error" && `Engine failed to load: ${engine.error}`}
      </p>
      <div className="cases">
        <SpikeCase id="hello" engineReady={engine.state === "ready"} />
        <SpikeCase id="network" engineReady={engine.state === "ready"} />
        <SpikeCase id="loop" engineReady={engine.state === "ready"} />
      </div>
      <section className="instructions">
        <h2>Background-tab check (not a button)</h2>
        <ol>
          <li>Run all three cases.</li>
          <li>Switch to another tab for 10 minutes.</li>
          <li>Return. Expected: at most one "stall: frame rebuilt" per case, no crash, counters resume.</li>
        </ol>
      </section>
    </main>
  );
}

const style = `
.spike { font-family: system-ui, sans-serif; max-width: 1400px; margin: 0 auto; padding: 16px; color: #1b1f3a; }
.spike h1 { font-size: 1.5rem; margin: 0 0 8px; }
.spike code { background: #eef0f7; padding: 1px 4px; border-radius: 3px; }
.engine[data-engine="ready"] { color: #1a7f37; }
.engine[data-engine="error"] { color: #b42318; }
.cases { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 16px; }
.case { border: 1px solid #c9cde0; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.case header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.case h2 { font-size: 1rem; margin: 0; }
.case button { padding: 6px 12px; border-radius: 6px; border: 1px solid #5a67d8; background: #5a67d8; color: white; cursor: pointer; }
.case button:disabled { opacity: 0.5; cursor: wait; }
.hint { font-size: 0.85rem; color: #4a4f6a; margin: 0; }
.counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(100px, 1fr)); gap: 6px; margin: 0; }
.counts div { background: #f4f5fa; border-radius: 6px; padding: 4px 6px; }
.counts dt { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7089; }
.counts dd { margin: 0; font-size: 1.1rem; font-variant-numeric: tabular-nums; }
.frame-slot { height: 220px; border: 1px dashed #c9cde0; border-radius: 6px; overflow: hidden; }
.frame-slot iframe { width: 100%; height: 100%; border: 0; }
.log { background: #0f1222; color: #d6d9ea; font-size: 0.75rem; padding: 8px; border-radius: 6px; height: 160px; overflow: auto; margin: 0; white-space: pre-wrap; }
.instructions { margin-top: 24px; border-top: 1px solid #c9cde0; padding-top: 12px; }
.instructions h2 { font-size: 1rem; }
`;

const styleElement = document.createElement("style");
styleElement.textContent = style;
document.head.appendChild(styleElement);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
