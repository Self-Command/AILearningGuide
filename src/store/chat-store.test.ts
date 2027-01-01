import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore, setChatRepositoryForTests } from "./chat-store";
import type { ChatMessage, ChatThread } from "@app/chat/types";
import type { ChatRepository } from "@app/platform";

function thread(id: string, title: string, moduleId: string | null = null): ChatThread {
  const now = new Date().toISOString();
  return { id, title, moduleId, createdAt: now, updatedAt: now, backend: "openai" };
}

function fakeRepository(threads: ChatThread[] = []) {
  const store = new Map(threads.map((t) => [t.id, { ...t }]));
  const messages = new Map<string, ChatMessage[]>();
  const repo: ChatRepository = {
    listThreads: vi.fn(async () => [...store.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))),
    createThread: vi.fn(async (input) => {
      const created = thread(`t${store.size + 1}`, input.title, input.moduleId);
      store.set(created.id, created);
      return created;
    }),
    renameThread: vi.fn(async (id, title) => {
      const current = store.get(id);
      if (current) store.set(id, { ...current, title });
    }),
    deleteThread: vi.fn(async (id) => {
      store.delete(id);
    }),
    touchThread: vi.fn(async () => undefined),
    listMessages: vi.fn(async (id) => messages.get(id) ?? []),
    appendMessage: vi.fn(async (id, message) => {
      messages.set(id, [...(messages.get(id) ?? []), message]);
    }),
    updateMessage: vi.fn(async () => undefined),
    deleteMessage: vi.fn(async () => undefined),
    updateThread: vi.fn(async (id, patch) => {
      const current = store.get(id);
      if (current) store.set(id, { ...current, ...patch });
    }),
  };
  return { repo, store };
}

describe("chat store", () => {
  beforeEach(() => {
    useChatStore.setState({ threads: [], activeThreadId: null, scopedModuleId: null, messages: [], chatMigrationNotice: null });
  });

  it("loadThreads imports legacy guide sessions once and surfaces the count", async () => {
    const legacy: ChatThread = { ...thread("guide-module-08-attention", "Attention guide", "module-08-attention"), backend: "built-in" };
    const { repo, store } = fakeRepository([legacy]);
    setChatRepositoryForTests(repo);
    await useChatStore.getState().loadThreads();
    expect(store.get("guide-module-08-attention")).toMatchObject({ backend: "legacy:built-in", title: "Attention guide" });
    expect(useChatStore.getState().chatMigrationNotice).toBe("Imported 1 earlier conversation");
    // Second load: nothing left to migrate, the notice is not re-raised.
    useChatStore.getState().dismissMigrationNotice();
    await useChatStore.getState().loadThreads();
    expect(repo.updateThread).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().chatMigrationNotice).toBeNull();
  });

  it("leaves the notice null when there is nothing to import", async () => {
    setChatRepositoryForTests(fakeRepository([thread("t1", "New conversation")]).repo);
    await useChatStore.getState().loadThreads();
    expect(useChatStore.getState().chatMigrationNotice).toBeNull();
  });

  it("newThread creates, persists and activates a thread", async () => {
    const { repo, store } = fakeRepository();
    setChatRepositoryForTests(repo);
    await useChatStore.getState().newThread("attention");
    expect(repo.createThread).toHaveBeenCalledWith(expect.objectContaining({ moduleId: "attention" }));
    expect(store.size).toBe(1);
    expect(useChatStore.getState().activeThreadId).toBe("t1");
    expect(useChatStore.getState().threads.map((t) => t.id)).toEqual(["t1"]);
  });

  it("loadThreads hydrates from the repository, newest first", async () => {
    const older = { ...thread("a", "a"), updatedAt: "2027-01-01T00:00:00.000Z" };
    const newer = { ...thread("b", "b"), updatedAt: "2027-01-02T00:00:00.000Z" };
    setChatRepositoryForTests(fakeRepository([older, newer]).repo);
    await useChatStore.getState().loadThreads();
    expect(useChatStore.getState().threads.map((t) => t.id)).toEqual(["b", "a"]);
  });

  it("deleteThread removes the thread locally and in the repository, and clears activation", async () => {
    const { repo } = fakeRepository([thread("a", "a"), thread("b", "b")]);
    setChatRepositoryForTests(repo);
    await useChatStore.getState().loadThreads();
    useChatStore.getState().openThread("a");
    await useChatStore.getState().deleteThread("a");
    expect(repo.deleteThread).toHaveBeenCalledWith("a");
    expect(useChatStore.getState().threads.map((t) => t.id)).toEqual(["b"]);
    expect(useChatStore.getState().activeThreadId).toBeNull();
  });

  it("loadMessages stores the active thread's messages", async () => {
    const { repo } = fakeRepository([thread("a", "a")]);
    setChatRepositoryForTests(repo);
    await repo.appendMessage("a", { id: "m1", threadId: "a", role: "user", parts: [{ type: "text", text: "hi" }], createdAt: "now" });
    useChatStore.getState().openThread("a");
    await useChatStore.getState().loadMessages("a");
    expect(useChatStore.getState().messages.map((m) => m.id)).toEqual(["m1"]);
  });

  it("loadThreads survives a repository failure and leaves the store usable", async () => {
    const broken: ChatRepository = {
      ...fakeRepository().repo,
      listThreads: vi.fn(async () => {
        throw new Error("IndexedDB unavailable");
      }),
    };
    setChatRepositoryForTests(broken);
    await useChatStore.getState().loadThreads();
    expect(useChatStore.getState().threads).toEqual([]);
    expect(useChatStore.getState().loading).toBe(false);
  });

  it("loadMessages survives a repository failure without an unhandled rejection", async () => {
    const base = fakeRepository([thread("a", "a")]);
    const broken: ChatRepository = {
      ...base.repo,
      listMessages: vi.fn(async () => {
        throw new Error("IndexedDB unavailable");
      }),
    };
    setChatRepositoryForTests(broken);
    useChatStore.getState().openThread("a");
    await useChatStore.getState().loadMessages("a");
    expect(useChatStore.getState().messages).toEqual([]);
  });
});
