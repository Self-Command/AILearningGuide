import { act } from "@testing-library/react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import type { CoursePackage } from "@app/lib/course-validator";
import { ExportSourceButton } from "./ExportSourceButton";

/**
 * The Settings action that compiles an installed course into module source and downloads it as a
 * zip. The group select offers the seven built-in groups (a `mine` course is exported INTO one);
 * `order` is required because `check-modules.mjs` rejects a module without a unique positive one.
 */

const LAB_SOURCE = `import { LabSurface } from "@app/module-sdk";
export default function Explore() {
  return <LabSurface label="Attention heatmap"><button>0</button></LabSurface>;
}`;
const CARD_INFO = {
  "Attention heatmap": {
    title: "Every query–key route at once",
    summary: "One cell per query and key pair, shaded by the weight the model gives that route after softmax.",
    whatYouSee: ["One row per query.", "One column per key."],
    howItWorks: ["Scores are divided by the square root of the head dimension.", "Softmax turns them into shares."],
    limits: ["In this lab: the sentence is fixed.", "In general: attention is not an explanation."],
  },
};

/** jsdom's Blob has no `arrayBuffer()`; read the bytes through a FileReader like Stage 5C did. */
function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function package_(): CoursePackage {
  return { ...makePackage(), slug: "export-button", labSource: LAB_SOURCE, cardInfo: CARD_INFO, source: "user" };
}

let createObjectURL: ReturnType<typeof vi.fn>;
let blobs: Blob[];

beforeEach(() => {
  blobs = [];
  createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return "blob:export";
  });
  Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ExportSourceButton", () => {
  it("offers the seven built-in groups and refuses an order below 1", () => {
    render(<ExportSourceButton pkg={package_()} />);
    fireEvent.click(screen.getByRole("button", { name: /export as source/i }));
    const select = screen.getByLabelText(/group/i) as HTMLSelectElement;
    const ids = Array.from(select.options).map((option) => option.value);
    expect(ids).toEqual([
      "groundwork",
      "foundations",
      "inside-models",
      "building-with-models",
      "frontiers",
      "pretraining",
      "training-adapting",
    ]);
    fireEvent.change(screen.getByLabelText(/order/i), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: /^download$/i }).hasAttribute("disabled")).toBe(true);
  });

  it("compiles with module-<order>-<slug> and downloads a zip of the nine files plus NEXT_STEPS.md", async () => {
    render(<ExportSourceButton pkg={package_()} />);
    fireEvent.click(screen.getByRole("button", { name: /export as source/i }));
    fireEvent.change(screen.getByLabelText(/order/i), { target: { value: "77" } });
    fireEvent.change(screen.getByLabelText(/group/i), { target: { value: "foundations" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^download$/i }));
    });
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    expect(createObjectURL.mock.calls[0][0]).toBeInstanceOf(Blob);
    const zip = await JSZip.loadAsync(await blobBytes(blobs[0]));
    const names = Object.keys(zip.files).sort();
    expect(names).toEqual(
      [
        "Explore.tsx",
        "NEXT_STEPS.md",
        "assets.json",
        "card-info.ts",
        "content/plain.mdx",
        "content/simple.mdx",
        "content/standard.mdx",
        "lab.source.ts",
        "module.ts",
        "scenes.ts",
      ].sort(),
    );
    const moduleTs = await zip.file("module.ts")!.async("string");
    expect(moduleTs).toContain('id: "module-77-export-button"');
    expect(moduleTs).toContain('group: "foundations"');
    expect(await zip.file("NEXT_STEPS.md")!.async("string")).toContain("Progress does not migrate");
  });
});
