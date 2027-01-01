import { beforeEach, describe, expect, it, vi } from "vitest";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import { setUserCourseCacheForTests } from "./registry-merge";
import type { StoredCourse } from "./types";
import { allUserSearchDocuments, userSearchDocuments } from "./search";
import { mergeSearchHits, querySearchIndex } from "@app/search/client";
import { searchDocuments } from "@app/search/query";
import { bundledSearchDocuments } from "@app/search/client";

/**
 * A term that appears in no built-in lesson, glossary term, step or card, so a hit can only
 * come from the user course.
 */
const UNIQUE_TERM = "zorbulon";

function stored(): StoredCourse {
  const pkg = makePackage();
  return {
    package: {
      ...pkg,
      id: "user-zorbulon-basics",
      slug: "zorbulon-basics",
      title: "Zorbulon Basics",
      order: 1000,
      group: "mine",
      source: "user",
      folder: "zorbulon-basics",
      objectives: [...pkg.objectives, `Explain what a ${UNIQUE_TERM} is`],
      glossary: [
        ...pkg.glossary,
        { term: "Zorbulon", definition: `A ${UNIQUE_TERM} is the imaginary unit this test course teaches.` },
      ],
      content: {
        ...pkg.content,
        standard: pkg.content.standard.replace(
          "## What it is",
          `## What it is\n\nA ${UNIQUE_TERM} is the imaginary unit this lesson is about.`,
        ),
      },
      cardInfo: {
        ...pkg.cardInfo,
        Heatmap: {
          title: "The zorbulon heatmap",
          summary: "Shows every zorbulon value at once.",
          whatYouSee: [`Each ${UNIQUE_TERM} cell`, "A colour scale"],
          howItWorks: ["Reads the table", "Maps value to colour"],
          limits: ["In this lab: synthetic", "In general: real tables differ"],
        },
      },
    },
    installedAt: "2027-01-02T00:00:00.000Z",
    provenance: {
      model: "test-model",
      provider: "test",
      structuredRung: "schema",
      startedAt: "2027-01-02T00:00:00.000Z",
      updatedAt: "2027-01-02T00:00:00.000Z",
      repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
    },
  };
}

describe("userSearchDocuments", () => {
  it("builds the same document kinds as the packaged index, under a user: prefix", () => {
    const docs = userSearchDocuments(stored());
    const byKind = new Map<string, typeof docs>();
    for (const doc of docs) byKind.set(doc.kind, [...(byKind.get(doc.kind) ?? []), doc]);

    expect(docs.every((doc) => doc.id.startsWith("user:zorbulon-basics:"))).toBe(true);
    expect(docs.every((doc) => doc.groupId === "mine")).toBe(true);
    expect(docs.every((doc) => doc.moduleId === "user-zorbulon-basics")).toBe(true);
    expect(docs.every((doc) => doc.moduleSlug === "zorbulon-basics")).toBe(true);

    expect(byKind.get("module")).toHaveLength(1);
    expect(byKind.get("module")![0].rankBoost).toBe(3);
    expect(byKind.get("step")).toHaveLength(3);
    expect(byKind.get("step")![0].stepIndex).toBe(0);
    expect(byKind.get("step")![0].rankBoost).toBe(1.8);
    expect(byKind.get("glossary")).toHaveLength(7);
    expect(byKind.get("glossary")![0].rankBoost).toBe(2.2);
    expect(byKind.get("checkpoint")).toHaveLength(3);
    expect(byKind.get("checkpoint")![0].rankBoost).toBe(1.4);
    // One learn document per `##` heading per mode: the fixture has the seven headings.
    expect(byKind.get("learn")).toHaveLength(21);
    expect(byKind.get("learn")![0].rankBoost).toBe(1.15);
    expect(byKind.get("card")).toHaveLength(1);
    expect(byKind.get("card")![0].cardLabel).toBe("Heatmap");
    expect(byKind.get("card")![0].rankBoost).toBe(1.55);
  });

  it("keeps every id distinct and never shaped like a built-in id", () => {
    const docs = userSearchDocuments(stored());
    expect(new Set(docs.map((doc) => doc.id)).size).toBe(docs.length);
    expect(docs.some((doc) => doc.id.startsWith("module:"))).toBe(false);
  });

  it("flattens every installed course", () => {
    setUserCourseCacheForTests([stored()]);
    expect(allUserSearchDocuments().length).toBe(userSearchDocuments(stored()).length);
    setUserCourseCacheForTests([]);
    expect(allUserSearchDocuments()).toEqual([]);
  });
});

describe("querySearchIndex merges user hits on the web", () => {
  beforeEach(() => {
    setUserCourseCacheForTests([]);
  });

  it("finds a term unique to an installed course that the packaged index does not have", async () => {
    expect(searchDocuments(bundledSearchDocuments(), UNIQUE_TERM, 8)).toEqual([]);
    setUserCourseCacheForTests([stored()]);
    const hits = await querySearchIndex(UNIQUE_TERM, 8);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.id.startsWith("user:zorbulon-basics:"))).toBe(true);
  });

  it("drops a course's documents once it is uninstalled", async () => {
    setUserCourseCacheForTests([stored()]);
    expect((await querySearchIndex(UNIQUE_TERM, 8)).length).toBeGreaterThan(0);
    setUserCourseCacheForTests([]);
    expect(await querySearchIndex(UNIQUE_TERM, 8)).toEqual([]);
  });

  it("dedupes by id: the higher score wins and a tie goes to the user hit", () => {
    const doc = userSearchDocuments(stored()).find((item) => item.kind === "module")!;
    const sameId = "user:zorbulon-basics:module";
    const higherUser = mergeSearchHits(
      [{ ...doc, id: sameId, score: 1, snippet: "" }],
      [{ ...doc, id: sameId, score: 5, snippet: "" }],
      8,
    );
    expect(higherUser).toHaveLength(1);
    expect(higherUser[0].score).toBe(5);

    const higherPackaged = mergeSearchHits(
      [{ ...doc, id: sameId, score: 7, snippet: "" }],
      [{ ...doc, id: sameId, score: 2, snippet: "" }],
      8,
    );
    expect(higherPackaged).toHaveLength(1);
    expect(higherPackaged[0].score).toBe(7);

    // A tie keeps the user hit: the later entry in the merge order replaces the earlier one
    // on `>=`, and the user list is merged second.
    const tie = mergeSearchHits(
      [{ ...doc, id: sameId, score: 3, snippet: "packaged" }],
      [{ ...doc, id: sameId, score: 3, snippet: "user" }],
      8,
    );
    expect(tie).toHaveLength(1);
    expect(tie[0].snippet).toBe("user");
  });
});

describe("the desktop runtime asks Rust for the user index", () => {
  it("invokes search_user_content with the query and limit and merges the result", async () => {
    const userHit = { ...userSearchDocuments(stored())[0], score: 2, snippet: "" };
    const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
      if (command === "search_user_content") return [userHit];
      if (command === "search_content") return [];
      return undefined;
    });
    const { desktopLocalRuntime } = await import("@app/platform/local-runtime");
    const hits = await desktopLocalRuntime(invoke as never).searchContent(UNIQUE_TERM, 8);
    expect(hits.map((hit) => hit.id)).toEqual([userHit.id]);
    expect(invoke).toHaveBeenCalledWith("search_user_content", { query: UNIQUE_TERM, limit: 8 });
  });
});
