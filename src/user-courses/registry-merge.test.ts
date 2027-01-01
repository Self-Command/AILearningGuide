import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import type { StoredCourse } from "./types";
import {
  hydrateUserCourses,
  setUserCourseCacheForTests,
  toRegisteredModule,
  userCourseModules,
} from "./registry-merge";
import * as registry from "@app/modules/registry";

const BUILT_IN_COUNT = 62;

let nextOrdinal = 0;

function stored(overrides: Partial<StoredCourse["package"]> = {}): StoredCourse {
  const pkg = makePackage({ ...overrides });
  return {
    package: {
      ...pkg,
      id: `user-${pkg.slug}`,
      // Mirrors installCourse: each install takes the next ordinal so orders never collide.
      order: 1000 + nextOrdinal++,
      group: "mine",
      source: "user",
      folder: pkg.slug,
      content: {
        ...pkg.content,
        simple: "## The big picture\n\nA user course lesson written in the studio.\n",
      },
    },
    installedAt: "2027-01-02T00:00:00.000Z",
    provenance: {
      model: "test-model",
      provider: "test-provider",
      structuredRung: "schema",
      startedAt: "2027-01-02T00:00:00.000Z",
      updatedAt: "2027-01-02T00:00:00.000Z",
      repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
    },
  };
}

describe("user course registry merge", () => {
  afterEach(() => {
    setUserCourseCacheForTests([]);
    nextOrdinal = 0;
  });

  it("merges nothing when the cache is empty, leaving the built-ins byte-identical", () => {
    setUserCourseCacheForTests([]);
    expect(registry.modules).toHaveLength(BUILT_IN_COUNT);
    expect(registry.modules.every((module) => module.group !== "mine")).toBe(true);
    expect(registry.modules.map((module) => module.order)).toEqual(
      [...registry.modules.map((module) => module.order)].sort((a, b) => a - b),
    );
  });

  it("appends a cached course after every built-in and wraps its lesson", () => {
    const record = stored();
    setUserCourseCacheForTests([record]);
    expect(registry.modules).toHaveLength(BUILT_IN_COUNT + 1);
    const merged = registry.modules[registry.modules.length - 1];
    expect(merged.id).toBe(record.package.id);
    expect(merged.group).toBe("mine");
    expect(merged.order).toBe(1000);
    expect(merged.order).toBeGreaterThan(registry.modules[BUILT_IN_COUNT - 1].order);
    const html = renderToStaticMarkup(createElement(merged.content.simple));
    expect(html).toContain("A user course lesson written in the studio.");
  });

  it("sorts the merged array by order so a user course never precedes a built-in", () => {
    setUserCourseCacheForTests([stored()]);
    const orders = registry.modules.map((module) => module.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
  });

  it("hydrates from the repository, newest first, and refreshes the registry", async () => {
    const older = stored();
    const newer = stored({ slug: "newer-course", title: "Newer course" });
    newer.installedAt = "2027-01-03T00:00:00.000Z";
    const list = vi.fn(async () => [older, newer]);
    await hydrateUserCourses({ list, read: async () => null, write: async () => {}, delete: async () => {} } as never);
    expect(list).toHaveBeenCalledOnce();
    expect(userCourseModules().map((module) => module.id)).toEqual([newer.package.id, older.package.id]);
    expect(registry.modulesById.get(newer.package.id)).toBeDefined();
  });

  it("starts with no user courses when hydration throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const list = vi.fn(async () => {
      throw new Error("IndexedDB is not available");
    });
    await expect(
      hydrateUserCourses({ list, read: async () => null, write: async () => {}, delete: async () => {} } as never),
    ).resolves.toBeUndefined();
    expect(userCourseModules()).toEqual([]);
    expect(registry.modules).toHaveLength(BUILT_IN_COUNT);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("refreshModules reassigns the arrays and maps and bumps the version", () => {
    const before = registry.modules;
    const beforeById = registry.modulesById;
    const version = registry.modulesVersion;
    setUserCourseCacheForTests([stored()]);
    // setUserCourseCacheForTests already refreshed once (cache change -> refresh); a second
    // explicit refresh is what an install does after writing, and must bump the version again.
    const afterSeed = registry.modulesVersion;
    expect(registry.modules).not.toBe(before);
    expect(registry.modulesById).not.toBe(beforeById);
    expect(afterSeed).toBe(version + 1);
    registry.refreshModules();
    expect(registry.modulesVersion).toBe(afterSeed + 1);
    expect(registry.modules).toHaveLength(BUILT_IN_COUNT + 1);
  });

  it("toRegisteredModule binds the lab source and keeps state JSON-safe", () => {
    const record = stored({ labSource: "export default () => <p>lab</p>;" });
    const module = toRegisteredModule(record);
    expect(module.serializeState({ a: 1 })).toBe('{"a":1}');
    expect(module.hydrateState("not json")).toEqual({});
    expect(module.hydrateState('{"a":1}')).toEqual({ a: 1 });
    expect(module.initialState).toEqual({});
    expect(module.estimatedMinutes).toBe(10 + 2 * record.package.steps.length);
  });
});
