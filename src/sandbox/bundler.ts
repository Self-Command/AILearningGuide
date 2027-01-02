// The browser entry is used explicitly so Vitest (which resolves the package's Node `main`
// and there rejects `wasmURL`) and the real browser run the identical code path. The package
// has no `exports` map, so the file is addressed directly; its `.d.ts` sits beside it.
// Re-verify this path (and the `.d.ts` beside it) whenever esbuild-wasm is upgraded.
//
// It is loaded LAZILY inside `initBundler()`, not imported at the top level: evaluating the
// module runs a realm invariant (`new TextEncoder().encode("") instanceof Uint8Array`) that
// is false under Vitest's jsdom the moment the module is evaluated. A static import would
// make every test that merely renders a component holding a `CoursewareFrame` fail at module
// load, even when nothing is ever bundled. Loading on first use confines the check to the
// one call that actually needs the engine.
type Esbuild = typeof import("esbuild-wasm/lib/browser.js");
// Type-only: erased at runtime, so it does not trigger the realm check described above.
import type { Plugin as EsbuildPlugin } from "esbuild-wasm";
import wasmUrl from "esbuild-wasm/esbuild.wasm?url";
// The React modules a course may use, vendored as source text so the bundle can be
// self-contained. The sandbox frame has no require and may fetch nothing (its CSP
// denies all connections), so React cannot be loaded at runtime; bundling it in at
// compile time is the only way a course gets React without loosening the CSP.
// These are byte-for-byte copies of the production CJS builds in node_modules (React
// 19.3.0); `scripts/vendor-react.mjs` refreshes them after a React upgrade. They are
// copied rather than imported because the react package's exports map does not expose
// its cjs/ files to subpath imports, and a raw string is what esbuild needs here.
import reactSource from "./vendor/react.production.js?raw";
import reactDomClientSource from "./vendor/react-dom-client.production.js?raw";
import reactJsxRuntimeSource from "./vendor/react-jsx-runtime.production.js?raw";
import reactDomSource from "./vendor/react-dom.production.js?raw";
import schedulerSource from "./vendor/scheduler.production.js?raw";
// The module SDK shim: the pure visualization primitives bundled into one IIFE by
// `scripts/vendor-module-sdk.mjs` (React is external; the plugin substitutes the vendored
// React below). It is what `@app/module-sdk` resolves to inside a course, so a generated lab
// can compose the same primitives the built-in labs use without reaching the host.
import moduleSdkSource from "./vendor/module-sdk.production.js?raw";

/**
 * Compiles AI-authored JSX in the browser so it can run inside the sandbox frame.
 *
 * Only three imports may appear in the source: React's automatic JSX runtime and the
 * module SDK. Everything else is rejected before esbuild sees it, so a course cannot pull
 * in code the host has not reviewed and shipped itself.
 */
const ALLOWED_IMPORTS: ReadonlySet<string> = new Set([
  "react",
  "react/jsx-runtime",
  "react-dom/client",
  "@app/module-sdk",
]);

/**
 * The vendored sources, keyed by bare specifier. `react-dom` and `scheduler` are here
 * only because `react-dom/client` requires them; a course may not import them directly
 * (they are absent from ALLOWED_IMPORTS, which the pre-scan enforces before esbuild runs).
 */
const VENDORED: ReadonlyMap<string, string> = new Map([
  ["react", reactSource],
  ["react/jsx-runtime", reactJsxRuntimeSource],
  ["react-dom/client", reactDomClientSource],
  ["react-dom", reactDomSource],
  ["scheduler", schedulerSource],
]);

/**
 * An esbuild plugin that serves the vendored sources for the React specifiers and the module
 * SDK shim, and reports anything else as an error, so the bundle is self-contained and cannot
 * reach the network.
 */
