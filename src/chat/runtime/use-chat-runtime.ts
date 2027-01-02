import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppendMessage, AssistantRuntime, ExternalStoreAdapter } from "@assistant-ui/react";
import type { SpeechSynthesisAdapter } from "@assistant-ui/core";
import { useExternalStoreRuntime } from "@assistant-ui/react";
import type { ChatMessage, ChatPart, ChatThread } from "@app/chat/types";
import { ChatError } from "@app/chat/errors";
import type { ChatRepository, ChatRequest, ChatStreamHandle, ChatTransport, SecretStore, SettingsSync } from "@app/platform";
import type { ApprovalGate, ToolDefinition } from "@app/chat/tools/types";
import { toolIsSelected } from "@app/chat/tools/registry";
import { createCourseTools, type CourseToolDeps } from "@app/chat/tools/course";
import { createCourseStudioTools, type CourseStudioStoreSlice } from "@app/chat/tools/course-studio-tools";
import { createWebSearchTool } from "@app/chat/tools/web-search";
import { createReadUrlTool } from "@app/chat/tools/read-url";
import { toThreadMessageLike } from "./convert-message";

export type ChatContext = NonNullable<ChatRequest["context"]>;

export interface ChatRuntimeDeps {
  thread: ChatThread;
  messages: ChatMessage[];
  /** Receives the next array; the host may wrap it in its own state setter. */
  setMessages: (next: readonly ChatMessage[]) => void;
  transport: ChatTransport;
  repository: ChatRepository;
  context?: ChatContext;
  /** Whether `web_search`/`read_url` are offered this run. The composer's Web toggle owns it. */
  web?: boolean;
  /** Resolves `needsApproval` tools. The host builds it with `useApprovalGate`. */
  approval?: ApprovalGate;
  /** Receives the runtime's own approval handle (gate + `approveTool`) so the thread view can wire
   *  the tool cards' Approve/Deny buttons. */
  onApprovalGate?: (handle: ApprovalGateHandle) => void;
  /** Live accessor for the course tools' deps, called per request so `get_current_lab_state`
   *  reports the lab open at send time rather than the one open at mount. */
  courseToolDeps?: () => CourseToolDeps;
  /** The course studio's store, read per request; absent = the studio tools are not offered. */
  studioToolDeps?: () => CourseStudioStoreSlice;
  /** Live accessor for the web tools' deps (secret store + settings). The host supplies the
   *  platform's instances; the runtime itself imports nothing from the platform layer. */
  webToolDeps?: () => { secretStore: SecretStore; settings: Pick<SettingsSync, "getSetting"> };
  /** Builds the request for a run; owns the model and slot lookup so the runtime stays provider-free.
   *  May be async: resolving the configured model can require storage reads. */
  buildRequest: (
    messages: readonly ChatMessage[],
    abortSignal: AbortSignal,
  ) => Omit<ChatRequest, "abortSignal"> | Promise<Omit<ChatRequest, "abortSignal">>;
  isRunning: boolean;
  setIsRunning: (running: boolean) => void;
  /** Called after `onEdit` forks a new thread so the host can switch to it. */
  onThreadSwitched?: (thread: ChatThread) => void;
  /** Id generator; injectable so tests get deterministic ids. */
  newId?: () => string;
  /** Text-to-speech for the action bar's Speak button; the host wires it to the platform's engine. */
  speech?: SpeechSynthesisAdapter;
}

/** The mutable half of the runtime that must survive re-renders: the in-flight run. */
interface RunState {
  handle: ChatStreamHandle | null;
  /** The adapter's callbacks read the latest deps through this, never a render-time closure. */
  deps: ChatRuntimeDeps;
  /** Parts streamed so far for the current run, keyed by the streaming message id. Survives the
   *  window where React has not yet committed the placeholder and `deps.messages` cannot see it. */
  streamed: ChatPart[];
  /** The most recent tool-call part id per tool name, so an approval request (which carries only
   *  the name) can be matched to the part the transport already emitted for it. */
  lastToolCallId: Map<string, string>;
}

/**
 * The tools one run may use, built per request so every dependency is read live: the course
 * tools' store (so lab state is the lab open at send time) and the composer's Web toggle.
 * Instances are gated by name with the registry's rule but are not registered globally.
 */
