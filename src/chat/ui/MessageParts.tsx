import type { ChatPart, ChatRole } from "@app/chat/types";
import { GuideMarkdown } from "@app/components/GuideMarkdown";
import { formatBytes } from "@app/lib/local-ai";
import { ToolCallCard } from "./ToolCallCard";
import { SourceCard } from "./SourceCard";
import "./parts.css";

export interface MessagePartsProps {
  parts: readonly ChatPart[];
  role: ChatRole;
  /** Desktop hands this to the opener plugin; Web leaves it undefined and lets the anchor navigate. */
  onOpen?: (url: string) => void;
  /** Resolves a pending tool approval; absent for user messages and read-only renders. */
  onApprove?: (toolCallId: string, ok: boolean) => void;
}

function FileChip({ part }: { part: Extract<ChatPart, { type: "file" }> }) {
  return (
    <span className="chat-file" title={part.mime}>
      <span className="chat-file__name">{part.name}</span>
      <small>{formatBytes(part.size)}</small>
    </span>
  );
}

/** Prefer a stable id when the part has one (tool calls), so a re-render does not remount an expanded card. */
function partKey(part: ChatPart, index: number) {
  return part.type === "tool-call" || part.type === "tool-result" ? `${part.type}:${part.toolCallId}:${index}` : `${part.type}:${index}`;
}

/**
 * The body of one message, part by part. Kept free of assistant-ui imports so it can be rendered
 * in plain jsdom; the thread view composes it inside assistant-ui's message primitives.
 */
export function MessageParts({ parts, role, onOpen, onApprove }: MessagePartsProps) {
  return (
    <div className={`chat-parts chat-parts--${role}`}>
      {parts.map((part, index) => {
        switch (part.type) {
          case "text":
            return (
              <div className="chat-part chat-part--text" key={partKey(part, index)}>
                <GuideMarkdown text={part.text} />
              </div>
            );
          case "reasoning":
            return (
              <details className="chat-part chat-reasoning" key={partKey(part, index)}>
                <summary>Reasoning</summary>
                <pre style={{ whiteSpace: "pre-wrap" }}>{part.text}</pre>
              </details>
            );
          case "tool-call":
          case "tool-result":
            return (
              <div className="chat-part chat-part--tool" key={partKey(part, index)}>
                <ToolCallCard part={part} onApprove={onApprove} />
              </div>
            );
          case "source":
            return (
              <div className="chat-part chat-part--source" key={partKey(part, index)}>
                <SourceCard url={part.url} title={part.title} onOpen={onOpen} />
              </div>
            );
          case "file":
            return (
              <div className="chat-part chat-part--file" key={partKey(part, index)}>
                <FileChip part={part} />
              </div>
            );
        }
      })}
    </div>
  );
}
