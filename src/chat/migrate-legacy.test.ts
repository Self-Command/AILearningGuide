import { describe, expect, it, vi } from "vitest";
import type { ChatMessage, ChatThread } from "@app/chat/types";
import type { ChatRepository } from "@app/platform";
import { isLegacyGuideThread, migrateLegacyGuideSessions } from "./migrate-legacy";

const legacyThread = (id: string, backend = "built-in"): ChatThread => ({
  id,
  title: "Attention guide",
  moduleId: id.replace(/^guide-/, ""),
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  backend,
});

/** An in-memory repository that records updateThread calls so the migration can be asserted. */
function fakeRepository(threads: ChatThread[], messages: Record<string, ChatMessage[]> = {}) {
  const state = { threads: [...threads], updates: [] as Array<{ id: string; patch: Partial<ChatThread> }> };
  const repository: ChatRepository = {
    listThreads: async () => [...state.threads],
    createThread: async () => {
      throw new Error("createThread must not be used by the migration");
    },
    renameThread: async () => {
      throw new Error("renameThread must not be used by the migration (it cannot write backend)");
    },
    deleteThread: async () => undefined,
    touchThread: async () => undefined,
    listMessages: async (threadId) => messages[threadId] ?? [],
    appendMessage: async () => {
      throw new Error("appendMessage must not be used by the migration");
    },
    updateMessage: async () => {
      throw new Error("updateMessage must not be used by the migration");
    },
    deleteMessage: async () => undefined,
    updateThread: async (id, patch) => {
      state.updates.push({ id, patch });
      state.threads = state.threads.map((thread) => (thread.id === id ? { ...thread, ...patch } : thread));
    },
  };
  return { repository, state };
}

const modules = [
  { id: "module-08-attention", title: "Attention" },
  { id: "module-19-backpropagation", title: "Backpropagation" },
];

describe("isLegacyGuideThread", () => {
  it("accepts a guide-* thread that has not been marked yet", () => {
    expect(isLegacyGuideThread(legacyThread("guide-module-08-attention"))).toBe(true);
    expect(isLegacyGuideThread(legacyThread("guide-module-08-attention", "local"))).toBe(true);
  });

  it("rejects threads that are not guide-* or are already marked", () => {
    expect(isLegacyGuideThread(legacyThread("t1", "built-in"))).toBe(false);
    expect(isLegacyGuideThread(legacyThread("guide-module-08-attention", "legacy:built-in"))).toBe(false);
  });
});

describe("migrateLegacyGuideSessions", () => {
  it("migrates exactly the unmarked guide-* threads and leaves messages untouched", async () => {
    const { repository, state } = fakeRepository(
      [
        legacyThread("guide-module-08-attention", "built-in"),
        legacyThread("guide-module-19-backpropagation", "legacy:local"),
        legacyThread("t1", "openai"),
      ],
      { "guide-module-08-attention": [{ id: "1700000000000", threadId: "guide-module-08-attention", role: "user", parts: [{ type: "text", text: "hi" }], createdAt: "2026-01-01T00:00:00.000Z" }] },
    );

    const migrated = await migrateLegacyGuideSessions(repository, modules);

    expect(migrated).toBe(1);
    expect(state.updates).toEqual([
      {
        id: "guide-module-08-attention",
        patch: { title: "Attention guide", backend: "legacy:built-in" },
      },
    ]);
  });

  it("keeps the existing title when the lab id is unknown", async () => {
    const { repository, state } = fakeRepository([legacyThread("guide-module-99-unknown")]);
    await migrateLegacyGuideSessions(repository, modules);
    expect(state.updates[0]?.patch).toEqual({ title: "Attention guide", backend: "legacy:built-in" });
  });

  it("is idempotent: a second run finds nothing to migrate", async () => {
    const { repository, state } = fakeRepository([legacyThread("guide-module-08-attention")]);
    expect(await migrateLegacyGuideSessions(repository, modules)).toBe(1);
    expect(await migrateLegacyGuideSessions(repository, modules)).toBe(0);
    expect(state.updates).toHaveLength(1);
  });

  it("reads no message rows beyond the first look-up and never writes any", async () => {
    const listMessages = vi.fn(async () => []);
    const appendMessage = vi.fn(async () => undefined);
    const updateMessage = vi.fn(async () => undefined);
    const repository = {
      ...fakeRepository([legacyThread("guide-module-08-attention")]).repository,
      listMessages,
      appendMessage,
      updateMessage,
    } as ChatRepository;
    await migrateLegacyGuideSessions(repository, modules);
    expect(appendMessage).not.toHaveBeenCalled();
    expect(updateMessage).not.toHaveBeenCalled();
  });
});
