// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { webChatRepository, desktopChatRepository, closeChatDb } from "./chat-repository";
import type { ChatMessage } from "@app/chat/types";

const DB = "discover-ai-test";

const msg = (id: string, text: string, role: "user" | "assistant" = "user"): ChatMessage => ({
  id,
  threadId: "",
  role,
  parts: [{ type: "text", text }],
  createdAt: new Date().toISOString(),
});

afterEach(async () => {
  // fake-indexeddb keeps databases alive across tests. Close the open connection first (an open
  // connection blocks deletion), then drop the test DB so state never leaks between cases.
  await closeChatDb(DB);
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(DB);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
});

describe("webChatRepository", () => {
  it("round-trips a thread and its messages", async () => {
    const repo = webChatRepository(DB);
    const thread = await repo.createThread({ title: "T", moduleId: "attention", backend: "openai" });
    await repo.appendMessage(thread.id, msg("u1", "hi"));
    await repo.appendMessage(thread.id, msg("a1", "hello", "assistant"));
    const listed = await repo.listMessages(thread.id);
    expect(listed.map((m) => m.id)).toEqual(["u1", "a1"]);
    expect(listed[0].threadId).toBe(thread.id);
    await repo.updateMessage({ ...msg("a1", "hello!", "assistant"), threadId: thread.id });
    expect((await repo.listMessages(thread.id))[1].parts[0]).toEqual({ type: "text", text: "hello!" });
  });

  it("deletes a thread with its messages", async () => {
    const repo = webChatRepository(DB);
    const t = await repo.createThread({ title: "T", moduleId: null, backend: "local" });
    await repo.appendMessage(t.id, msg("u1", "x"));
    await repo.deleteThread(t.id);
    expect(await repo.listThreads()).toEqual([]);
    expect(await repo.listMessages(t.id)).toEqual([]);
  });

  it("lists threads newest-first and renames in place", async () => {
    const repo = webChatRepository(DB);
    const a = await repo.createThread({ title: "a", moduleId: null, backend: "local" });
    await new Promise((r) => setTimeout(r, 5));
    const b = await repo.createThread({ title: "b", moduleId: null, backend: "local" });
    expect((await repo.listThreads()).map((t) => t.id)).toEqual([b.id, a.id]);
    await repo.renameThread(a.id, "renamed");
    const threads = await repo.listThreads();
    expect(threads.find((t) => t.id === a.id)?.title).toBe("renamed");
    expect(threads).toHaveLength(2);
  });

  it("records branch fields on a forked thread", async () => {
    const repo = webChatRepository(DB);
    const parent = await repo.createThread({ title: "p", moduleId: "attention", backend: "openai" });
    const child = await repo.createThread({
      title: "p",
      moduleId: "attention",
      backend: "openai",
      parentSessionId: parent.id,
      branchPointMessageId: "m1",
    });
    const stored = (await repo.listThreads()).find((t) => t.id === child.id);
    expect(stored?.parentSessionId).toBe(parent.id);
    expect(stored?.branchPointMessageId).toBe("m1");
  });
});

describe("desktopChatRepository", () => {
  type Call = [string, Record<string, unknown> | undefined];

  function fakeInvoke(reply: Record<string, unknown> = {}) {
    const calls: Call[] = [];
    const invoke = async (cmd: string, args?: Record<string, unknown>) => {
      calls.push([cmd, args]);
      return reply[cmd];
    };
    return { calls, invoke: invoke as never };
  }

  it("maps to the Rust commands with camelCase args", async () => {
    const { calls, invoke } = fakeInvoke();
    const repo = desktopChatRepository(invoke);
    const thread = await repo.createThread({ title: "T", moduleId: "attention", backend: "openai" });
    await repo.appendMessage("s1", { ...msg("u1", "hi"), threadId: "s1" });
    await repo.deleteThread("s1");
    expect(calls).toEqual([
      [
        "upsert_chat_session",
        {
          session: {
            id: thread.id,
            moduleId: "attention",
            backend: "openai",
            title: "T",
            parentSessionId: null,
            branchPointMessageId: null,
          },
        },
      ],
      [
        "append_chat_message",
        {
          message: {
            id: "u1",
            sessionId: "s1",
            role: "user",
            content: "hi",
            partsJson: expect.any(String),
            model: null,
            provider: null,
          },
        },
      ],
      ["delete_chat_session", { id: "s1" }],
    ]);
    const appended = calls[1][1]!.message as { partsJson: string };
    expect(JSON.parse(appended.partsJson)).toEqual([{ type: "text", text: "hi" }]);
  });

  it("reads legacy rows as a single text part when partsJson is null", async () => {
    const { invoke } = fakeInvoke({
      list_chat_messages: [
        { id: "m1", sessionId: "s1", role: "assistant", content: "old reply", createdAt: "2026-01-01T00:00:00Z", partsJson: null },
        { id: "m2", sessionId: "s1", role: "assistant", content: "", createdAt: "2026-01-01T00:00:01Z", partsJson: JSON.stringify([{ type: "reasoning", text: "thinking" }]) },
      ],
    });
    const messages = await desktopChatRepository(invoke).listMessages("s1");
    expect(messages[0].parts).toEqual([{ type: "text", text: "old reply" }]);
    expect(messages[0].threadId).toBe("s1");
    expect(messages[1].parts).toEqual([{ type: "reasoning", text: "thinking" }]);
  });

  it("maps module_id empty string to null and back", async () => {
    const { calls, invoke } = fakeInvoke({
      list_chat_sessions: [
        { id: "s1", moduleId: "", backend: "local", title: "global", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
      ],
    });
    const repo = desktopChatRepository(invoke);
    const threads = await repo.listThreads();
    expect(threads[0].moduleId).toBeNull();
    await repo.createThread({ title: "g", moduleId: null, backend: "local" });
    expect(calls.at(-1)?.[1]?.session).toMatchObject({ moduleId: "" });
  });
});
