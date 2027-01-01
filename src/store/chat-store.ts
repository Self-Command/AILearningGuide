import { create } from "zustand";
import { chatRepository } from "@app/platform";
import type { ChatRepository } from "@app/platform";
import type { ChatMessage, ChatThread } from "@app/chat/types";
import { migrateLegacyGuideSessions } from "@app/chat/migrate-legacy";
import { modules } from "@app/modules/registry";

export type { ChatMessage, ChatThread };

/**
 * Thread and message state for the global chat panel.
 *
 * Nothing here is persisted through zustand: every mutation goes through `ChatRepository`
 * (IndexedDB on Web, SQLite on Desktop) and the store only mirrors what the repository
 * returned. The `isOpen` toggle lives in `app-store` (`chatOpen`) because the module header's
 * "Ask the guide" button and the sidebar already drive it.
 */
interface ChatState {
  threads: ChatThread[];
  activeThreadId: string | null;
  /** When set, the panel is scoped to one lab: the header names it and the runtime gets its context. */
  scopedModuleId: string | null;
  messages: ChatMessage[];
  /** True while a repository call is in flight, so the panel can show a loading state. */
  loading: boolean;
  /** "Imported N earlier conversations" once after a legacy migration found rows; null otherwise. */
  chatMigrationNotice: string | null;
  /** Whether `web_search`/`read_url` are offered to the model. Session-only (not persisted): the
 *  composer's Web toggle flips it. Off by default so a chat never touches the network unasked. */
  webSearch: boolean;
  /** Which surface the panel shows. Lives here, not in the panel, so the sidebar's "New course"
   *  affordance can open the studio from outside the panel. Session-only. */
  panelTab: "chat" | "studio";
  setScoped: (moduleId: string | null) => void;
  openThread: (id: string) => void;
  /** Creates a thread for the scoped lab (or a general one) and makes it active. */
  newThread: (moduleId?: string | null) => Promise<ChatThread>;
  deleteThread: (id: string) => Promise<void>;
  renameThread: (id: string, title: string) => Promise<void>;
  loadThreads: () => Promise<void>;
  loadMessages: (threadId: string) => Promise<void>;
  setMessages: (messages: ChatMessage[]) => void;
  dismissMigrationNotice: () => void;
  setWebSearch: (enabled: boolean) => void;
  setPanelTab: (tab: "chat" | "studio") => void;
}

let repositoryOverride: ChatRepository | null = null;
const repository = () => repositoryOverride ?? chatRepository();

/** Tests inject an in-memory repository so the store is exercised without IndexedDB or Tauri. */
export function setChatRepositoryForTests(repo: ChatRepository | null) {
  repositoryOverride = repo;
}

function byNewest(a: ChatThread, b: ChatThread) {
  return b.updatedAt.localeCompare(a.updatedAt);
}

export const useChatStore = create<ChatState>()((set, get) => ({
  threads: [],
  activeThreadId: null,
  scopedModuleId: null,
  messages: [],
  loading: false,
  chatMigrationNotice: null,
  webSearch: false,
  panelTab: "chat",

  setScoped: (scopedModuleId) => set({ scopedModuleId }),

  openThread: (id) => {
    set({ activeThreadId: id, messages: [] });
    void get().loadMessages(id);
  },

  newThread: async (moduleId) => {
    const scoped = moduleId === undefined ? get().scopedModuleId : moduleId;
    const created = await repository().createThread({
      title: "New conversation",
      moduleId: scoped,
      backend: "chat",
    });
    set((state) => ({ threads: [created, ...state.threads.filter((t) => t.id !== created.id)], activeThreadId: created.id, messages: [] }));
    return created;
  },

  deleteThread: async (id) => {
    await repository().deleteThread(id);
    set((state) => ({
      threads: state.threads.filter((t) => t.id !== id),
      activeThreadId: state.activeThreadId === id ? null : state.activeThreadId,
      messages: state.activeThreadId === id ? [] : state.messages,
    }));
  },

  renameThread: async (id, title) => {
    await repository().renameThread(id, title);
    set((state) => ({
      threads: state.threads.map((t) => (t.id === id ? { ...t, title } : t)),
    }));
  },

  loadThreads: async () => {
    set({ loading: true });
    try {
      // One-time import of the old per-lab `guide-*` sessions (Desktop only in practice; Web
      // returns 0). Runs before hydrating so the migrated rows are part of the list below.
      const imported = await migrateLegacyGuideSessions(
        repository(),
        modules.map((module) => ({ id: module.id, title: module.title })),
      );
      if (imported > 0) set({ chatMigrationNotice: `Imported ${imported} earlier conversation${imported === 1 ? "" : "s"}` });
      const threads = await repository().listThreads();
      set({ threads: [...threads].sort(byNewest) });
    } catch {
      // A storage failure (private mode, a locked database) must not break the panel; the
      // learner can still start a thread, which will retry the repository on write.
      set({ threads: [] });
    } finally {
      set({ loading: false });
    }
  },

  loadMessages: async (threadId) => {
    try {
      const messages = await repository().listMessages(threadId);
      // The active thread may have changed while the repository was reading.
      if (get().activeThreadId !== threadId) return;
      set({ messages });
    } catch {
      // Symmetric with loadThreads: a storage failure must not surface as an unhandled
      // rejection from an effect; the learner sees an empty thread and can still type.
      if (get().activeThreadId === threadId) set({ messages: [] });
    }
  },

  setMessages: (messages) => set({ messages }),

  dismissMigrationNotice: () => set({ chatMigrationNotice: null }),

  setWebSearch: (webSearch) => set({ webSearch }),
  setPanelTab: (panelTab) => set({ panelTab }),
}));
