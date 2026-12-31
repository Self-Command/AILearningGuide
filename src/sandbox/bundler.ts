// The browser entry is used explicitly so Vitest (which resolves the package's Node `main`
// and there rejects `wasmURL`) and the real browser run the identical code path. The package
// has no `exports` map, so the file is addressed directly; its `.d.ts` sits beside it.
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

/** `import x from "m"`, `import { a } from "m"`, `import * as x from "m"`, or `import "m"`. */
const IMPORT_PATTERN = /\bimport\s+(?:[^"'()]*?\s+from\s+)?["']([^"']+)["']/g;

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
  for (const match of source.matchAll(IMPORT_PATTERN)) {
    const specifier = match[1];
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
    const first = failure.errors?.[0];
    const location = first?.location;
    const where = location && location.line !== undefined && location.column !== undefined
      ? `${location.line}:${location.column}: `
      : "";
    return { error: `${where}${first?.text ?? String(error)}` };
  }
}
