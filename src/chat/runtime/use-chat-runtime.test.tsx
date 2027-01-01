// @vitest-environment jsdom
import { act, render, waitFor } from "@testing-library/react";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage, ChatPart, ChatThread } from "@app/chat/types";
import type { ChatRepository, ChatRequest, ChatStreamCallbacks, ChatTransport } from "@app/platform";
import { useChatRuntime, type ApprovalGateHandle, type ChatRuntimeDeps } from "./use-chat-runtime";
import { ChatError } from "@app/chat/errors";
import { resetToolsForTests, registerTool } from "@app/chat/tools/registry";
import type { ToolDefinition } from "@app/chat/tools/types";
import { z } from "zod";

type TextOf = (m: ChatMessage) => string;
const textOf: TextOf = (m) =>
  m.parts
    .filter((p): p is Extract<ChatPart, { type: "text" }> => p.type === "text")
    .map((p) => p.text)
    .join("");

function fakeRepository() {
  const threads = new Map<string, ChatThread>();
  const messages = new Map<string, ChatMessage[]>();
  const repo: ChatRepository = {
    async listThreads() {
      return [...threads.values()];
    },
    async createThread(input) {
      const thread: ChatThread = {
        id: `thread-${threads.size + 1}`,
        title: input.title,
        moduleId: input.moduleId,
        backend: input.backend,
        createdAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
        parentSessionId: input.parentSessionId ?? null,
        branchPointMessageId: input.branchPointMessageId ?? null,
      };
      threads.set(thread.id, thread);
      messages.set(thread.id, []);
      return thread;
    },
    async renameThread() {},
    async deleteThread(id) {
      threads.delete(id);
      messages.delete(id);
    },
    async touchThread() {},
    async listMessages(id) {
      return messages.get(id) ?? [];
    },
    async appendMessage(threadId, message) {
      const list = messages.get(threadId) ?? [];
      list.push(message);
      messages.set(threadId, list);
    },
    async updateMessage(message) {
      const list = messages.get(message.threadId) ?? [];
      const index = list.findIndex((m) => m.id === message.id);
      if (index === -1) list.push(message);
      else list[index] = message;
      messages.set(message.threadId, list);
    },
    async deleteMessage(threadId, messageId) {
      const list = messages.get(threadId) ?? [];
      messages.set(
        threadId,
        list.filter((m) => m.id !== messageId),
      );
    },
  };
  return { repo, threads, messages };
}

/** An in-memory secret store so the web tools can be constructed without localStorage. */
function fakeSecretStore() {
  const secrets = new Map<string, string>();
  return {
    set: async (provider: string, secret: string) => void secrets.set(provider, secret),
    get: async (provider: string) => secrets.get(provider) ?? null,
    delete: async (provider: string) => void secrets.delete(provider),
    has: async (provider: string) => secrets.has(provider),
  };
}

/** A transport whose stream the test drives by hand: it captures the callbacks and returns them. */
function manualTransport() {
  const captured: { request: ChatRequest; callbacks: ChatStreamCallbacks }[] = [];
  const detach = vi.fn();
  const dones: Array<() => void> = [];
  const transport: ChatTransport = {
    stream(request, callbacks) {
      captured.push({ request, callbacks });
      let resolve!: () => void;
      const done = new Promise<void>((r) => (resolve = r));
      dones.push(resolve);
      // `done` settles when the run settles; the runtime's onEnd/onError wrappers call back
      // into the host, and the test resolves the deferred alongside them.
      const settle = () => resolve();
      const wrapped: ChatStreamCallbacks = {
        onPart: (p) => callbacks.onPart(p),
        onEnd: (m) => {
          callbacks.onEnd(m);
          settle();
        },
        onError: (e) => {
          callbacks.onError(e);
          settle();
        },
      };
      captured[captured.length - 1].callbacks = wrapped;
      return { detach, done };
    },
  };
  return { transport, captured, detach, dones };
}

const newId = (() => {
  let n = 0;
  return () => `id-${++n}`;
})();

