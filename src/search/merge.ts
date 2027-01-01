import type { SearchHit } from "./types";

/**
 * Merges packaged hits with user-course hits, one hit per id. When both sides carry the same id
 * the higher score wins, and on a tie the user hit wins: a course the learner built is the more
 * specific match for the same words. The merged list is re-sorted so the palette renders it in
 * score order, then cut to `limit`.
 *
 * This module is imported by both the web client (which merges in memory) and the desktop
 * runtime (which merges the two Rust results), so it must stay free of platform imports.
 */
export function mergeSearchHits(packaged: SearchHit[], user: SearchHit[], limit: number): SearchHit[] {
  const byId = new Map<string, SearchHit>();
  for (const hit of [...packaged, ...user]) {
    const existing = byId.get(hit.id);
    if (!existing || hit.score >= existing.score) byId.set(hit.id, hit);
  }
  return [...byId.values()]
    .sort((left, right) => right.score - left.score || left.title.localeCompare(right.title))
    .slice(0, limit);
}
