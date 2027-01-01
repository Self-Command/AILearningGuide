import { describe, expect, it, vi } from "vitest";
import { verifyReferences } from "./verify-references";
 type FetchLike = typeof fetch;

/** `vi.fn` keeps its `.mock` for assertions; the cast is only for `verifyReferences`' parameter type. */
const asFetch = (fn: ReturnType<typeof vi.fn>) => fn as unknown as FetchLike;

describe("verifyReferences", () => {
  it("verifies a DOI through Crossref when the titles match", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      // The DOI is percent-encoded as a single path segment; Crossref accepts either form.
      expect(url).toBe("https://api.crossref.org/works/10.1000%2Fxyz");
      return new Response(
        JSON.stringify({ message: { title: ["Attention Is All You Need"] } }),
        { status: 200 },
      );
    });
    const fetchFn = asFetch(fetchMock);
    const refs = [
      {
        authors: "Vaswani et al.",
        title: "Attention Is All You Need",
        source: "NeurIPS",
        year: 2017,
        url: "https://doi.org/10.1000/xyz",
        note: "n",
      },
    ];
    const result = await verifyReferences(refs, fetchFn, () => "2027-01-02T00:00:00Z");
    expect(result[0].verification).toEqual({
      status: "verified",
      source: "crossref",
      checkedAt: "2027-01-02T00:00:00Z",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("marks a DOI whose Crossref title disagrees as a mismatch, and keeps it", async () => {
    const fetchFn = vi.fn(async () =>
      new Response(JSON.stringify({ message: { title: ["A Completely Different Paper"] } }), {
        status: 200,
      }),
    ) as unknown as FetchLike;
    const refs = [
      {
        authors: "A",
        title: "Attention Is All You Need",
        source: "NeurIPS",
        year: 2017,
        url: "https://doi.org/10.1000/xyz",
        note: "n",
      },
    ];
    const result = await verifyReferences(refs, fetchFn, () => "now");
    expect(result[0].verification?.status).toBe("mismatch");
    expect(result).toHaveLength(1);
  });

  it("falls back to Semantic Scholar for a reference without a DOI and adopts its match", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      return new Response(
        JSON.stringify({
          data: [{ title: "Deep Learning", externalIds: { DOI: "10.1038/nature14539" }, venue: "Nature" }],
        }),
        { status: 200 },
      );
    });
    const fetchFn = asFetch(fetchMock);
    const refs = [
      { authors: "LeCun et al.", title: "Deep Learning", source: "Nature", year: 2015, url: "https://www.nature.com/articles/nature14539", note: "n" },
    ];
    const result = await verifyReferences(refs, fetchFn, () => "now");
    expect(result[0].verification?.status).toBe("verified");
    expect(result[0].verification?.source).toBe("semantic-scholar");
    expect(String(fetchMock.mock.calls[0][0])).toContain("api.semanticscholar.org/graph/v1/paper/search");
  });

  it("falls back further to OpenAlex when Semantic Scholar has no match", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("semanticscholar")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      return new Response(JSON.stringify({ results: [{ title: "Deep Learning", doi: "https://doi.org/10.1038/nature14539" }] }), { status: 200 });
    });
    const fetchFn = asFetch(fetchMock);
    const refs = [
      { authors: "LeCun et al.", title: "Deep Learning", source: "Nature", year: 2015, url: "https://example.com", note: "n" },
    ];
    const result = await verifyReferences(refs, fetchFn, () => "now");
    expect(result[0].verification?.status).toBe("verified");
    expect(result[0].verification?.source).toBe("openalex");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("api.openalex.org/works"))).toBe(true);
  });

  it("marks an unmatched reference unverified and KEEPS it", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ data: [], results: [] }), { status: 200 })) as unknown as FetchLike;
    const refs = [
      { authors: "X", title: "A Paper Nobody Wrote", source: "Nowhere", year: 2020, url: "https://example.com", note: "n" },
    ];
    const result = await verifyReferences(refs, fetchFn, () => "now");
    expect(result).toHaveLength(1);
    expect(result[0].verification?.status).toBe("unverified");
    expect(result[0].verification?.source).toBeUndefined();
  });

  it("treats a network failure as unverified instead of throwing", async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as FetchLike;
    const refs = [
      { authors: "X", title: "Anything", source: "S", year: 2020, url: "https://doi.org/10.1/x", note: "n" },
    ];
    await expect(verifyReferences(refs, fetchFn, () => "now")).resolves.toMatchObject([
      { verification: { status: "unverified" } },
    ]);
  });

  it("resolves a Crossref title with punctuation and case differences", async () => {
    const fetchFn = vi.fn(async () =>
      new Response(JSON.stringify({ message: { title: ["attention is all you need: a surprising result"] } }), { status: 200 }),
    ) as unknown as FetchLike;
    const refs = [
      { authors: "A", title: "Attention Is All You Need", source: "N", year: 2017, url: "https://doi.org/10.1000/x", note: "n" },
    ];
    const result = await verifyReferences(refs, fetchFn, () => "now");
    expect(result[0].verification?.status).toBe("verified");
  });
});
