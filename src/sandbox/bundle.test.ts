import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { bundleJsx as BundleJsx, initBundler as InitBundler } from "./bundler";
import { LabSurface } from "./vendor-module-sdk";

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
    expect("error" in result && result.error).toBeFalsy();
    // The bundle must be self-contained: React is bundled in, so nothing may be left
    // as a runtime require() the sandbox frame (which has none) would fail to satisfy.
    expect("code" in result && result.code).toMatch(/\bfunction\b|\bvar\b/);
    expect("code" in result && result.code).not.toMatch(/\brequire\s*\(/);
  });
  it("bundles React into the output so the frame needs no loader", async () => {
    const result = await bundleJsx('import { useState } from "react";\nimport { createRoot } from "react-dom/client";\nconst App = () => <p>{useState(0)[0]}</p>;\ncreateRoot(document.body).render(<App />);');
    expect("error" in result && result.error).toBeFalsy();
    expect("code" in result && result.code.length).toBeGreaterThan(100_000);
    expect("code" in result && result.code).not.toMatch(/\brequire\s*\(/);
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
  it("resolves @app/module-sdk to the vendored shim and bundles it in", async () => {
    const result = await bundleJsx(
      'import { LabSurface, RangeControl } from "@app/module-sdk";\nexport default () => <LabSurface label="Heatmap"><RangeControl label="Rate" value={1} min={0} max={2} step={0.5} onChange={() => {}} /></LabSurface>;',
    );
    expect("error" in result && result.error).toBeFalsy();
    // The shim's primitives are inlined (its LabSurface writes the data attribute the host
    // scans for) and nothing is left as a runtime require().
    expect("code" in result && result.code).toContain("data-lab-surface");
    expect("code" in result && result.code).not.toMatch(/\brequire\s*\(/);
  });
  it("rejects a name the shim does not export", async () => {
    const result = await bundleJsx('import { useTeachingTransformer } from "@app/module-sdk";\nexport default () => <p>{useTeachingTransformer}</p>;');
    expect("error" in result).toBe(true);
    if ("error" in result) {
      // The shim is a real ES module, so esbuild names the missing export rather than
      // silently resolving it to undefined.
      expect(result.error).toMatch(/useTeachingTransformer/);
      expect(result.error).toMatch(/No matching export/i);
    }
  });
  it("renders LabSurface without a CardInfoProvider", () => {
    const html = renderToStaticMarkup(
      createElement(LabSurface, { label: "Bare card", children: createElement("p", null, "inside") }),
    );
    expect(html).toContain('data-lab-surface="Bare card"');
    // No registered explanation means no info trigger, and no crash.
    expect(html).not.toContain("card-info-trigger");
    expect(html).toContain("inside");
  });
});
