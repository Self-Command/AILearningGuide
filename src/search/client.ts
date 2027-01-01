import { localRuntime } from "@app/platform";
import index from "./content-index.json";
import type { SearchHit, SearchIndexFile } from "./types";

const bundled = index as SearchIndexFile;

export function bundledSearchDocuments() {
  return bundled.documents;
}

/** Desktop queries the packaged FTS index; the Web (and any desktop fallback) uses the bundled documents. */
export async function querySearchIndex(query: string, limit = 32): Promise<SearchHit[]> {
  if (!query.trim()) return [];
  return localRuntime().searchContent(query.trim(), limit);
}
