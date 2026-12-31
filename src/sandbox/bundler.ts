// The browser entry is used explicitly so Vitest (which resolves the package's Node `main`
// and there rejects `wasmURL`) and the real browser run the identical code path. The package
// has no `exports` map, so the file is addressed directly; its `.d.ts` sits beside it.
// Re-verify this path (and the `.d.ts` beside it) whenever esbuild-wasm is upgraded.
import * as esbuild from "esbuild-wasm/lib/browser.js";
import wasmUrl from "esbuild-wasm/esbuild.wasm?url";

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
  "@app/module-sdk",
]);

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

/**
 * Hands the engine a pre-compiled WASM module instead of letting it fetch the asset URL.
 * Only a runtime whose `fetch` cannot read the URL needs this (Vitest's jsdom `fetch` is a
 * stub); browsers never call it. Must run before the first `initBundler()`.
 */
export function setBundlerWasmModule(wasmModule: WebAssembly.Module): void {
  precompiledWasm = wasmModule;
}

/** Loads the esbuild WASM engine once; later calls return the same promise. */
export function initBundler(): Promise<void> {
  if (!initialized) {
    initialized = esbuild
      .initialize(
        precompiledWasm
          ? { wasmModule: precompiledWasm, worker: false }
          : { wasmURL: wasmUrl, worker: false },
      )
      .then(() => undefined);
  }
  return initialized;
}

/**
 * Transpiles one JSX source string to a self-contained IIFE.
 *
 * Returns `{ code }` on success or `{ error }` with the offending module name or the
 * `line:column` of a syntax error, so the caller can show the model what to fix.
 */
export async function bundleJsx(
  source: string,
): Promise<{ code: string } | { error: string }> {
  for (const specifier of referencedModules(source)) {
    if (!ALLOWED_IMPORTS.has(specifier)) {
      return { error: `Import "${specifier}" is not allowed. Only ${[...ALLOWED_IMPORTS].join(", ")} can be imported.` };
    }
  }
  await initBundler();
  try {
    const result = await esbuild.transform(source, {
      loader: "jsx",
      jsx: "automatic",
      format: "iife",
      target: "es2022",
    });
    return { code: result.code };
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
}
