import type { StudioReference } from "./types";

const CROSSREF = "https://api.crossref.org/works/";
const SEMANTIC_SCHOLAR = "https://api.semanticscholar.org/graph/v1/paper/search";
const OPENALEX = "https://api.openalex.org/works";
const TIMEOUT_MS = 10_000;

/** A DOI as it appears in a URL path (`10.1038/nature14539`), or null when the URL carries none. */
export function doiOf(url: string): string | null {
  const match = url.match(/doi\.org\/(10\.\d{4,9}\/[^\s#?]+)/i) ?? url.match(/\b(10\.\d{4,9}\/[^\s#?]+)/);
  return match ? decodeURIComponent(match[1]).replace(/\/$/, "") : null;
}

/** Lower-cased, punctuation-free tokens for title comparison. */
function tokens(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function normalise(title: string): string {
  return tokens(title).join(" ");
}

function jaccard(a: string[], b: string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  const intersection = [...left].filter((token) => right.has(token)).length;
  const union = new Set([...left, ...right]).size;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Titles match when they are equal after normalisation, when one contains the other, or when
 * they share at least 60% of their tokens. A generated title often drops a subtitle or changes
 * punctuation; a false match needs a genuinely different paper.
 */
export function titlesMatch(expected: string, found: string): boolean {
  const a = normalise(expected);
  const b = normalise(found);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 12 && b.includes(a)) return true;
  if (b.length >= 12 && a.includes(b)) return true;
  return jaccard(tokens(expected), tokens(found)) >= 0.6;
}

async function getJson(fetchFn: typeof fetch, url: string, signal: AbortSignal): Promise<unknown | null> {
  try {
    const response = await fetchFn(url, { signal });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

function crossrefTitle(payload: unknown): string | null {
  const title = (payload as { message?: { title?: unknown } } | null)?.message?.title;
  return Array.isArray(title) && typeof title[0] === "string" ? title[0] : null;
}

function semanticScholarMatch(payload: unknown, expected: string): { title: string; doi?: string; venue?: string } | null {
  const data = (payload as { data?: Array<{ title?: string; externalIds?: { DOI?: string }; venue?: string }> } | null)?.data ?? [];
  const hit = data.find((item) => typeof item.title === "string" && titlesMatch(expected, item.title));
  if (!hit) return null;
  return { title: hit.title ?? expected, doi: hit.externalIds?.DOI, venue: hit.venue };
}

function openAlexMatch(payload: unknown, expected: string): { title: string; doi?: string } | null {
  const results = (payload as { results?: Array<{ title?: string; doi?: string }> } | null)?.results ?? [];
  const hit = results.find((item) => typeof item.title === "string" && titlesMatch(expected, item.title));
  if (!hit) return null;
  return { title: hit.title ?? expected, doi: hit.doi };
}

/**
 * Verifies every reference through Crossref → Semantic Scholar → OpenAlex. An entry is never
 * dropped: the worst outcome is `unverified`, which the review panel shows in red and the
 * learner decides about. Any network failure becomes `unverified` rather than an error, so one
 * unreachable registry cannot stop a course from being built.
 */
export async function verifyReferences(
  references: readonly StudioReference[],
  fetchFn: typeof fetch = fetch,
  now: () => string = () => new Date().toISOString(),
): Promise<StudioReference[]> {
  return Promise.all(
    references.map(async (reference): Promise<StudioReference> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      const signal = controller.signal;
      const checkedAt = now();
      try {
        const doi = doiOf(reference.url);
        if (doi) {
          const payload = await getJson(fetchFn, `${CROSSREF}${encodeURIComponent(doi)}`, signal);
          const found = crossrefTitle(payload);
          if (found && titlesMatch(reference.title, found)) {
            return { ...reference, verification: { status: "verified", source: "crossref", checkedAt } };
          }
          return { ...reference, verification: { status: "mismatch", source: "crossref", checkedAt } };
        }

        const scholar = await getJson(
          fetchFn,
          `${SEMANTIC_SCHOLAR}?query=${encodeURIComponent(reference.title)}&limit=3`,
          signal,
        );
        const scholarHit = semanticScholarMatch(scholar, reference.title);
        if (scholarHit) {
          const adopted = scholarHit.doi
            ? { ...reference, url: `https://doi.org/${scholarHit.doi}`, source: scholarHit.venue ?? reference.source }
            : reference;
          return { ...adopted, verification: { status: "verified", source: "semantic-scholar", checkedAt } };
        }

        const openAlex = await getJson(fetchFn, `${OPENALEX}?search=${encodeURIComponent(reference.title)}&per-page=3`, signal);
        const openAlexHit = openAlexMatch(openAlex, reference.title);
        if (openAlexHit) {
          const adopted = openAlexHit.doi ? { ...reference, url: openAlexHit.doi } : reference;
          return { ...adopted, verification: { status: "verified", source: "openalex", checkedAt } };
        }

        return { ...reference, verification: { status: "unverified", checkedAt } };
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}
