import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import { validateCourse } from "@app/lib/course-validator";
import type { Provenance } from "@app/course-studio/types";
import * as registry from "@app/modules/registry";
import { installCourse, uninstallCourse, type InstallDeps, type UninstallDeps } from "./install";
import { refreshModules } from "@app/modules/registry";
import { setUserCourseCacheForTests } from "./registry-merge";
import type { StoredCourse, UserCourseRepository } from "./types";
import { exportCourseZip, importCourseZip } from "./transfer";

const BUILT_IN_COUNT = 62;

// The bundler lazy-loads esbuild-wasm inside `initBundler()`, so its realm check runs only when
// a bundle is actually built; jsdom's `fetch` is a stub, so the engine is handed the WASM bytes.
beforeAll(async () => {
  const { readFile } = await import("node:fs/promises");
  const { createRequire } = await import("node:module");
  const packageRoot = createRequire(import.meta.url)
    .resolve("esbuild-wasm/package.json")
    .replace(/[/\\]package\.json$/, "");
  const bundler = await import("@app/sandbox/bundler");
  bundler.setBundlerWasmModule(await WebAssembly.compile(await readFile(`${packageRoot}/esbuild.wasm`)));
}, 20_000);

/**
 * A course the studio would hand over: the validator's valid package with a lab that imports the
 * module SDK, so bundling proves the Stage 5B shim path as well. The markdown carries a marker the
 * registry render must show.
 */
const LESSON_MARKER = "A user course lesson written in the studio.";
const LAB_SOURCE = `import { useState } from "react";
import { LabSurface } from "@app/module-sdk";
export default function Explore() {
  const [n, setN] = useState(0);
  return <LabSurface label="Attention heatmap"><button onClick={() => setN(n + 1)}>{n}</button></LabSurface>;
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

function studioPackage() {
  const base = makePackage();
  return {
    ...base,
    labSource: LAB_SOURCE,
    cardInfo: CARD_INFO,
    // The helper's lessons already satisfy every lesson rule; the marker is appended to the first
    // section's prose so the render assertion has text only a user course would carry.
    content: {
      ...base.content,
      simple: base.content.simple.replace("## What it is", `${LESSON_MARKER}\n\n## What it is`),
    },
  };
}

const provenance: Provenance = {
  repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
  model: "test-model",
  provider: "test-provider",
  structuredRung: "schema",
  startedAt: "2027-01-02T00:00:00.000Z",
  updatedAt: "2027-01-02T00:00:00.000Z",
};

/** An in-memory repository and index spy standing in for IndexedDB / the Rust file commands. */
function fakeRepository() {
  const store = new Map<string, StoredCourse>();
  const repository: UserCourseRepository = {
    list: async () => [...store.values()],
    read: async (id) => store.get(id) ?? null,
    write: async (record) => {
      store.set(record.package.id, record);
    },
    delete: async (id) => {
      store.delete(id);
    },
  };
  return { store, repository };
}

/** The registry reads the installed set through this cache, so install/uninstall mirror the real flow. */
function syncCache(store: Map<string, StoredCourse>) {
  setUserCourseCacheForTests([...store.values()]);
  refreshModules();
}

describe("a user course from install to uninstall", () => {
  afterEach(() => {
    setUserCourseCacheForTests([]);
    refreshModules();
  });

  it("installs, renders, bundles, round-trips through a zip, and uninstalls cleanly", async () => {
    const { store, repository } = fakeRepository();
    const indexed: string[] = [];
    const deps: InstallDeps = {
      repository,
      nextOrdinal: () => 0,
      builtInSlugs: new Set(registry.modules.map((module) => module.slug)),
      indexUserCourse: (record) => {
        indexed.push(record.package.id);
      },
      provenance,
    };

    expect(registry.modules).toHaveLength(BUILT_IN_COUNT);
    const installed = await installCourse(studioPackage(), deps);
    expect(installed.ok, installed.ok ? "" : JSON.stringify(installed.issues)).toBe(true);
    if (!installed.ok) return;
    expect(indexed).toEqual([installed.record.package.id]);
    syncCache(store);

    // The registry now lists it, after every built-in, and the id resolves.
    expect(registry.modules).toHaveLength(BUILT_IN_COUNT + 1);
    const merged = registry.modules[registry.modules.length - 1];
    expect(merged.id).toBe(installed.record.package.id);
    expect(merged.group).toBe("mine");
    expect(registry.modulesById.get(installed.record.package.id)).toBe(merged);

    // The lesson is rendered from markdown through the registry's content component.
    const html = renderToStaticMarkup(createElement(merged.content.simple));
    expect(html).toContain(LESSON_MARKER);

    // The lab bundles for real through the module-SDK shim.
    const { bundleJsx, initBundler } = await import("@app/sandbox/bundler");
    await initBundler();
    const bundled = await bundleJsx(installed.record.package.labSource);
    expect("error" in bundled && bundled.error).toBe(false);
    expect("code" in bundled && bundled.code).toContain("lab-surface");

    // Export → import keeps the course valid.
    const blob = await exportCourseZip(installed.record);
    const imported = await importCourseZip(blob);
    expect(imported.ok, imported.ok ? "" : JSON.stringify(imported.issues)).toBe(true);
    if (imported.ok) expect(validateCourse(imported.package)).toEqual([]);

    // Uninstall runs cascade → index → repository, and the registry returns to the built-ins.
    const order: string[] = [];
    const uninstallDeps: UninstallDeps = {
      repository,
      cascade: (id) => {
        order.push(`cascade:${id}`);
      },
      removeFromIndex: (id) => {
        order.push(`index:${id}`);
      },
    };
    await uninstallCourse(installed.record.package.id, uninstallDeps);
    expect(order).toEqual([
      `cascade:${installed.record.package.id}`,
      `index:${installed.record.package.id}`,
    ]);
    expect(store.size).toBe(0);
    syncCache(store);
    expect(registry.modules).toHaveLength(BUILT_IN_COUNT);
    expect(registry.modules.every((module) => module.group !== "mine")).toBe(true);
  });
});