function buildTools(deps: ChatRuntimeDeps): ToolDefinition[] {
  const selection = { web: Boolean(deps.web), scoped: Boolean(deps.context) };
  const built: ToolDefinition[] = [];
  if (deps.webToolDeps) {
    const web = deps.webToolDeps();
    built.push(createWebSearchTool(web), createReadUrlTool(web));
  }
  if (deps.courseToolDeps) built.push(...createCourseTools(deps.courseToolDeps()));
  if (deps.studioToolDeps) built.push(...createCourseStudioTools({ store: deps.studioToolDeps() }));
  return built.filter((tool) => toolIsSelected(tool.name, selection));
}

/** The host-facing half of the approval gate: `approveTool` resolves a pending request by part id. */
export interface ApprovalGateHandle {
  gate: ApprovalGate;
  approveTool: (toolCallId: string, ok: boolean) => void;
}

/**
 * The runtime's approval gate. `request` is what the transport calls before running a
 * `needsApproval` tool; it flags the matching tool-call part `pending` and waits. The thread view
 * hands `approveTool` to the tool cards' Approve/Deny buttons. State lives in a ref plus a tiny
 * `useState` counter so a pending part re-renders without the gate being rebuilt.
 */
export function useApprovalGate(
  readDeps: () => { messages: ChatMessage[]; setMessages: (next: readonly ChatMessage[]) => void },
  lastToolCallId: Map<string, string>,
): ApprovalGateHandle {
  const pending = useRef(new Map<string, { resolve: (ok: boolean) => void; toolCallId: string }>());
  const [, bump] = useState(0);

  const markPart = useCallback(
    (toolCallId: string, approval: "pending" | "approved" | "denied") => {
      const deps = readDeps();
      deps.setMessages(
        deps.messages.map((message) =>
          message.parts.some((part) => part.type === "tool-call" && part.toolCallId === toolCallId)
            ? {
                ...message,
                parts: message.parts.map((part) =>
                  part.type === "tool-call" && part.toolCallId === toolCallId ? { ...part, approval } : part,
                ),
              }
            : message,
        ),
      );
      bump((n) => n + 1);
    },
    [readDeps],
  );

  const gate: ApprovalGate = useMemo(
    () => ({
      request: async (toolName) => {
        const toolCallId = lastToolCallId.get(toolName);
        // A tool-call part for this name has not arrived (or arrived without an id): nothing to
        // flag, and no way for the user to answer — deny rather than hang the run.
        if (!toolCallId) return false;
        markPart(toolCallId, "pending");
        return new Promise<boolean>((resolve) => {
          pending.current.set(toolCallId, { resolve, toolCallId });
        });
      },
    }),
    [lastToolCallId, markPart],
  );

  const approveTool = useCallback(
    (toolCallId: string, ok: boolean) => {
      const entry = pending.current.get(toolCallId);
      if (!entry) return;
      pending.current.delete(toolCallId);
      markPart(toolCallId, ok ? "approved" : "denied");
      entry.resolve(ok);
    },
    [markPart],
  );

  return useMemo(() => ({ gate, approveTool }), [gate, approveTool]);
}

const defaultNewId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

/** The text a user typed, whether assistant-ui hands it over as a string or as text parts. */
export function appendedText(append: Pick<AppendMessage, "content">): string {
  if (typeof append.content === "string") return append.content;
  return append.content
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("");
}

/** Index of the last user message, or -1. (ES2022 target: no `findLastIndex`.) */
function lastUserIndex(messages: readonly ChatMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === "user") return index;
  }
  return -1;
}

/**
 * Start one run: append a streaming assistant placeholder, stream parts into it, and settle it
 * through `onEnd` (persisted as complete) or `onError` (marked error). Reads everything through
 * `state.deps` so a run started before a re-render still sees the current setters.
 */