function Harness({
  transport,
  repository,
  thread,
  onThreadSwitched,
  buildRequest,
  context,
  web,
  courseToolDeps,
  webToolDeps,
  studioToolDeps,
  expose,
}: {
  transport: ChatTransport;
  repository: ChatRepository;
  thread: ChatThread;
  onThreadSwitched?: (t: ChatThread) => void;
  buildRequest?: ChatRuntimeDeps["buildRequest"];
  context?: ChatRuntimeDeps["context"];
  web?: boolean;
  courseToolDeps?: ChatRuntimeDeps["courseToolDeps"];
  webToolDeps?: ChatRuntimeDeps["webToolDeps"];
  studioToolDeps?: ChatRuntimeDeps["studioToolDeps"];
  expose: (api: {
    messages: ChatMessage[];
    isRunning: boolean;
    send: (text: string) => Promise<void>;
    cancel: () => Promise<void>;
    edit: (id: string, text: string) => Promise<void>;
    approve: (toolCallId: string, ok: boolean) => void;
  }) => void;
}) {
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [isRunning, setIsRunning] = React.useState(false);
  const gateRef = React.useRef<ApprovalGateHandle | null>(null);
  const runtime = useChatRuntime({
    thread,
    messages,
    setMessages: (next) => {
      setMessages(Array.from(next));
    },
    transport,
    repository,
    context,
    web: web ?? false,
    courseToolDeps,
    studioToolDeps,
    webToolDeps: webToolDeps ?? (() => ({ secretStore: fakeSecretStore(), settings: { getSetting: async () => null, setSetting: async () => undefined } })),
    onApprovalGate: (handle) => {
      gateRef.current = handle;
    },
    buildRequest:
      buildRequest ??
      ((msgs, abortSignal) => ({ threadId: thread.id, messages: Array.from(msgs), moduleId: null, model: {} as never, providerId: "openai", modelId: "m", abortSignal })),
    isRunning,
    setIsRunning,
    onThreadSwitched,
    newId,
  });
  expose({
    get messages() {
      return messages;
    },
    isRunning,
    send: async (text) => {
      await (runtime as unknown as { thread: { append: (text: string) => Promise<void> } }).thread.append(text);
    },
    cancel: async () => {
      await (runtime as unknown as { thread: { cancelRun: () => Promise<void> } }).thread.cancelRun();
    },
    edit: async (id, text) => {
      // The edit composer's save is an append carrying `sourceId`; that is the public contract
      // the runtime routes to the adapter's onEdit.
      await (runtime as unknown as { thread: { append: (m: { sourceId: string; content: string }) => Promise<void> } }).thread.append({
        sourceId: id,
        content: text,
      });
    },
    approve: (toolCallId, ok) => {
      gateRef.current!.approveTool(toolCallId, ok);
    },
  });
  return null;
}

