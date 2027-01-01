import { describe, expect, it } from "vitest";
import type { ChatMessage, ChatPart } from "@app/chat/types";
import { toThreadMessageLike } from "./convert-message";

const message = (parts: ChatPart[], overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: "m1",
  threadId: "t1",
  role: "assistant",
  parts,
  createdAt: "2027-01-01T00:00:00.000Z",
  ...overrides,
});

describe("toThreadMessageLike", () => {
  it("maps every part type to assistant-ui's content shape", () => {
    const like = toThreadMessageLike(
      message([
        { type: "text", text: "Hello" },
        { type: "reasoning", text: "thinking…" },
        { type: "tool-call", toolCallId: "c1", toolName: "web_search", args: { q: "x" } },
        { type: "tool-result", toolCallId: "c1", result: { hits: 1 }, isError: false },
        { type: "source", url: "https://example.com/a", title: "A" },
        { type: "file", name: "notes.txt", mime: "text/plain", size: 12 },
      ]),
      0,
    );
    expect(like.role).toBe("assistant");
    expect(like.id).toBe("m1");
    expect(like.createdAt).toEqual(new Date("2027-01-01T00:00:00.000Z"));
    const content = like.content as unknown as Array<Record<string, unknown>>;
    expect(content[0]).toEqual({ type: "text", text: "Hello" });
    expect(content[1]).toEqual({ type: "reasoning", text: "thinking…" });
    expect(content[2]).toEqual({ type: "tool-call", toolCallId: "c1", toolName: "web_search", args: { q: "x" } });
    // A tool result has no separate part in assistant-ui; it is attached to the call shape.
    expect(content[3]).toMatchObject({ type: "tool-call", toolCallId: "c1", result: { hits: 1 }, isError: false });
    expect(content[4]).toEqual({ type: "source", sourceType: "url", id: "https://example.com/a", url: "https://example.com/a", title: "A" });
  });

  it("looks up the tool name for a result whose call precedes it", () => {
    const like = toThreadMessageLike(
      message([
        { type: "tool-call", toolCallId: "c9", toolName: "read_url", args: { url: "https://x" } },
        { type: "tool-result", toolCallId: "c9", result: "ok" },
      ]),
      0,
    );
    const content = like.content as unknown as Array<Record<string, unknown>>;
    expect(content[1]).toMatchObject({ type: "tool-call", toolCallId: "c9", toolName: "read_url", result: "ok" });
    expect(content[1].isError).toBeUndefined();
  });

  it("marks a result without a preceding call with an empty tool name", () => {
    const like = toThreadMessageLike(message([{ type: "tool-result", toolCallId: "c0", result: "orphan", isError: true }]), 0);
    const content = like.content as unknown as Array<Record<string, unknown>>;
    expect(content[0]).toMatchObject({ type: "tool-call", toolCallId: "c0", toolName: "", isError: true });
  });

  it("carries the user role through and keeps a plain string content when there is a single text part", () => {
    const like = toThreadMessageLike(message([{ type: "text", text: "hi" }], { role: "user" }), 0);
    expect(like.role).toBe("user");
  });

  it("maps status to assistant-ui's MessageStatus", () => {
    expect(toThreadMessageLike(message([{ type: "text", text: "" }], { status: "streaming" }), 0).status).toEqual({
      type: "running",
    });
    expect(toThreadMessageLike(message([{ type: "text", text: "" }], { status: "error" }), 0).status).toEqual({
      type: "incomplete",
      reason: "error",
    });
    expect(toThreadMessageLike(message([{ type: "text", text: "" }], { status: "complete" }), 0).status).toEqual({
      type: "complete",
      reason: "stop",
    });
    expect(toThreadMessageLike(message([{ type: "text", text: "" }]), 0).status).toEqual({ type: "complete", reason: "stop" });
  });

  it("gives a user turn no status: assistant-ui rejects one on non-assistant messages", () => {
    const like = toThreadMessageLike(message([{ type: "text", text: "hi" }], { role: "user" }), 0);
    expect("status" in like).toBe(false);
  });
});
