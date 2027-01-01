import { localRuntime } from "@app/platform";
import { allUserSearchDocuments } from "@app/user-courses/search";
import index from "./content-index.json";
import { mergeSearchHits } from "./merge";
import { searchDocuments } from "./query";
import type { SearchHit, SearchIndexFile } from "./types";

const bundled = index as SearchIndexFile;

export function bundledSearchDocuments() {
  return bundled.documents;
}

export { mergeSearchHits } from "./merge";

/**
 * Desktop queries the packaged FTS index and the user index; the Web (and any desktop fallback)
 * searches the bundled documents plus the installed user courses in memory.
 */
export async function querySearchIndex(query: string, limit = 32): Promise<SearchHit[]> {
  if (!query.trim()) return [];
  const trimmed = query.trim();
  const runtime = localRuntime();
  const hits = await runtime.searchContent(trimmed, limit);
  // The desktop runtime asks Rust for BOTH indexes and merges them; the web runtime only knows
  // the bundled documents, so the installed user courses are merged in here.
  if (runtime.desktop) return hits;
  return mergeSearchHits(hits, searchDocuments(allUserSearchDocuments(), trimmed, limit), limit);
}
