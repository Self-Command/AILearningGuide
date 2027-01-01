import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { CourseCardInfo } from "@app/lib/course-validator/types";

/**
 * `LabPreview` imports the bundler at module scope, and esbuild-wasm checks
 * `new TextEncoder().encode("") instanceof Uint8Array` when ITS module loads — before any
 * `beforeAll` can run. `vi.hoisted` runs before this file's static imports are evaluated, so the
 * swap lands first; `LabPreview` itself is then imported dynamically. (Same fix as
 * `StudioPanel.test.tsx` and stage 0's `bundle.test.ts`.)
 */
const realm = vi.hoisted(() => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Uint8Array");
  Object.defineProperty(globalThis, "Uint8Array", {
    value: Object.getPrototypeOf(new TextEncoder().encode("")).constructor,
    writable: true,
    configurable: true,
  });
  return descriptor;
});

let LabPreview: typeof import("./LabPreview").LabPreview;

beforeAll(async () => {
  const { readFile } = await import("node:fs/promises");
  const { createRequire } = await import("node:module");
  const packageRoot = createRequire(import.meta.url)
    .resolve("esbuild-wasm/package.json")
    .replace(/[/\\]package\.json$/, "");
  const wasmBytes = await readFile(`${packageRoot}/esbuild.wasm`);
  const bundler = await import("@app/sandbox/bundler");
  bundler.setBundlerWasmModule(await WebAssembly.compile(wasmBytes));
  ({ LabPreview } = await import("./LabPreview"));
}, 20_000);

afterAll(() => {
  if (realm) Object.defineProperty(globalThis, "Uint8Array", realm);
});

afterEach(cleanup);

const goodSource = `import { useState } from "react";
const LabSurface = ({ label, children }) => <section data-lab-surface={label}>{children}</section>;
export default function Explore() {
  const [n, setN] = useState(0);
  return <LabSurface label="Heatmap"><button onClick={() => setN(n + 1)}>{n}</button></LabSurface>;
}`;

const badSource = `export default function Explore() {
  return <LabSurface label="Heatmap"><p>cells</p></LabSurface>;
`;

const cardInfo = (label: string): CourseCardInfo => ({
  title: `${label} card`,
  summary: `${label} shows the mechanism the lesson describes, with every readout tied to a control the learner can move.`,
  whatYouSee: ["One axis per token.", "A cell shade per weight."],
  howItWorks: ["Scores are divided by the square root of the head dimension.", "Softmax turns them into shares."],
  limits: ["In this lab: the sentence is fixed.", "In general: attention is not an explanation."],
});

describe("LabPreview", () => {
  it("renders the sandboxed frame once the lab bundles", async () => {
    render(<LabPreview source={goodSource} cardInfo={{ Heatmap: cardInfo("Heatmap") }} onRegenerate={vi.fn()} />);
    await waitFor(
      () => {
        const frame = document.querySelector("iframe");
        expect(frame).not.toBeNull();
        expect(frame!.getAttribute("sandbox")).toBe("allow-scripts");
      },
      { timeout: 20_000 },
    );
    await waitFor(() => expect(screen.getByText(/lab ready/i)).toBeTruthy());
    expect(document.querySelector('[data-lab-coverage="Heatmap"]')?.textContent).toMatch(/✓/);
  });

  it("shows the bundler error and a regenerate button instead of a frame", async () => {
    const onRegenerate = vi.fn();
    render(<LabPreview source={badSource} cardInfo={{}} onRegenerate={onRegenerate} />);
    await waitFor(() => expect(screen.getByText(/unexpected|error/i)).toBeTruthy(), { timeout: 20_000 });
    expect(document.querySelector("iframe")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /regenerate lab/i }));
    expect(onRegenerate).toHaveBeenCalledOnce();
  });

  it("lists card-info coverage with a cross for a label that lacks both limits", async () => {
    const partial: CourseCardInfo = { ...cardInfo("Heatmap"), limits: ["In this lab: only this one"] };
    render(<LabPreview source={goodSource} cardInfo={{ Heatmap: partial }} onRegenerate={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/lab ready/i)).toBeTruthy(), { timeout: 20_000 });
    expect(document.querySelector('[data-lab-coverage="Heatmap"]')?.textContent).toMatch(/✗/);
  });
});