describe("useChatRuntime", () => {
  it("send: appends the user message, streams an assistant message, persists the final as complete", async () => {
    const { repo, messages } = fakeRepository();
    const thread = await repo.createThread({ title: "T", moduleId: "attention", backend: "openai" });
    const { transport, captured } = manualTransport();
    let api!: Parameters<Parameters<typeof Harness>[0]["expose"]>[0];
    render(<Harness transport={transport} repository={repo} thread={thread} expose={(a) => (api = a)} onThreadSwitched={undefined} />);

    await act(async () => {
      await api.send("What is attention?");
    });
    // User message is in state and persisted; a streaming assistant placeholder exists.
    expect(api.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(api.messages[0].status).toBeUndefined();
    expect(api.messages[1].status).toBe("streaming");
    expect(api.isRunning).toBe(true);
    expect(await repo.listMessages(thread.id)).toHaveLength(1);
    expect(captured).toHaveLength(1);
    expect(captured[0].request.messages.map((m) => m.role)).toEqual(["user"]);
    expect(textOf(captured[0].request.messages[0])).toBe("What is attention?");

    await act(async () => {
      captured[0].callbacks.onPart({ type: "text", text: "Attention is" });
      captured[0].callbacks.onPart({ type: "text", text: " a weighted sum." });
    });
    expect(textOf(api.messages[1])).toBe("Attention is a weighted sum.");
    expect(api.messages[1].status).toBe("streaming");

    const final: ChatMessage = { ...api.messages[1], status: "complete" };
    await act(async () => {
      captured[0].callbacks.onEnd(final);
      await Promise.resolve();
    });
    expect(api.messages[1].status).toBe("complete");
    expect(api.isRunning).toBe(false);
    const stored = await repo.listMessages(thread.id);
    expect(stored.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(stored[1].status).toBe("complete");
  });

  it("cancel: detaches the stream, keeps the partial text as complete, and marks idle", async () => {
    const { repo } = fakeRepository();
    const thread = await repo.createThread({ title: "T", moduleId: null, backend: "openai" });
    const { transport, captured, detach } = manualTransport();
    let api!: Parameters<Parameters<typeof Harness>[0]["expose"]>[0];
    render(<Harness transport={transport} repository={repo} thread={thread} expose={(a) => (api = a)} onThreadSwitched={undefined} />);

    await act(async () => {
      await api.send("hello");
    });
    await act(async () => {
      captured[0].callbacks.onPart({ type: "text", text: "partial" });
    });
    await act(async () => {
      await api.cancel();
    });
    expect(detach).toHaveBeenCalledOnce();
    expect(textOf(api.messages[1])).toBe("partial");
    expect(api.messages[1].status).toBe("complete");
    expect(api.isRunning).toBe(false);
  });

  it("edit: creates a new thread recording parent and branch point, truncates history, leaves the old thread intact", async () => {
    const { repo, messages } = fakeRepository();
    const thread = await repo.createThread({ title: "Attention", moduleId: "attention", backend: "openai" });
    const { transport, captured } = manualTransport();
    const switched: ChatThread[] = [];
    let api!: Parameters<Parameters<typeof Harness>[0]["expose"]>[0];
    render(<Harness transport={transport} repository={repo} thread={thread} expose={(a) => (api = a)} onThreadSwitched={(t) => switched.push(t)} />);

    // Seed a completed exchange in the OLD thread: user "q1" → assistant "a1", user "q2" → assistant "a2".
    await act(async () => {
      await api.send("q1");
    });
    await act(async () => {
      captured[0].callbacks.onEnd({ ...api.messages[1], status: "complete", parts: [{ type: "text", text: "a1" }] });
      await Promise.resolve();
    });
    await act(async () => {
      await api.send("q2");
    });
    await act(async () => {
      captured[1].callbacks.onEnd({ ...api.messages[3], status: "complete", parts: [{ type: "text", text: "a2" }] });
      await Promise.resolve();
    });
    expect(api.messages.map(textOf)).toEqual(["q1", "a1", "q2", "a2"]);
    const oldThreadMessagesBefore = [...(messages.get(thread.id) ?? [])];

    // Edit the FIRST user message.
    let editPromise!: Promise<void>;
    await act(async () => {
      // The edit re-sends against the branch; that stream is still open, so the edit's own
      // promise has not settled — the fork itself is already complete and switched to.
      editPromise = api.edit(api.messages[0].id, "q1 edited");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(switched).toHaveLength(1);
    const branch = switched[0];
    expect(branch.parentSessionId).toBe(thread.id);
    expect(branch.branchPointMessageId).toBe(api.messages[0].id);
    // The new thread's history stops at the edited message (inclusive) with the new text…
    expect(messages.get(branch.id)?.map(textOf)).toEqual(["q1 edited"]);
    // …and the old thread is untouched.
    expect(messages.get(thread.id)).toEqual(oldThreadMessagesBefore);
    // A new stream was started for the branch with the edited user message as its last user turn.
    expect(captured).toHaveLength(3);
    expect(captured[2].request.threadId).toBe(branch.id);
    expect(textOf(captured[2].request.messages.at(-1)!)).toBe("q1 edited");
    await act(async () => {
      captured[2].callbacks.onEnd({ ...api.messages.at(-1)!, status: "complete", parts: [{ type: "text", text: "a1 edited" }] });
      await editPromise;
    });
  });

  it("settles the thread with the error text when the request cannot be built", async () => {
    // Desktop hits this on every chat (the keychain read-back is null) and Web hits it when no
    // model slot is configured. There is no transport yet, so nothing else would report it.
    const { transport } = manualTransport();
    const { repo } = fakeRepository();
    const thread = await repo.createThread({ title: "T", moduleId: "attention", backend: "openai" });
    const stream = vi.fn(transport.stream);
    let api!: Parameters<Parameters<typeof Harness>[0]["expose"]>[0];
    render(
      <Harness
        transport={{ ...transport, stream }}
        repository={repo}
        thread={thread}
        onThreadSwitched={undefined}
        buildRequest={async () => {
          throw new ChatError("auth", "Re-enter your API key in Settings → AI connection to chat from the desktop app.");
        }}
        expose={(a) => (api = a)}
      />,
    );
    await act(async () => {
      await api!.send("hello");
    });
    const assistant = api!.messages.at(-1)!;
    expect(assistant.role).toBe("assistant");
    expect(assistant.status).toBe("error");
    expect(textOf(assistant)).toContain("Re-enter your API key");
    expect(api!.isRunning).toBe(false);
    expect(stream).not.toHaveBeenCalled();
  });

  it("forwards the scoped lab context into the transport request", async () => {
    // ThreadView builds the lab context and hands it to the runtime; the runtime is the only
    // place that can attach it to the request. Without this the transport would send an
    // empty-context prompt on both platforms and "About <lab>" would be silently dead.
    const context = { moduleTitle: "Attention", mode: "plain" as const, objectives: ["o"], currentStep: "Step 1", stateJson: "{}" };
    const { transport } = manualTransport();
    const { repo } = fakeRepository();
    const thread = await repo.createThread({ title: "T", moduleId: "attention", backend: "openai" });
    const stream = vi.fn(transport.stream);
    let api!: Parameters<Parameters<typeof Harness>[0]["expose"]>[0];
    render(
      <Harness
        transport={{ ...transport, stream }}
        repository={repo}
        thread={thread}
        onThreadSwitched={undefined}
        context={context}
        expose={(a) => (api = a)}
      />,
    );
    await act(async () => {
      await api!.send("hello");
    });
    expect(stream).toHaveBeenCalledTimes(1);
    expect(stream.mock.calls[0][0].context).toEqual(context);
  });

  it("leaves the request context undefined when the runtime has none", async () => {
    const { transport } = manualTransport();
    const { repo } = fakeRepository();
    const thread = await repo.createThread({ title: "T", moduleId: null, backend: "openai" });
    const stream = vi.fn(transport.stream);
    let api!: Parameters<Parameters<typeof Harness>[0]["expose"]>[0];
    render(
      <Harness
        transport={{ ...transport, stream }}
        repository={repo}
        thread={thread}
        onThreadSwitched={undefined}
        expose={(a) => (api = a)}
      />,
    );
    await act(async () => {
      await api!.send("hello");
    });
    expect(stream.mock.calls[0][0].context).toBeUndefined();
  });

  describe("tool gating and approval", () => {
   const courseDeps = () => ({
     search: async () => [],
     store: {
       get activeModuleId() {
         return "second-lab";
       },
       openModule: vi.fn(),
       setCurrentStep: vi.fn(),
       setSearchFocus: vi.fn(),
       mode: "plain" as const,
       moduleStates: {},
       progress: {},
     },
     modulesById: new Map([["second-lab", { id: "second-lab", slug: "second-lab", title: "Second Lab", steps: ["One"] }]]),
     modulesBySlug: new Map([["second-lab", { id: "second-lab", slug: "second-lab", title: "Second Lab", steps: ["One"] }]]),
   });

   async function sendAndGetStream(options: { web?: boolean; context?: ChatRuntimeDeps["context"]; live?: { current: string }; studioToolDeps?: ChatRuntimeDeps["studioToolDeps"] }) {
     const { transport, captured } = manualTransport();
     const { repo } = fakeRepository();
     const thread = await repo.createThread({ title: "T", moduleId: "attention", backend: "openai" });
     let api!: Parameters<Parameters<typeof Harness>[0]["expose"]>[0];
     render(
       <Harness
         transport={transport}
         repository={repo}
         thread={thread}
         web={options.web}
         context={options.context}
         courseToolDeps={courseDeps}
         studioToolDeps={options.studioToolDeps}
         expose={(a) => (api = a)}
       />,
     );
     await act(async () => {
       await api!.send("hello");
     });
      return { request: captured[0].request, callbacks: captured[0].callbacks, get api() { return api; } };
   }

   it("offers no web tools while the Web toggle is off, and course tools when scoped", async () => {
     const { request } = await sendAndGetStream({
       web: false,
       context: { moduleTitle: "Attention", mode: "plain", objectives: ["o"], currentStep: "Step 1", stateJson: "{}" },
     });
     const names = (request.tools ?? []).map((tool) => tool.name);
     expect(names).not.toContain("web_search");
     expect(names).not.toContain("read_url");
     expect(names).toContain("open_module");
     expect(names).toContain("get_current_lab_state");
     expect(names).toContain("search_course");
   });

   it("offers the web tools once the Web toggle is on", async () => {
     const { request } = await sendAndGetStream({ web: true });
     const names = (request.tools ?? []).map((tool) => tool.name);
     expect(names).toContain("web_search");
     expect(names).toContain("read_url");
   });

   it("offers the studio tools whenever the host wires the studio store", async () => {
     const studioStore = {
       getState: () => ({
         state: null,
         error: null,
         start: async () => undefined,
         confirmA: async () => undefined,
         confirmB: () => undefined,
         regenerate: async () => undefined,
       }),
     } as never;
     const { request } = await sendAndGetStream({ studioToolDeps: () => studioStore });
     const names = (request.tools ?? []).map((tool) => tool.name);
     expect(names).toEqual(expect.arrayContaining(["course_start", "course_confirm", "course_regenerate", "course_status"]));
   });
  it("flags a needsApproval call pending, then approved, and only then lets the tool run", async () => {
      const run = await sendAndGetStream({
        context: { moduleTitle: "Attention", mode: "plain", objectives: ["o"], currentStep: "Step 1", stateJson: "{}" },
      });
      const open = (run.request.tools ?? []).find((tool) => tool.name === "open_module")!;
      const execute = vi.fn(open.execute);
      // The transport emits the tool-call part BEFORE consulting the gate; mirror that order.
      await act(async () => {
        run.callbacks.onPart({ type: "tool-call", toolCallId: "call-1", toolName: "open_module", args: { moduleIdOrSlug: "attention" } });
      });
      let decision!: Promise<boolean>;
      await act(async () => {
        decision = run.request.approval!.request("open_module", { moduleIdOrSlug: "attention" });
      });
      await waitFor(() => {
        const pendingCall = run.api.messages.flatMap((m) => m.parts).find((p): p is Extract<ChatPart, { type: "tool-call" }> => p.type === "tool-call");
        expect(pendingCall?.approval).toBe("pending");
      });
      expect(execute).not.toHaveBeenCalled();
      await act(async () => {
        run.api.approve("call-1", true);
      });
      await expect(decision).resolves.toBe(true);
      await waitFor(() => {
        expect(run.api.messages.flatMap((m) => m.parts).find((p) => p.type === "tool-call")).toMatchObject({ approval: "approved" });
      });
    });

    it("denies without running the tool and flags the part denied", async () => {
      const run = await sendAndGetStream({
        context: { moduleTitle: "Attention", mode: "plain", objectives: ["o"], currentStep: "Step 1", stateJson: "{}" },
      });
      const open = (run.request.tools ?? []).find((tool) => tool.name === "open_module")!;
      const execute = vi.fn(open.execute);
      await act(async () => {
        run.callbacks.onPart({ type: "tool-call", toolCallId: "call-2", toolName: "open_module", args: {} });
      });
      let decision!: Promise<boolean>;
      await act(async () => {
        decision = run.request.approval!.request("open_module", {});
      });
      await act(async () => {
        run.api.approve("call-2", false);
      });
      await expect(decision).resolves.toBe(false);
      expect(execute).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(run.api.messages.flatMap((m) => m.parts).find((p) => p.type === "tool-call")).toMatchObject({ approval: "denied" });
      });
    });


   it("builds the course tools per request with live deps, so lab state reflects the lab open at send time", async () => {
     const labAt = { current: "first-lab" };
     const deps = courseDeps();
     const liveDeps = {
       ...deps,
       store: {
         ...deps.store,
         get activeModuleId() {
           return labAt.current;
         },
       },
       modulesById: new Map([
         ["first-lab", { id: "first-lab", slug: "first-lab", title: "First Lab", steps: ["One"] }],
         ["second-lab", { id: "second-lab", slug: "second-lab", title: "Second Lab", steps: ["One"] }],
       ]),
       modulesBySlug: new Map(),
     };
     const { transport, captured } = manualTransport();
     const { repo } = fakeRepository();
     const thread = await repo.createThread({ title: "T", moduleId: null, backend: "openai" });
     let api!: Parameters<Parameters<typeof Harness>[0]["expose"]>[0];
     render(
       <Harness
         transport={transport}
         repository={repo}
         thread={thread}
         context={{ moduleTitle: "First", mode: "plain", objectives: ["o"], currentStep: "Step 1", stateJson: "{}" }}
         courseToolDeps={() => liveDeps}
         expose={(a) => (api = a)}
       />,
     );
     // Switch labs AFTER mount but BEFORE the send: a snapshot taken at mount would report the old lab.
     labAt.current = "second-lab";
     await act(async () => {
       await api!.send("where am i");
     });
     const state = (captured[0].request.tools ?? []).find((tool) => tool.name === "get_current_lab_state")!;
     const result = await state.execute({}, { threadId: thread.id, moduleId: null, signal: new AbortController().signal, approval: { request: async () => true } });
     expect(result.text).toContain("Second Lab");
   });
 });
});
