import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatPart } from "@app/chat/types";
import { ToolCallCard } from "./ToolCallCard";

type ToolCall = Extract<ChatPart, { type: "tool-call" }>;
type ToolResult = Extract<ChatPart, { type: "tool-result" }>;

afterEach(cleanup);

describe("ToolCallCard approvals", () => {
  it("renders Approve and Deny while approval is pending and reports the choice by toolCallId", () => {
    const onApprove = vi.fn();
    const part: ToolCall = { type: "tool-call", toolCallId: "c7", toolName: "open_module", args: { moduleIdOrSlug: "attention" }, approval: "pending" };
    render(<ToolCallCard part={part} onApprove={onApprove} />);
    const approve = screen.getByRole("button", { name: /approve/i });
    const deny = screen.getByRole("button", { name: /deny/i });
    fireEvent.click(approve);
    expect(onApprove).toHaveBeenCalledWith("c7", true);
    fireEvent.click(deny);
    expect(onApprove).toHaveBeenCalledWith("c7", false);
  });

  it("shows a Denied badge once denied and no buttons", () => {
    const part: ToolCall = { type: "tool-call", toolCallId: "c8", toolName: "open_module", args: {}, approval: "denied" };
    render(<ToolCallCard part={part} />);
    expect(screen.getByText(/denied/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /approve/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /deny/i })).toBeNull();
  });

  it("keeps the running/done rendering for parts without an approval field", () => {
    const part: ToolCall = { type: "tool-call", toolCallId: "c9", toolName: "web_search", args: {} };
    render(<ToolCallCard part={part} />);
    expect(screen.getByText(/running/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /approve/i })).toBeNull();
  });

  it("renders an approved call as running and its result as before", () => {
    const call: ToolCall = { type: "tool-call", toolCallId: "c10", toolName: "web_search", args: {}, approval: "approved" };
    const result: ToolResult = { type: "tool-result", toolCallId: "c10", result: { ok: true } };
    const { rerender } = render(<ToolCallCard part={call} />);
    expect(screen.getByText(/running/i)).toBeTruthy();
    rerender(<ToolCallCard part={result} />);
    expect(screen.getByText(/done/i)).toBeTruthy();
  });
});
