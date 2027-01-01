import type { ChatPart } from "@app/chat/types";

type ToolPart = Extract<ChatPart, { type: "tool-call" | "tool-result" }>;

function pretty(value: unknown): string {
  if (value === undefined) return "";
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * A tool call or its result, as a pure card. The parent decides how the two halves are paired
 * (by `toolCallId`); this component only renders what it is given.
 */
export interface ToolCallCardProps {
  part: ToolPart;
  /** Resolves a pending approval for this call; the thread view wires it to the runtime's gate. */
  onApprove?: (toolCallId: string, ok: boolean) => void;
}

export function ToolCallCard({ part, onApprove }: ToolCallCardProps) {
  const isCall = part.type === "tool-call";
  const approval = isCall ? part.approval : undefined;
  const status = isCall
    ? approval === "pending"
      ? "pending"
      : approval === "denied"
        ? "denied"
        : "running"
    : part.isError
      ? "error"
      : "done";
  const label = isCall
    ? approval === "pending"
      ? "Waiting for approval"
      : approval === "denied"
        ? "Denied"
        : "Running"
    : part.isError
      ? "Error"
      : "Done";
  const name = isCall ? part.toolName : "Result";
  return (
    <section className={`chat-tool chat-tool--${status}`} aria-label={`Tool ${name}: ${label}`}>
      <header className="chat-tool__head">
        <strong>{name}</strong>
        <span className="chat-tool__status" data-status={status}>
          {label}
        </span>
        {isCall && approval === "pending" && (
          <span className="chat-tool__approval">
            <button
              type="button"
              className="chat-tool__approve"
              aria-label={`Approve ${part.toolName}`}
              onClick={() => onApprove?.(part.toolCallId, true)}
            >
              Approve
            </button>
            <button
              type="button"
              className="chat-tool__deny"
              aria-label={`Deny ${part.toolName}`}
              onClick={() => onApprove?.(part.toolCallId, false)}
            >
              Deny
            </button>
          </span>
        )}
      </header>
      {isCall ? (
        <details className="chat-tool__args">
          <summary>Arguments</summary>
          <pre>{pretty(part.args)}</pre>
        </details>
      ) : (
        // Asymmetric on purpose: a call's arguments are inspected on demand, but a result is the
        // outcome the reader is waiting for, so it is open by default.
        <details className="chat-tool__result" open>
          <summary>Result</summary>
          <pre>{pretty(part.result)}</pre>
        </details>
      )}
    </section>
  );
}
