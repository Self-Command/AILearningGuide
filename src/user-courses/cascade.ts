import type { ChatRepository } from "@app/platform/chat-repository";
import { useAppStore } from "@app/store/app-store";

/** The slice of the chat repository the cascade needs; the real repository satisfies it. */
export interface CascadeChatRepository {
  listThreads(): Promise<Array<{ id: string; moduleId: string | null }>>;
  deleteThread(id: string): Promise<void>;
}

export interface CascadeDeps {
  chat: Pick<ChatRepository, "listThreads" | "deleteThread"> | CascadeChatRepository;
}

/**
 * Forgets every trace of a user course before its files are removed.
 *
 * The chat threads go first, through the repository (Desktop deletes each session through the
 * existing Rust command; Web through IndexedDB), then the store's progress, bookmarks, reading
 * positions and lab state go in ONE `set()` so a component reading the store never sees a
 * half-purged course. Nothing here touches other courses: every removal is keyed on the id.
 */
export async function cascadeUserCourse(id: string, deps: CascadeDeps): Promise<void> {
  const threads = await deps.chat.listThreads();
  await Promise.all(threads.filter((thread) => thread.moduleId === id).map((thread) => deps.chat.deleteThread(thread.id)));
  useAppStore.getState().purgeModuleData(id);
}
