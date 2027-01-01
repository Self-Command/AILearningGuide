// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeUserCourseDb,
  desktopUserCourseRepository,
  webUserCourseRepository,
} from "./user-course-repository";
import type { StoredCourse } from "@app/user-courses/types";
import type { CoursePackage } from "@app/lib/course-validator";

const DB = "discover-ai-courses-test";

/** A minimal valid-shaped package; the repository never validates, it only stores. */
const pkg = (slug: string): CoursePackage =>
  ({
    id: `user-${slug}`,
    slug,
    folder: slug,
    title: slug,
    group: "mine",
    order: 1000,
    icon: "CircleDot",
    prerequisites: [],
    objectives: ["a", "b", "c"],
    glossary: Array.from({ length: 6 }, (_, i) => ({ term: `t${i}`, definition: "d" })),
    steps: ["One", "Two", "Three"],
    stepInstructions: ["do one", "do two", "do three"],
    stateVersion: 1,
    checkpoint: [],
    content: { simple: "s", plain: "p", standard: "st" },
    cardInfo: {},
    labSource: "",
    source: "user",
  }) as CoursePackage;

const record = (slug: string, installedAt: string): StoredCourse => ({
  package: pkg(slug),
  installedAt,
  provenance: {
    model: "m",
    provider: "p",
    structuredRung: "schema",
    startedAt: installedAt,
    updatedAt: installedAt,
    repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
  },
});

afterEach(async () => {
  await closeUserCourseDb(DB);
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(DB);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
});

describe("webUserCourseRepository", () => {
  it("round-trips a record", async () => {
    const repo = webUserCourseRepository(DB);
    await repo.write(record("alpha", "2027-01-02T10:00:00.000Z"));
    const read = await repo.read("user-alpha");
    expect(read?.package.title).toBe("alpha");
    expect(read?.installedAt).toBe("2027-01-02T10:00:00.000Z");
    await repo.delete("user-alpha");
    expect(await repo.read("user-alpha")).toBeNull();
  });

  it("lists newest-first and returns null for an unknown id", async () => {
    const repo = webUserCourseRepository(DB);
    await repo.write(record("older", "2027-01-02T10:00:00.000Z"));
    await repo.write(record("newer", "2027-01-02T11:00:00.000Z"));
    expect((await repo.list()).map((item) => item.package.slug)).toEqual(["newer", "older"]);
    expect(await repo.read("user-nope")).toBeNull();
  });

  it("overwrites a record with the same id", async () => {
    const repo = webUserCourseRepository(DB);
    await repo.write(record("alpha", "2027-01-02T10:00:00.000Z"));
    await repo.write(record("alpha", "2027-01-02T12:00:00.000Z"));
    const all = await repo.list();
    expect(all).toHaveLength(1);
    expect(all[0].installedAt).toBe("2027-01-02T12:00:00.000Z");
  });
});

describe("desktopUserCourseRepository", () => {
  it("maps to the Rust commands with the agreed argument shapes", async () => {
    const calls: Array<[string, unknown]> = [];
    const invoke = vi.fn(async (cmd: string, args?: unknown) => {
      calls.push([cmd, args]);
      if (cmd === "user_course_list") return ["user-alpha", "user-beta"];
      if (cmd === "user_course_read") {
        const id = (args as { id: string }).id.replace(/^user-/, "");
        return JSON.stringify(record(id, "2027-01-02T10:00:00.000Z"));
      }
      return undefined;
    });
    const repo = desktopUserCourseRepository(invoke as never);
    const listed = await repo.list();
    expect(calls[0]).toEqual(["user_course_list", undefined]);
    expect(calls[1]).toEqual(["user_course_read", { id: "user-alpha" }]);
    expect(calls[2]).toEqual(["user_course_read", { id: "user-beta" }]);
    expect(listed.map((item) => item.package.slug)).toEqual(["alpha", "beta"]);
    expect((await repo.read("user-alpha"))?.package.slug).toBe("alpha");
    await repo.write(record("gamma", "2027-01-02T13:00:00.000Z"));
    const [, writeArgs] = calls.at(-1)!;
    expect(writeArgs).toEqual({
      id: "user-gamma",
      json: expect.stringContaining('"user-gamma"'),
    });
    await repo.delete("user-alpha");
    expect(calls.at(-1)).toEqual(["user_course_delete", { id: "user-alpha" }]);
  });

  it("skips a course whose JSON does not parse", async () => {
    const invoke = vi.fn(async (cmd: string) =>
      cmd === "user_course_list" ? ["user-bad"] : "{not json",
    );
    const repo = desktopUserCourseRepository(invoke as never);
    expect(await repo.list()).toEqual([]);
    expect(await repo.read("user-bad")).toBeNull();
  });
});
