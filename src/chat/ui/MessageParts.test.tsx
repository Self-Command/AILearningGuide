// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessageParts } from "./MessageParts";
import { SourceCard } from "./SourceCard";
import { formatBytes } from "@app/lib/local-ai";
import type { ChatPart } from "@app/chat/types";

describe("MessageParts", () => {
  // This repo has no Vitest setupFiles, so RTL does not unmount between tests by itself.
  afterEach(cleanup);

  it("renders a text part through the markdown renderer", () => {
    render(<MessageParts parts={[{ type: "text", text: "Hello **world**" }]} role="assistant" />);
    const strong = screen.getByText("world");
    expect(strong.tagName).toBe("STRONG");
    expect(document.querySelector(".guide-md")).not.toBeNull();
  });

  it("keeps reasoning collapsed by default under a Reasoning summary", () => {
    const { container } = render(
      <MessageParts parts={[{ type: "reasoning", text: "I considered two options." }]} role="assistant" />,
    );
    const details = container.querySelector("details.chat-reasoning") as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(screen.getByText("Reasoning").tagName).toBe("SUMMARY");
    expect(details.querySelector("pre")?.textContent).toBe("I considered two options.");
  });

  it("shows a tool call by name and expands to reveal its arguments", () => {
    const { container } = render(
      <MessageParts
        parts={[{ type: "tool-call", toolCallId: "c1", toolName: "web_search", args: { query: "attention" } }]}
        role="assistant"
      />,
    );
    expect(screen.getByText("web_search")).toBeTruthy();
    expect(screen.getByText(/running/i)).toBeTruthy();
    const args = container.querySelector("details.chat-tool__args") as HTMLDetailsElement;
    expect(args.open).toBe(false);
    expect(args.querySelector("pre")?.textContent).toBe(JSON.stringify({ query: "attention" }, null, 2));
  });

  it("marks a failed tool result as an error and shows the result", () => {
    render(
      <MessageParts
        parts={[{ type: "tool-result", toolCallId: "c1", result: { message: "upstream 503" }, isError: true }]}
        role="assistant"
      />,
    );
    expect(screen.getByText(/error/i)).toBeTruthy();
    const pre = screen.getByText(/upstream 503/);
    expect(pre.tagName).toBe("PRE");
  });

  it("shows a successful tool result as done", () => {
    render(
      <MessageParts
        parts={[{ type: "tool-result", toolCallId: "c1", result: "ok" }]}
        role="assistant"
      />,
    );
    expect(screen.getByText(/done/i)).toBeTruthy();
    expect(screen.queryByText(/error/i)).toBeNull();
  });

  it("renders a source as a hostname link that hands off to onOpen instead of navigating", () => {
    const onOpen = vi.fn();
    render(
      <MessageParts
        parts={[{ type: "source", url: "https://arxiv.org/abs/1706.03762", title: "Attention Is All You Need" }]}
        role="assistant"
        onOpen={onOpen}
      />,
    );
    const link = screen.getByRole("link", { name: /Attention Is All You Need/ });
    expect(link.getAttribute("href")).toBe("https://arxiv.org/abs/1706.03762");
    expect(screen.getByText("arxiv.org")).toBeTruthy();
    fireEvent.click(link);
    expect(onOpen).toHaveBeenCalledWith("https://arxiv.org/abs/1706.03762");
  });

  it("falls back to the raw url when it is not parseable", () => {
    render(<SourceCard url="not a url" />);
    // Hostname falls back to the raw string; the title is omitted so it is not rendered twice.
    expect(screen.getAllByText("not a url")).toHaveLength(1);
  });

  it("refuses to make a model-provided javascript: URL clickable", () => {
    // `source.url` comes from model output. GuideMarkdown already allow-lists http(s)/mailto for
    // markdown links; the source card must not become the one place that bypasses it.
    const onOpen = vi.fn();
    render(
      <MessageParts
        parts={[{ type: "source", url: "javascript:alert(1)", title: "click me" }]}
        role="assistant"
        onOpen={onOpen}
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("click me")).toBeTruthy();
    expect(screen.getByText("javascript:alert(1)")).toBeTruthy();
  });

  it("shows a file chip with its name and size", () => {
    render(<MessageParts parts={[{ type: "file", name: "notes.pdf", mime: "application/pdf", size: 2048 }]} role="user" />);
    expect(screen.getByText("notes.pdf")).toBeTruthy();
    expect(screen.getByText(/2\.0 KiB/)).toBeTruthy();
  });
});
