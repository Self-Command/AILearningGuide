import type { ThreadMessageLike } from "@assistant-ui/react";
import type { ChatMessage, ChatPart } from "@app/chat/types";

/** One element of `ThreadMessageLike["content"]` when it is a part array. */
type LikePart = Exclude<ThreadMessageLike["content"], string>[number];

/** assistant-ui's `args` is a JSON object; re-serialising guarantees the stored `unknown` is one. */
type JsonValue = null | string | number | boolean | JsonValue[] | { [key: string]: JsonValue };

function jsonArgs(args: unknown): { [key: string]: JsonValue } {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return {};
  return JSON.parse(JSON.stringify(args)) as { [key: string]: JsonValue };
}

/**
 * Project a persisted `ChatMessage` into the shape assistant-ui renders.
 *
 * This is display-only: it never mutates the stored message. assistant-ui has no separate
 * "tool result" part, so a `tool-result` is attached to the `tool-call` shape with the same
 * `toolCallId`; the tool name is looked up from a preceding call in the same message, because
 * the stored result part does not carry it.
 */
function toolNameFor(parts: readonly ChatPart[], toolCallId: string): string {
  for (const part of parts) {
    if (part.type === "tool-call" && part.toolCallId === toolCallId) return part.toolName;
  }
  return "";
}

function toPart(part: ChatPart, allParts: readonly ChatPart[]): LikePart | null {
  switch (part.type) {
    case "text":
      return { type: "text", text: part.text };
    case "reasoning":
      return { type: "reasoning", text: part.text };
    case "tool-call":
      return {
        type: "tool-call",
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        args: jsonArgs(part.args),
      };
    case "tool-result":
      return {
        type: "tool-call",
        toolCallId: part.toolCallId,
        toolName: toolNameFor(allParts, part.toolCallId),
        result: part.result,
        ...(part.isError === undefined ? {} : { isError: part.isError }),
      };
    case "source":
      // The installed ThreadMessageLike union has `source` (with `sourceType: "url"`), not
      // `source-url` as the plan text said; the installed `.d.ts` wins.
      return {
        type: "source",
        sourceType: "url",
        id: part.url,
        url: part.url,
        ...(part.title === undefined ? {} : { title: part.title }),
      };
    case "file":
      // assistant-ui's ThreadMessageLikePart union has no file member; attachments are the
      // supported channel. Files are not produced in this stage, so they are skipped rather than
      // rendered as an unknown part the primitives would ignore.
      return null;
  }
}

export function toThreadMessageLike(message: ChatMessage, _idx: number): ThreadMessageLike {
  const content = message.parts
    .map((part) => toPart(part, message.parts))
    .filter((part): part is LikePart => part !== null);
  // assistant-ui rejects a `status` on anything but an assistant message ("status is only
  // supported for assistant messages"); a user's turn has none to report.
  const status =
    message.role !== "assistant"
      ? undefined
      : message.status === "streaming"
        ? { type: "running" as const }
        : message.status === "error"
          ? { type: "incomplete" as const, reason: "error" as const }
          : { type: "complete" as const, reason: "stop" as const };
  return {
    id: message.id,
    role: message.role,
    content,
    createdAt: new Date(message.createdAt),
    ...(status ? { status } : {}),
  };
}
