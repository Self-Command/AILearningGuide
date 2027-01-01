import type { ChatRepository } from "@app/platform";
import type { ChatThread } from "@app/chat/types";

/** Threads the pre-stage-3 guide created: one per lab, id `guide-<moduleId>`, `backend` one of its own values. */
const LEGACY_ID_PREFIX = "guide-";
/** Migration marker stored in `backend` so the rule is visible through the repository and idempotent. */
export const LEGACY_MARK = "legacy:";

/**
 * A thread is a legacy guide session when its id carries the old prefix and it has not been
 * marked yet. The marker lives in `backend` (rewritten to `legacy:<old>`) rather than in a
 * message part, because `parts_json` is not observable through `ChatRepository`.
 */
export function isLegacyGuideThread(thread: ChatThread): boolean {
  return thread.id.startsWith(LEGACY_ID_PREFIX) && !thread.backend.startsWith(LEGACY_MARK);
}

/**
 * Bring the old per-lab guide sessions into the thread model.
 *
 * Nothing is copied: the thread keeps its id (so its messages and any references stay
 * attached), its title is rewritten to `"<lab title> guide"` when the lab is known, and its
 * `backend` is marked `legacy:<old>`. Message rows are deliberately left alone —
 * `ChatRepository.listMessages` already turns a null `parts_json` into a single text part.
 *
 * Returns the number of threads migrated; a second call returns 0.
 */
export async function migrateLegacyGuideSessions(
  repository: ChatRepository,
  modules: ReadonlyArray<{ id: string; title: string }>,
): Promise<number> {
  const threads = await repository.listThreads();
  const byId = new Map(modules.map((module) => [module.id, module.title]));
  let migrated = 0;
  for (const thread of threads) {
    if (!isLegacyGuideThread(thread)) continue;
    const labTitle = thread.moduleId ? byId.get(thread.moduleId) : undefined;
    // Optional on the interface because the migration is its only caller; every real backend
    // implements it. A repository without it (a test double) simply leaves legacy rows as they are.
    if (!repository.updateThread) continue;
    await repository.updateThread(thread.id, {
      title: labTitle ? `${labTitle} guide` : thread.title,
      backend: `${LEGACY_MARK}${thread.backend}`,
    });
    migrated += 1;
  }
  return migrated;
}