async function startRun(
  state: RunState,
  requestMessages: readonly ChatMessage[],
  threadOverride?: ChatThread,
): Promise<void> {
  const deps = state.deps;
  const thread = threadOverride ?? deps.thread;
  const newId = deps.newId ?? defaultNewId;
  const assistantId = newId();
  const controller = new AbortController();
  const streaming: ChatMessage = {
    id: assistantId,
    threadId: thread.id,
    role: "assistant",
    parts: [],
    createdAt: new Date().toISOString(),
    status: "streaming",
  };
  deps.setIsRunning(true);
  const base = [...requestMessages, streaming];
  state.streamed = [];
  state.lastToolCallId.clear();
  deps.setMessages(base);

  const patch = (change: (message: ChatMessage) => ChatMessage) =>
    state.deps.setMessages(
      (state.deps.messages.some((m) => m.id === assistantId) ? state.deps.messages : base).map((m) =>
        m.id === assistantId ? change(m) : m,
      ),
    );

  // A failed request build (no model configured, a desktop key the app cannot read back) has no
  // transport to report it, so the error must be written into the placeholder here or the
  // thread would sit at `streaming` with the composer stuck on Stop.
  let request: Omit<ChatRequest, "abortSignal">;
  try {
    request = await deps.buildRequest(requestMessages, controller.signal);
  } catch (error) {
    const text = error instanceof ChatError ? error.message : String(error);
    patch((message) => ({ ...message, status: "error", parts: [{ type: "text", text }] }));
    deps.setIsRunning(false);
    state.handle = null;
    state.streamed = [];
    return;
  }
  if (controller.signal.aborted) {
    deps.setIsRunning(false);
    return;
  }
  // Tools are built per run so every dependency is read live (the course tools' store, the web
  // toggle) rather than captured when the thread view mounted.
  const tools = buildTools(deps);
  const handle = deps.transport.stream(
    // The scoped lab context is the runtime's to attach: ThreadView builds it, the transport
    // reads it off the request, and nothing else sits between the two.
    { ...request, threadId: thread.id, abortSignal: controller.signal, context: deps.context, tools, approval: deps.approval },
    {
      onPart: (part) => {
        if (part.type === "tool-call") state.lastToolCallId.set(part.toolName, part.toolCallId);
        // Accumulate in the run, not in the (possibly not-yet-committed) React snapshot, so two
        // deltas arriving before a commit both survive. Tool calls and results are streamed too,
        // so the cards (and the approval gate's pending flag) can find them by id.
        if (part.type !== "text" && part.type !== "reasoning" && part.type !== "tool-call" && part.type !== "tool-result") return;
        state.streamed = [...state.streamed, part];
        patch((message) => ({ ...message, parts: [...state.streamed] }));
      },
      onEnd: (final) => {
        const settled: ChatMessage = { ...final, id: assistantId, threadId: thread.id };
        patch(() => settled);
        void deps.repository.updateMessage(settled);
        deps.setIsRunning(false);
        state.handle = null;
        state.streamed = [];
      },
      onError: (error) => {
        // Say why, not just that it failed: the transport's message is the readable reason.
        const text = error.message;
        patch((message) => ({
          ...message,
          status: "error",
          parts: message.parts.length > 0 ? message.parts : [{ type: "text", text }],
        }));
        deps.setIsRunning(false);
        state.handle = null;
        state.streamed = [];
      },
    },
  );
  state.handle = handle;
  await handle.done;
}

/**
 * Build the external-store adapter for one thread. The object is cheap to rebuild each render
 * and every callback reads through `state.deps`, so it never closes over a stale snapshot.
 * Exported so the behaviour can be exercised without mounting assistant-ui.
 */