function vendoredPlugin(esbuild: Esbuild, lab?: string): EsbuildPlugin {
  return {
    name: "vendored-react-and-sdk",
    setup(build) {
      if (lab !== undefined) {
        build.onResolve({ filter: /^studio:lab$/ }, () => ({ path: "Explore.tsx", namespace: "studio" }));
        build.onLoad({ filter: /.*/, namespace: "studio" }, () => ({ contents: lab, loader: "tsx" }));
      }
      build.onResolve({ filter: /.*/ }, (args) => {
        if (VENDORED.has(args.path)) return { path: args.path, namespace: "vendored" };
        if (args.path === "@app/module-sdk") {
          return { path: "module-sdk", namespace: "sdk-vendor" };
        }
        return { errors: [{ text: `Import "${args.path}" is not allowed. Only ${[...ALLOWED_IMPORTS].join(", ")} can be imported.` }] };
      });
      build.onLoad({ filter: /.*/, namespace: "vendored" }, (args) => ({
        contents: VENDORED.get(args.path)!,
        loader: "js",
      }));
      build.onLoad({ filter: /.*/, namespace: "sdk-vendor" }, () => ({
        contents: moduleSdkSource,
        loader: "js",
      }));
    },
  };
}

/**
 * Every way a module can be referenced, so the allow-list cannot be bypassed by form:
 * static `import … from "m"` / `import "m"`, re-`export … from "m"` (incl. `export *`),
 * dynamic `import("m")`, and CommonJS `require("m")`.
 */
