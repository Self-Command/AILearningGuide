import { act, createElement } from "react";
import "fake-indexeddb/auto";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import { modulesBySlug } from "@app/modules/registry";
import { hydrateUserCourses } from "@app/user-courses/registry-merge";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredCourse } from "@app/user-courses/types";
import type { CoursePackage } from "@app/lib/course-validator/types";
import { defaultPanelDeps, MyCoursesPanel, type MyCoursesPanelDeps } from "./MyCoursesPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const record = (id: string, title: string): StoredCourse =>
  ({
    package: { id, slug: id.replace(/^user-/, ""), title, group: "mine", order: 1000 },
    installedAt: "2027-01-02T00:00:00.000Z",
    provenance: {
      model: "test-model",
      provider: "test-provider",
      structuredRung: "schema",
      startedAt: "",
      updatedAt: "",
      repairRounds: {},
    },
  }) as unknown as StoredCourse;

/** A minimal package that passes `validateCourse` is expensive to build here; the panel only needs
 * the validator's VERDICT, so the test injects the verdict through `deps.validate`. */
const validPackage = { slug: "fresh", title: "Fresh" } as unknown as CoursePackage;
const initialRecords = [record("user-alpha", "Alpha"), record("user-beta", "Beta")];

let container: HTMLDivElement;
let root: Root;

const mount = (overrides: Partial<MyCoursesPanelDeps> = {}) => {
  const deps: MyCoursesPanelDeps = {
    repository: {
      list: async () => [...initialRecords],
      read: async () => null,
      write: async () => undefined,
      delete: async () => undefined,
    },
    validate: () => [],
    install: vi.fn(async () => ({ ok: true as const, record: record("user-fresh", "Fresh") })),
    uninstall: vi.fn(async () => undefined),
    refreshModules: vi.fn(),
    studioPackage: () => validPackage,
    ...overrides,
  };
  act(() => {
    root.render(createElement(MyCoursesPanel, { deps }));
  });
  return deps;
};

const text = () => container.textContent ?? "";
const button = (label: string) =>
  Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((item) => item.textContent?.includes(label));
const click = (element: Element | undefined) =>
  act(() => {
    element!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("MyCoursesPanel", () => {
  it("makes a real installation available immediately without reloading the browser", async () => {
    const deps = defaultPanelDeps();
    try {
      const result = await deps.install(makePackage());
      expect(result.ok).toBe(true);
      deps.refreshModules();
      expect(modulesBySlug.get("my-lab")?.title).toBe("My lab");
    } finally {
      await deps.repository.delete("user-my-lab");
      await hydrateUserCourses(deps.repository);
    }
  });

  it("preserves built-in routes when an edited outline requests an existing slug", async () => {
    const deps = defaultPanelDeps();
    try {
      const result = await deps.install(makePackage({ slug: "attention", folder: "attention" }));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues[0].code).toBe("studio/slug");
    } finally {
      await deps.repository.delete("user-attention");
      await hydrateUserCourses(deps.repository);
    }
  });

  it("stays usable when the course repository cannot be read (private mode, missing folder)", async () => {
    mount({
      repository: {
        list: async () => {
          throw new Error("indexedDB is not defined");
        },
        read: async () => null,
        write: async () => undefined,
        delete: async () => undefined,
      },
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(text()).toContain("Could not read your installed courses");
    expect(text()).toContain("indexedDB is not defined");
    expect(container.querySelector("[role=alert]")).not.toBeNull();
  });

  it("lists the installed courses with their provenance and a validated badge", async () => {
    mount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(text()).toContain("Alpha");
    expect(text()).toContain("Beta");
    expect(text()).toContain("test-model");
    expect(container.querySelectorAll('[data-course-status="validated"]')).toHaveLength(2);
  });

  it("installs the studio's course, refreshes the registry, and reloads the list", async () => {
    const written: StoredCourse[] = [];
    const deps = mount({
      // Mirrors the real adapter: the install writes the record, and the next list() includes it.
      install: vi.fn(async () => {
        const saved = record("user-fresh", "Fresh");
        written.push(saved);
        return { ok: true as const, record: saved };
      }),
      repository: {
        list: async () => [...initialRecords, ...written],
        read: async () => null,
        write: async () => undefined,
        delete: async () => undefined,
      },
    });
    await act(async () => {
      await Promise.resolve();
    });
    await click(button("Install from studio"));
    expect(deps.install).toHaveBeenCalledTimes(1);
    expect(deps.refreshModules).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Fresh");
  });

  it("disables Install from studio and shows the issue count while the course is invalid", async () => {
    mount({ validate: () => [{ code: "lesson/readability", path: "content/simple.mdx", message: "too long" }] });
    await act(async () => {
      await Promise.resolve();
    });
    const install = button("Install from studio");
    expect(install?.disabled).toBe(true);
    expect(text()).toContain("1 issue");
  });

  it("deletes a course after confirmation and refreshes the registry", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const deps = mount();
    await act(async () => {
      await Promise.resolve();
    });
    // Rows render in list order; the first Delete button belongs to the first record (Alpha).
    await click(button("Delete"));
    expect(deps.uninstall).toHaveBeenCalledWith("user-alpha");
    expect(deps.refreshModules).toHaveBeenCalledTimes(1);
  });

  it("keeps the course when the delete confirmation is declined", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const deps = mount();
    await act(async () => {
      await Promise.resolve();
    });
    await click(button("Delete"));
    expect(deps.uninstall).not.toHaveBeenCalled();
  });

  it("surfaces an indexing failure as a visible notice instead of a silent success", async () => {
    mount({
      install: vi.fn(async () => {
        throw new Error("search index unavailable");
      }),
    });
    await act(async () => {
      await Promise.resolve();
    });
    await click(button("Install from studio"));
    expect(text()).toContain("search was not updated");
  });
});
