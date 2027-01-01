import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { StudioState } from "../types";
import { StructuredOutputError, type generateStructured } from "../structured";

import { runResearch } from "./research";

const reference = (title: string, url: string) => ({
  authors: "A et al.",
  title,
  source: "Somewhere",
  year: 2020,
  url,
  note: "n",
});

const seven = (overrides: Record<number, Partial<ReturnType<typeof reference>>> = {}) =>
  Array.from({ length: 7 }, (_, i) => reference(`Ref ${i}`, `https://example.com/${i}`)).map((r, i) => ({
    ...r,
    ...(overrides[i] ?? {}),
  }));

const state = (): StudioState => ({
  id: "studio-1",
  slug: "new-lab",
  title: "New Lab",
  step: "research",
  statuses: { outline: "done", research: "running", content: "idle", lab: "idle", checkpoint: "idle" },
  references: [],
  sections: { simple: {}, plain: {}, standard: {} },
  issues: [],
  provenance: {
    model: "m",
    provider: "p",
    structuredRung: "schema",
    startedAt: "now",
    updatedAt: "now",
    repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
  },
  confirmedA: true,
  confirmedB: false,
});

const model = {} as LanguageModelV4;
const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message: { title: ["Ref 0"] }, data: [], results: [] }), { status: 200 }));
const fetchFn = fetchMock as unknown as typeof fetch;
const generate = vi.fn();
const generateTyped = generate as unknown as typeof generateStructured;
const deps = () => ({ model, rung: "schema" as const, brief: { topic: "x", audience: "y" }, fetchFn, generate: generateTyped });

describe("runResearch", () => {
  beforeEach(() => {
    generate.mockReset();
    fetchMock.mockClear();
  });

  it("returns the verified references and keeps every entry", async () => {
    generate.mockResolvedValue({ value: { references: seven() }, repairRounds: 0, rungUsed: "schema" });
    const result = await runResearch(state(), deps());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.references).toHaveLength(7);
      expect(result.data.references.every((r) => r.verification)).toBe(true);
    }
  });

  it("keeps unverified references instead of dropping them", async () => {
    generate.mockResolvedValue({ value: { references: seven({ 3: { title: "Ghost Paper" } }) }, repairRounds: 0, rungUsed: "schema" });
    const result = await runResearch(state(), deps());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.references).toHaveLength(7);
      expect(result.data.references[3].verification?.status).toBe("unverified");
    }
  });

  it("parks when the model returns fewer than seven references", async () => {
    // A local mock so this case cannot inherit state from the resolved-value cases above.
    const rejecting = vi
      .fn()
      .mockImplementation(() => Promise.reject(new StructuredOutputError([[{ path: "references", message: "too small" }]]))) as unknown as typeof generateStructured;
    const result = await runResearch(state(), { ...deps(), generate: rejecting });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0].message).toContain("too small");
  });

  it("passes a prompt that tells the model every reference is verified automatically", async () => {
    generate.mockResolvedValue({ value: { references: seven() }, repairRounds: 0, rungUsed: "schema" });
    await runResearch({ ...state(), outline: undefined } as StudioState, deps());
    const prompt = generate.mock.calls[0][0].prompt as string;
    expect(prompt).toMatch(/verified automatically/i);
    expect(prompt).toMatch(/never write a DOI/i);
  });
});