const MODULE_REFERENCE_PATTERNS: readonly RegExp[] = [
  /\bimport\s+(?:[^"'()]*?\s+from\s+)?["']([^"']+)["']/g,
  /\bexport\s+[^;]*?\s+from\s+["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
];

/** Strips line and block comments, which can mention imports without referencing anything. */
const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;

/**
 * The modules referenced outside comments, in source order. String literals are kept: a
 * quoted specifier *is* the reference. A string that merely contains the words
 * `import x from "m"` is indistinguishable from a real import without a parser, so it is
 * treated as a reference — a false positive that fails closed, which is the safe direction.
 */
function referencedModules(source: string): string[] {
  const stripped = source.replace(COMMENT, "");
  const found: string[] = [];
  for (const pattern of MODULE_REFERENCE_PATTERNS) {
    for (const match of stripped.matchAll(pattern)) found.push(match[1]);
  }
  return found;
}

let initialized: Promise<void> | null = null;
let precompiledWasm: WebAssembly.Module | null = null;
let esbuildModule: Esbuild | null = null;

/**
 * Hands the engine a pre-compiled WASM module instead of letting it fetch the asset URL.
 * Only a runtime whose `fetch` cannot read the URL needs this (Vitest's jsdom `fetch` is a
 * stub); browsers never call it. Must run before the first `initBundler()`.
 */
export function setBundlerWasmModule(wasmModule: WebAssembly.Module): void {
  precompiledWasm = wasmModule;
}

/**
 * Evaluates `body()` with Node's `Uint8Array` installed as the global, then restores the
 * previous one. esbuild-wasm's module evaluates a realm invariant
 * (`new TextEncoder().encode("") instanceof Uint8Array`) the moment it is imported, and jsdom
 * (Vitest) keeps its own `Uint8Array` in a different realm from Node's `TextEncoder`, so the
 * check is false there. Confining the swap to this one call keeps every other test's realm
 * untouched — a worker-wide swap (the earlier `vitest.setup.ts` approach) misaligned the ONNX
 * asset tests' typed arrays. Browsers have a single realm and are unaffected either way.
 */
async function withNodeUint8Array<T>(body: () => Promise<T>): Promise<T> {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Uint8Array");
  Object.defineProperty(globalThis, "Uint8Array", {
    value: Object.getPrototypeOf(new TextEncoder().encode("")).constructor,
    writable: true,
    configurable: true,
  });
  try {
    return await body();
  } finally {
    if (previous) Object.defineProperty(globalThis, "Uint8Array", previous);
    else delete (globalThis as { Uint8Array?: unknown }).Uint8Array;
  }
}

/** Loads the esbuild WASM engine once; later calls return the same promise. */
export function initBundler(): Promise<void> {
  if (!initialized) {
    initialized = withNodeUint8Array(async () => {
      const module = (await import("esbuild-wasm/lib/browser.js")) as Esbuild;
      esbuildModule = module;
      await module.initialize(
        precompiledWasm
          ? { wasmModule: precompiledWasm, worker: false }
          : { wasmURL: wasmUrl, worker: false },
      );
    });
  }
  return initialized;
}

/** The engine loaded by `initBundler()`; throws if bundling was attempted before initialisation. */
function engine(): Esbuild {
  if (!esbuildModule) throw new Error("initBundler() must complete before bundleJsx().");
  return esbuildModule;
}

/**
 * Transpiles one JSX source string to a self-contained IIFE.
 *
 * Returns `{ code }` on success or `{ error }` with the offending module name or the
 * `line:column` of a syntax error, so the caller can show the model what to fix.
 */
export async function bundleJsx(
  source: string, mountLab = false,
): Promise<{ code: string } | { error: string }> {
  for (const specifier of referencedModules(source)) {
    if (!ALLOWED_IMPORTS.has(specifier)) {
      return { error: `Import "${specifier}" is not allowed. Only ${[...ALLOWED_IMPORTS].join(", ")} can be imported.` };
    }
  }
  await initBundler();
  // The engine's Go↔JS bridge checks `instanceof Uint8Array` on every buffer it copies, so the
  // whole build — not only the module load — must run under the Node realm (see withNodeUint8Array).
  return withNodeUint8Array(async () => {
    try {
      const esbuild = engine();
      const result = await esbuild.build({
      stdin: {
        contents: mountLab ? LAB_ENTRY : source,
        loader: "jsx",
        resolveDir: ".",
      },
      bundle: true,
      format: "iife",
      // The automatic runtime imports react/jsx-runtime instead of expecting a global
      // React; without this esbuild emits React.createElement for a production build.
      jsx: "automatic",
      target: "es2022",
      write: false,
      plugins: [vendoredPlugin(esbuild, mountLab ? source : undefined)],
      logLevel: "silent",
    });
      return { code: result.outputFiles[0]?.text ?? "" };
    } catch (error) {
      const failure = error as { errors?: Array<{ text?: string; location?: { line?: number; column?: number } }> };
      const located = (issue: { text?: string; location?: { line?: number; column?: number } }) => {
        const where = issue.location && issue.location.line !== undefined && issue.location.column !== undefined
          ? `${issue.location.line}:${issue.location.column}: `
          : "";
        return `${where}${issue.text ?? ""}`.trim();
      };
      const messages = (failure.errors ?? []).slice(0, 3).map(located).filter(Boolean);
      return { error: messages.length ? messages.join("\n") : String(error) };
    }
  });
}

const LAB_ENTRY = `
import { createRoot } from "react-dom/client";
import { useState } from "react";
import Explore from "studio:lab";
function Lab() {
  const [state, setState] = useState({});
  return <Explore state={state} setState={setState} currentStep={0} mode="standard" narrate={() => {}} />;
}
createRoot(document.getElementById("lab-root")).render(<Lab />);
`;

export function labDocument(code: string): string {
  return `<style>
    :root { font: 15px/1.55 system-ui, sans-serif; color: #172f38; background: #fafcfb }
    * { box-sizing: border-box }
    body { margin: 0; overflow-wrap: anywhere }
    .lab-surface { padding: 16px; margin: 8px; background: white; border: 1px solid #d9e5e1; border-radius: 12px }
    input, button, select { font: inherit; accent-color: #147361; max-width: 100% }
    input[type=range] { width: 100% }
    svg { max-width: 100% }
    button { cursor: pointer }
  </style><div id="lab-root"></div><script>${code.replace(/<\/script/gi, "<\\/script")}</script>`;
}
