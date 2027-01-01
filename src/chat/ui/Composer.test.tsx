import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { Composer } from "./Composer";
import { useChatStore, setChatRepositoryForTests } from "@app/store/chat-store";
import type { ChatMessage, ChatThread } from "@app/chat/types";
import type { ChatRepository, ChatStreamHandle } from "@app/platform";
import { useChatRuntime, type ChatRuntimeDeps } from "@app/chat/runtime/use-chat-runtime";

const thread: ChatThread = { id: "t1", title: "T", moduleId: null, createdAt: "2027-01-01T00:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z", backend: "chat" };

function memoryRepository(): ChatRepository & { deleted: string[] } {
  const threads = new Map<string, ChatThread>([[thread.id, thread]]);
  const messages = new Map<string, ChatMessage[]>();
  return {
    deleted: [],
    listThreads: async () => [...threads.values()],
    createThread: async (input) => {
      const created: ChatThread = { ...thread, ...input, id: input.title, createdAt: "", updatedAt: "" };
      threads.set(created.id, created);
      return created;
    },
    renameThread: async () => undefined,
    deleteThread: async (id) => {
      threads.delete(id);
    },
    touchThread: async () => undefined,
    listMessages: async (id) => messages.get(id) ?? [],
    appendMessage: async (id, message) => {
      messages.set(id, [...(messages.get(id) ?? []), message]);
    },
    updateMessage: async (message) => {
      messages.set(message.threadId, (messages.get(message.threadId) ?? []).map((m) => (m.id === message.id ? message : m)));
    },
    deleteMessage: async (id, messageId) => {
      messages.set(id, (messages.get(id) ?? []).filter((m) => m.id !== messageId));
    },
  };
}

function harness(options: { running?: boolean; transport?: { stream: () => ChatStreamHandle } } = {}) {
  let messages: ChatMessage[] = [];
  let running = Boolean(options.running);
  const setMessages = (next: readonly ChatMessage[]) => {
    messages = [...next];
  };
  const setIsRunning = (value: boolean) => {
    running = value;
  };
  const transport = options.transport ?? {
    stream: () => ({ detach: () => undefined, done: Promise.resolve() }),
  };
  const deps: ChatRuntimeDeps = {
    thread,
    get messages() {
      return messages;
    },
    get isRunning() {
      return running;
    },
    setMessages,
    transport,
    repository: memoryRepository(),
    buildRequest: () => ({ threadId: thread.id, messages: [], moduleId: null, model: {} as never, providerId: "openai", modelId: "m" }),
    setIsRunning,
  };
  return { deps };
}

function Harness({ deps, children }: { deps: ChatRuntimeDeps; children: React.ReactNode }) {
  const runtime = useChatRuntime(deps);
  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>;
}

describe("Composer", () => {
  beforeEach(() => {
    setChatRepositoryForTests(memoryRepository());
    useChatStore.setState({ threads: [thread], activeThreadId: thread.id, scopedModuleId: null, messages: [] });
  });
  afterEach(() => {
    cleanup();
    setChatRepositoryForTests(null);
  });

  it("sends on Enter and keeps Shift+Enter as a newline", async () => {
    const stream = vi.fn(() => ({ detach: () => undefined, done: Promise.resolve() }));
    const { deps } = harness({ transport: { stream } });
    render(
      <Harness deps={deps}>
        <Composer />
      </Harness>,
    );
    const input = screen.getByRole("textbox", { name: /message/i });
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(stream).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(stream).toHaveBeenCalledOnce());
  });

  it("shows Stop instead of Send while a run is in progress", () => {
    const { deps } = harness({ running: true });
    render(
      <Harness deps={deps}>
        <Composer />
      </Harness>,
    );
    expect(screen.getByRole("button", { name: /stop/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^send$/i })).toBeNull();
  });

  it("has a Web toggle that is off by default and flips the store flag", async () => {
    useChatStore.setState({ webSearch: false });
    const { deps } = harness({});
    render(
      <Harness deps={deps}>
        <Composer />
      </Harness>,
    );
    const toggle = screen.getByRole("button", { name: /web search/i });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() => expect(useChatStore.getState().webSearch).toBe(true));
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });
});
