import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThreadList } from "./ThreadList";
import { useChatStore, setChatRepositoryForTests } from "@app/store/chat-store";
import type { ChatMessage, ChatThread } from "@app/chat/types";
import type { ChatRepository } from "@app/platform";

const t = (id: string, moduleId: string | null, extra: Partial<ChatThread> = {}): ChatThread => ({
  id,
  title: id,
  moduleId,
  createdAt: "2027-01-01T00:00:00.000Z",
  updatedAt: "2027-01-01T00:00:00.000Z",
  backend: "chat",
  ...extra,
});

function memoryRepository(threads: ChatThread[]) {
  const map = new Map(threads.map((thread) => [thread.id, thread]));
  const messages = new Map<string, ChatMessage[]>();
  const repo: ChatRepository = {
    listThreads: async () => [...map.values()],
    createThread: async (input) => {
      const created = t(input.title, input.moduleId, input);
      map.set(created.id, created);
      return created;
    },
    renameThread: async (id, title) => {
      const existing = map.get(id);
      if (existing) map.set(id, { ...existing, title });
    },
    deleteThread: async (id) => {
      map.delete(id);
    },
    touchThread: async () => undefined,
    listMessages: async (id) => messages.get(id) ?? [],
    appendMessage: async (id, message) => {
      messages.set(id, [...(messages.get(id) ?? []), message]);
    },
    updateMessage: async () => undefined,
    deleteMessage: async () => undefined,
  };
  return { repo, map };
}

describe("ThreadList", () => {
  beforeEach(() => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });
  afterEach(() => {
    cleanup();
    setChatRepositoryForTests(null);
    vi.restoreAllMocks();
  });

  it("renames a thread and persists the new title", async () => {
    const { repo, map } = memoryRepository([t("a", null)]);
    setChatRepositoryForTests(repo);
    useChatStore.setState({ threads: [t("a", null)], activeThreadId: null, scopedModuleId: null, messages: [] });
    render(<ThreadList />);
    const item = screen.getByText("a");
    fireEvent.doubleClick(item);
    const input = screen.getByRole("textbox", { name: /thread title/i });
    fireEvent.change(input, { target: { value: "renamed" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(map.get("a")?.title).toBe("renamed"));
    expect(screen.getByText("renamed")).toBeTruthy();
  });

  it("deletes a thread after confirmation", async () => {
    const { repo, map } = memoryRepository([t("a", null)]);
    setChatRepositoryForTests(repo);
    useChatStore.setState({ threads: [t("a", null)], activeThreadId: null, scopedModuleId: null, messages: [] });
    render(<ThreadList />);
    fireEvent.click(screen.getByRole("button", { name: /delete thread a/i }));
    await waitFor(() => expect(map.has("a")).toBe(false));
    expect(screen.queryByText("a")).toBeNull();
  });

  it("hides other labs' threads while scoped to one lab", () => {
    setChatRepositoryForTests(memoryRepository([]).repo);
    useChatStore.setState({
      threads: [t("mine", "attention"), t("other", "optimizers"), t("general", null)],
      activeThreadId: null,
      scopedModuleId: "attention",
      messages: [],
    });
    render(<ThreadList />);
    expect(screen.getByText("mine")).toBeTruthy();
    expect(screen.queryByText("other")).toBeNull();
    expect(screen.queryByText("general")).toBeNull();
  });

  it("lists a branched thread under its parent, collapsed by default", () => {
    setChatRepositoryForTests(memoryRepository([]).repo);
    useChatStore.setState({
      threads: [t("parent", null), t("child", null, { parentSessionId: "parent", branchPointMessageId: "m1" })],
      activeThreadId: null,
      scopedModuleId: null,
      messages: [],
    });
    render(<ThreadList />);
    const group = screen.getByText("parent").closest("li.chat-thread-group");
    expect(group).not.toBeNull();
    const details = group!.querySelector("details");
    expect(details).not.toBeNull();
    expect(details!.hasAttribute("open")).toBe(false);
    expect(details!.textContent).toContain("child");
  });
});
