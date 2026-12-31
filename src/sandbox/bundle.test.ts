import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { bundleJsx as BundleJsx, initBundler as InitBundler } from "./bundler";

/**
 * Two jsdom quirks stand between esbuild-wasm and Vitest, handled here so neither touches
 * production code:
 *  - jsdom's realm has its own `Uint8Array`; Node's `TextEncoder` returns Node's, so
 *    esbuild's `instanceof Uint8Array` checks fail across realms, both at import time and
 *    while its Go runtime shuttles bytes during `transform`. The constructor is swapped for
 *    the whole engine lifetime and restored in `afterAll`, so no other test in this file's
 *    worker sees a foreign realm's typed arrays.
 *  - jsdom's `fetch` is a stub, so the engine is handed the WASM bytes read from the package
 *    instead of fetching them.
 */
let bundleJsx: typeof BundleJsx;
let initBundler: typeof InitBundler;
let realmUint8Array: PropertyDescriptor | undefined;

async function loadBundler(): Promise<void> {
  const { readFile } = await import("node:fs/promises");
  const { createRequire } = await import("node:module");
  const packageRoot = createRequire(import.meta.url)
    .resolve("esbuild-wasm/package.json")
    .replace(/[/\\]package\.json$/, "");
  const wasmBytes = await readFile(`${packageRoot}/esbuild.wasm`);

  realmUint8Array = Object.getOwnPropertyDescriptor(globalThis, "Uint8Array");
  Object.defineProperty(globalThis, "Uint8Array", {
    value: Object.getPrototypeOf(new TextEncoder().encode("")).constructor,
    writable: true,
    configurable: true,
  });
  const bundler = await import("./bundler");
  bundler.setBundlerWasmModule(await WebAssembly.compile(wasmBytes));
  ({ bundleJsx, initBundler } = bundler);
}

describe("bundleJsx", () => {
  beforeAll(async () => {
    await loadBundler();
    await initBundler();
  }, 20_000);
  afterAll(() => {
    if (realmUint8Array) Object.defineProperty(globalThis, "Uint8Array", realmUint8Array);
  });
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
  it("rejects require() of a module outside the allowed set", async () => {
    const result = await bundleJsx("const x = require(\"lodash\"); export default () => <p>{x}</p>;");
    expect("error" in result).toBe(true);
    if ("error" in result) expect(result.error).toMatch(/lodash/);
  });
  it("rejects re-exporting from a module outside the allowed set", async () => {
    const result = await bundleJsx("export { x } from \"lodash\";");
    expect("error" in result).toBe(true);
    if ("error" in result) expect(result.error).toMatch(/lodash/);
  });
  it("rejects a namespace re-export from a module outside the allowed set", async () => {
    const result = await bundleJsx("export * from \"lodash\";");
    expect("error" in result).toBe(true);
    if ("error" in result) expect(result.error).toMatch(/lodash/);
  });
  it("rejects a dynamic import() inside a callback", async () => {
    const result = await bundleJsx("export default () => <button onClick={() => import(\"lodash\")}>x</button>;");
    expect("error" in result).toBe(true);
    if ("error" in result) expect(result.error).toMatch(/lodash/);
  });
});
