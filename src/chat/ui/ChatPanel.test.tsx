// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatPanel } from "./ChatPanel";
import { useAppStore } from "@app/store/app-store";
import { useChatStore } from "@app/store/chat-store";
import { setChatRepositoryForTests } from "@app/store/chat-store";
import type { ChatThread } from "@app/chat/types";
import type { ChatRepository } from "@app/platform";

const thread = (id: string, title: string, moduleId: string | null = null): ChatThread => ({
  id, title, moduleId, createdAt: "now", updatedAt: "now", backend: "openai",
});

describe("ChatPanel", () => {
  beforeEach(() => {
    setChatRepositoryForTests({
      listThreads: async () => [],
      createThread: async () => thread("t1", "New conversation"),
      renameThread: async () => undefined,
      deleteThread: async () => undefined,
      touchThread: async () => undefined,
      listMessages: async () => [],
      appendMessage: async () => undefined,
      updateMessage: async () => undefined,
      deleteMessage: async () => undefined,
    } satisfies ChatRepository);
    useAppStore.setState({ chatOpen: true });
    useChatStore.setState({ threads: [], activeThreadId: null, scopedModuleId: null });
  });
  afterEach(cleanup);

  it("renders nothing when the panel is closed", () => {
    useAppStore.setState({ chatOpen: false });
    const { container } = render(<ChatPanel />);
    expect(container.querySelector("aside")).toBeNull();
  });

  it("renders the thread list and, with no active thread, the start affordance", () => {
    render(<ChatPanel />);
    expect(screen.getByRole("complementary", { name: /chat/i })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: /threads/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /start a conversation/i })).toBeTruthy();
  });

  it("shows a scoped header naming the lab", () => {
    useChatStore.setState({ scopedModuleId: "attention" });
    render(<ChatPanel moduleTitle={(id) => (id === "attention" ? "Attention" : id)} />);
    expect(screen.getByText("About Attention")).toBeTruthy();
  });

  it("shows a generic header when not scoped", () => {
    render(<ChatPanel moduleTitle={() => ""} />);
    expect(screen.getByText("Chat")).toBeTruthy();
  });

  it("renders a scrim that closes the panel, below the title bar", () => {
    render(<ChatPanel />);
    const panel = screen.getByRole("complementary", { name: /chat/i });
    expect(panel.className).toContain("chat-panel");
    // Two controls close the panel: the scrim and the header's X. The scrim is the class-bearing one.
    const scrim = document.querySelector(".chat-panel__scrim");
    expect(scrim instanceof HTMLButtonElement).toBe(true);
    expect(scrim?.getAttribute("aria-label")).toBe("Close chat");
  });
});
