import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import type { CoursePackage } from "@app/lib/course-validator";
import type { StoredCourse } from "@app/user-courses/types";
import type { Provenance } from "@app/course-studio/types";

/**
 * The export CLI, driven the way a person runs it. The fixture mirrors the Stage 5B e2e course:
 * the validator's valid package with a lab that imports the module SDK, so the compiled
 * `lab.source.ts` carries a real `LabSurface` label.
 */

const CLI = path.resolve(__dirname, "../../../scripts/export-course.mjs");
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

const provenance: Provenance = {
  repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
  model: "test-model",
  provider: "test-provider",
  structuredRung: "schema",
  startedAt: "2027-01-02T00:00:00.000Z",
  updatedAt: "2027-01-02T00:00:00.000Z",
};

function fixturePackage(): CoursePackage {
  const base = makePackage();
  return { ...base, slug: "export-fixture", labSource: LAB_SOURCE, cardInfo: CARD_INFO, source: "user" };
}

let root: string;
let jsonPath: string;
let outDir: string;
let zipPath: string;

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "export-course-"));
  const record: StoredCourse = { package: fixturePackage(), installedAt: "2027-01-02T00:00:00.000Z", provenance };
  jsonPath = path.join(root, "course.json");
  writeFileSync(jsonPath, JSON.stringify(record));
  outDir = path.join(root, "out");
  zipPath = path.join(root, "export.zip");
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const run = (...args: string[]) =>
  spawnSync(process.execPath, [CLI, "--json", jsonPath, ...args], { encoding: "utf8", cwd: path.resolve(__dirname, "../../..") });

const NINE_FILES = [
  "module.ts",
  "Explore.tsx",
  "card-info.ts",
  "scenes.ts",
  "assets.json",
  "lab.source.ts",
  "content/simple.mdx",
  "content/plain.mdx",
  "content/standard.mdx",
];

describe("export-course CLI", () => {
  it("dry-runs by default: lists every file with its first line, writes nothing", () => {
    const result = run("--order", "77", "--group", "foundations");
    expect(result.status).toBe(0);
    for (const file of NINE_FILES) expect(result.stdout, file).toContain(file);
    expect(result.stdout).toContain("Dry run");
    expect(result.stdout).toContain("module-77-export-fixture");
    expect(existsSync(outDir)).toBe(false);
  });

  it("refuses without --order", () => {
    const result = run("--group", "foundations");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/--order/);
  });

  it("refuses a group that is not one of the seven built-in groups", () => {
    const result = run("--order", "77", "--group", "mine");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/group/);
  });

  it("--write refuses an existing module folder without --force", () => {
    mkdirSync(path.join(outDir, "export-fixture"), { recursive: true });
    const result = run("--order", "77", "--group", "foundations", "--write", "--out", outDir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/already exists/);
  });

  it("--write --force writes the nine files plus NEXT_STEPS.md", () => {
    const result = run("--order", "77", "--group", "foundations", "--write", "--force", "--out", outDir);
    expect(result.status, result.stderr).toBe(0);
    const folder = path.join(outDir, "export-fixture");
    for (const file of NINE_FILES) expect(readFileSync(path.join(folder, file), "utf8").length, file).toBeGreaterThan(0);
    const next = readFileSync(path.join(folder, "NEXT_STEPS.md"), "utf8");
    expect(next).toContain("module-77-export-fixture");
    expect(next).toContain("`order`: 77");
    expect(next).toContain("foundations");
    expect(next).toContain("npm run check");
    expect(next).toContain("Progress does not migrate");
    expect(next).toContain("user-export-fixture");
  });

  it("--zip writes a zip holding the nine files and NEXT_STEPS.md", async () => {
    const result = run("--order", "78", "--group", "foundations", "--zip", zipPath);
    expect(result.status, result.stderr).toBe(0);
    const zip = await JSZip.loadAsync(readFileSync(zipPath));
    const names = Object.keys(zip.files).sort();
    expect(names).toEqual([...NINE_FILES, "NEXT_STEPS.md"].sort());
  });
});