export function buildChatAdapter(state: RunState): ExternalStoreAdapter<ChatMessage> {
  const deps = () => state.deps;
  return {
    get messages() {
      return deps().messages;
    },
    setMessages: (next) => deps().setMessages(next),
    get isRunning() {
      return deps().isRunning;
    },
    convertMessage: toThreadMessageLike,
    adapters: deps().speech ? { speech: deps().speech } : undefined,
    onNew: async (append) => {
      const text = appendedText(append).trim();
      if (!text) return;
      const d = deps();
      const user: ChatMessage = {
        id: (d.newId ?? defaultNewId)(),
        threadId: d.thread.id,
        role: "user",
        parts: [{ type: "text", text }],
        createdAt: new Date().toISOString(),
      };
      const next = [...d.messages, user];
      d.setMessages(next);
      void d.repository.appendMessage(d.thread.id, user);
      await startRun(state, next);
    },
    onCancel: async () => {
      state.handle?.detach();
      state.handle = null;
      const d = deps();
      // Keep whatever streamed; the run is over from the user's point of view.
      d.setMessages(d.messages.map((m) => (m.status === "streaming" ? { ...m, status: "complete" } : m)));
      d.setIsRunning(false);
    },
    onReload: async () => {
      const d = deps();
      const cut = lastUserIndex(d.messages);
      if (cut === -1) return;
      const kept = d.messages.slice(0, cut + 1);
      // The old assistant reply after the last user message must not survive in the store, or a
      // reload would show the stale reply next to the regenerated one. Prune it before re-sending.
      const stale = d.messages.slice(cut + 1);
      for (const message of stale) {
        if (message.status === "streaming") continue;
        await d.repository.deleteMessage(d.thread.id, message.id);
      }
      d.setMessages(kept);
      await startRun(state, kept);
    },
    onDelete: async (messageId) => {
      const d = deps();
      await d.repository.deleteMessage(d.thread.id, messageId);
      d.setMessages(d.messages.filter((m) => m.id !== messageId));
    },
    onEdit: async (append) => {
      const d = deps();
      const editedId = append.sourceId;
      const text = appendedText(append).trim();
      if (!editedId) {
        await buildChatAdapter(state).onNew(append);
        return;
      }
      const index = d.messages.findIndex((m) => m.id === editedId);
      if (index === -1) return;
      const edited: ChatMessage = { ...d.messages[index], parts: [{ type: "text", text }] };
      const branch = await d.repository.createThread({
        title: d.thread.title,
        moduleId: d.thread.moduleId,
        backend: d.thread.backend,
        parentSessionId: d.thread.id,
        branchPointMessageId: editedId,
      });
      const branchMessages = d.messages.slice(0, index).concat(edited);
      for (const message of branchMessages) {
        await d.repository.appendMessage(branch.id, { ...message, threadId: branch.id });
      }
      // Switch the host to the branch before the re-send streams, so the user is looking at the
      // fork while its reply arrives (and is not stuck on the old thread if the stream stalls).
      d.setMessages(branchMessages.map((message) => ({ ...message, threadId: branch.id })));
      d.onThreadSwitched?.(branch);
      // The fork is not a dead end: re-send against the branch so the user sees a fresh reply.
      await startRun(state, branchMessages, branch);
    },
  };
}

/** assistant-ui runtime over the host's `ChatMessage[]`; the host owns the arrays, this owns the run. */
export function useChatRuntime(deps: ChatRuntimeDeps): AssistantRuntime {
  const state = useRef<RunState>({ handle: null, deps, streamed: [], lastToolCallId: new Map() });
  // A stable reader: an inline closure would be a new function every render, which rebuilds the
  // gate below and, through `onApprovalGate`, re-renders the host without end (React #301).
  const readDeps = useCallback(() => state.current.deps, []);
  const approval = useApprovalGate(readDeps, state.current.lastToolCallId);
  // The host may pass its own gate; otherwise the runtime's gate is the one the transport sees.
  state.current.deps = { ...deps, approval: deps.approval ?? approval.gate };
  // Handing the handle to the host is a side effect, not part of rendering.
  const onApprovalGate = deps.onApprovalGate;
  useEffect(() => {
    onApprovalGate?.(approval);
  }, [approval, onApprovalGate]);
  // assistant-ui's external-store runtime re-reads `messages` only when it is handed a NEW
  // adapter object (it diffs by reference in its layout effect). Rebuilding on the host's
 // message/isRunning change is what makes a sent message and its streamed reply appear; a
  // build-once adapter left the thread showing its empty state forever.
  const adapter = useMemo(
    () => buildChatAdapter(state.current),
    // `state.current.deps` is refreshed every render (above); these two fields are what the
    // runtime needs to see change. eslint is told the deps are intentional.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deps.messages, deps.isRunning],
  );
  return useExternalStoreRuntime<ChatMessage>(adapter);
}
