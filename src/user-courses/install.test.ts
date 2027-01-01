import { describe, expect, it } from "vitest";
import type { CoursePackage } from "@app/lib/course-validator";
import { validateCourse } from "@app/lib/course-validator";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import type { Provenance } from "@app/course-studio/types";
import { installCourse, uninstallCourse } from "./install";
import type { StoredCourse, UserCourseRepository } from "./types";

const provenance: Provenance = {
  model: "test-model",
  provider: "test",
  structuredRung: "schema",
  startedAt: "2027-01-02T00:00:00.000Z",
  updatedAt: "2027-01-02T00:00:00.000Z",
  repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
};

/** An in-memory repository with the exact interface Task 3 will implement on disk. */
function fakeRepository(initial: StoredCourse[] = []) {
  const store = new Map(initial.map((record) => [record.package.id, record] as const));
  const log: string[] = [];
  const repository: UserCourseRepository & { log: string[]; store: Map<string, StoredCourse> } = {
    log,
    store,
    list: async () => {
      log.push("repository.list");
      return [...store.values()];
    },
    read: async (id) => store.get(id) ?? null,
    write: async (record) => {
      log.push(`repository.write:${record.package.id}`);
      store.set(record.package.id, record);
    },
    delete: async (id) => {
      log.push(`repository.delete:${id}`);
      store.delete(id);
    },
  };
  return repository;
}

/** A package a learner could install: valid, slug-free of built-ins, `source: "user"`. */
function installablePackage(overrides: Partial<CoursePackage> = {}): CoursePackage {
  const base = makePackage();
  return {
    ...base,
    slug: "my-first-course",
    folder: "my-first-course",
    source: "user",
    ...overrides,
  };
}

function installDeps(repository: ReturnType<typeof fakeRepository>, builtInSlugs = new Set<string>()) {
  const indexed: string[] = [];
  let ordinal = 0;
  return {
    deps: {
      repository,
      nextOrdinal: () => ordinal++,
      builtInSlugs,
      provenance,
      indexUserCourse: (record: StoredCourse) => {
        indexed.push(record.package.id);
      },
    },
    indexed,
  };
}

describe("installCourse", () => {
  it("installs a valid package under the user- id and the 1000+ order range", async () => {
    const repository = fakeRepository();
    const { deps, indexed } = installDeps(repository);
    const result = await installCourse(installablePackage(), deps);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.package.id).toBe("user-my-first-course");
    expect(result.record.package.order).toBe(1000);
    expect(result.record.package.group).toBe("mine");
    expect(result.record.package.source).toBe("user");
    expect(result.record.package.folder).toBe("my-first-course");
    expect(result.record.provenance).toEqual(provenance);
    expect(result.record.installedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // The assigned package must still satisfy every course rule.
    expect(validateCourse(result.record.package)).toEqual([]);
    expect(repository.store.get("user-my-first-course")).toEqual(result.record);
    expect(indexed).toEqual(["user-my-first-course"]);
  });

  it("rejects an invalid package with the validator's issues and writes nothing", async () => {
    const repository = fakeRepository();
    const { deps } = installDeps(repository);
    const pkg = installablePackage({ objectives: ["only one"] });
    const expected = validateCourse(pkg);
    expect(expected.length).toBeGreaterThan(0);

    const result = await installCourse(pkg, deps);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual(expected);
    expect(repository.store.size).toBe(0);
    expect(repository.log).not.toContain("repository.write:user-my-first-course");
  });

  it("rejects a slug that collides with a built-in lab", async () => {
    const repository = fakeRepository();
    const { deps } = installDeps(repository, new Set(["attention"]));
    const result = await installCourse(installablePackage({ slug: "attention", folder: "attention" }), deps);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.code)).toEqual(["studio/slug"]);
    expect(result.issues[0].message).toContain("attention");
    expect(repository.store.size).toBe(0);
  });

  it("rejects a slug that is already installed as a user course", async () => {
    const first = await installCourse(installablePackage(), installDeps(fakeRepository()).deps);
    expect(first.ok).toBe(true);
    const repository = fakeRepository(first.ok ? [first.record] : []);
    const { deps } = installDeps(repository);

    const second = await installCourse(installablePackage(), deps);

    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.issues.map((issue) => issue.code)).toEqual(["studio/slug"]);
    expect(repository.store.size).toBe(1);
  });

  it("assigns consecutive ordinals so two courses never share an order", async () => {
    const repository = fakeRepository();
    const { deps } = installDeps(repository);
    const first = await installCourse(installablePackage(), deps);
    const second = await installCourse(installablePackage({ slug: "second-course", folder: "second-course" }), deps);

    expect(first.ok && second.ok).toBe(true);
    expect(first.ok && first.record.package.order).toBe(1000);
    expect(second.ok && second.record.package.order).toBe(1001);
  });
});

describe("uninstallCourse", () => {
  it("cascades, removes from the index, then deletes the record, in that order", async () => {
    const repository = fakeRepository();
    const order: string[] = [];
    await installCourse(installablePackage(), installDeps(repository).deps);

    await uninstallCourse("user-my-first-course", {
      repository,
      cascade: async (id) => {
        order.push(`cascade:${id}`);
      },
      removeFromIndex: async (id) => {
        order.push(`removeFromIndex:${id}`);
      },
    });

    expect(order).toEqual(["cascade:user-my-first-course", "removeFromIndex:user-my-first-course"]);
    expect(repository.log.at(-1)).toBe("repository.delete:user-my-first-course");
    expect(repository.store.size).toBe(0);
  });
});
