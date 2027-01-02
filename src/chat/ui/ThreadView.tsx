import { ActionBarPrimitive, MessagePrimitive, ThreadPrimitive } from "@assistant-ui/react";
import type { SpeechSynthesisAdapter } from "@assistant-ui/core";
import { useCallback, useMemo, useState } from "react";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import type { ChatMessage, ChatThread } from "@app/chat/types";
import { ChatError } from "@app/chat/errors";
import { useChatRuntime, type ChatContext } from "@app/chat/runtime/use-chat-runtime";
import type { ApprovalGateHandle } from "@app/chat/runtime/use-chat-runtime";
import { buildModel } from "@app/chat/providers/registry";
import { presetById } from "@app/chat/providers/presets";
import { isDesktop, chatRepository, chatTransport, localRuntime, providerConfigStore, secretStore, settingsSync, windowChrome } from "@app/platform";
import { useAppStore } from "@app/store/app-store";
import { useChatStore } from "@app/store/chat-store";
import { useCourseStudioStore } from "@app/store/course-studio-store";
import { modules, modulesById, modulesBySlug } from "@app/modules/registry";
import { Composer } from "./Composer";
import { MessageParts } from "./MessageParts";
import "./threads.css";

/** The scoped suggestions the old per-lab guide offered; generic ones for a general chat. */
export const SCOPED_SUGGESTIONS = ["What should I notice?", "Give me something to try", "Where does this break?"] as const;
export const GENERAL_SUGGESTIONS = ["Explain the big picture", "Quiz me on what I just read", "What should I learn next?"] as const;

/** Text of a message for the action bar's copy/speak buttons. */
export function messageText(message: ChatMessage): string {
  return message.parts
    .filter((part): part is Extract<ChatMessage["parts"][number], { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

/** The lab context the runtime sends with every message, or undefined for a general chat. */
export function buildContext(moduleId: string | null): ChatContext | undefined {
  if (!moduleId) return undefined;
  const module = modulesById.get(moduleId);
  if (!module) return undefined;
  const app = useAppStore.getState();
  const step = Math.min(app.progress[module.id]?.currentStep ?? 0, module.steps.length - 1);
  return {
    moduleTitle: module.title,
    mode: app.mode,
    objectives: module.objectives,
    currentStep: module.steps[step],
    stateJson: JSON.stringify({ ...module.initialState, ...(app.moduleStates[module.id] ?? {}) }),
  };
}

/**
 * Resolve the chat slot's model for a run. The desktop keychain is write-only from the app, so
 * a desktop run whose key cannot be read back asks the learner to re-enter it in Settings; a
 * Rust proxy that signs the request with the stored key is a stage-5 follow-up.
 */
export async function buildRequestFor(messages: readonly ChatMessage[]) {
  const slots = await providerConfigStore().slotModels();
  const slot = slots.chat;
  if (!slot) throw new ChatError("auth", "Choose a model in Settings → AI connection before chatting.");
  const config = await providerConfigStore().get(slot.providerId);
  if (!config) throw new ChatError("auth", `Provider "${slot.providerId}" is not configured.`);
  const secret = await secretStore().get(slot.providerId);
  if (isDesktop() && !secret && (presetById(slot.providerId as never)?.needsKey ?? true)) {
    throw new ChatError("auth", "Re-enter your API key in Settings → AI connection to chat from the desktop app.");
  }
  return {
    threadId: "",
    messages: [...messages],
    moduleId: useChatStore.getState().scopedModuleId,
    model: buildModel({ ...config, model: slot.modelId }, secret),
    providerId: slot.providerId,
    modelId: slot.modelId,
  };
}

/**
 * The action bar's Speak button, routed through the platform's engine: the Rust `speak_text`
 * command on desktop, the Web Speech API in a browser. assistant-ui only needs `speak(text)` to
 * hand back an object whose `cancel` stops playback.
 */
export function platformSpeechAdapter(): SpeechSynthesisAdapter {
  return {
    speak: (text) => {
      let status: SpeechSynthesisAdapter.Status = { type: "running" };
      const listeners = new Set<() => void>();
      const emit = () => listeners.forEach((listener) => listener());
      void localRuntime()
        .speak(text)
        .then(() => {
          status = { type: "ended", reason: "finished" };
          emit();
        })
        .catch(() => {
          status = { type: "ended", reason: "error" };
          emit();
        });
      return {
        get status() {
          return status;
        },
        cancel: () => {
          void localRuntime().stopSpeaking();
          status = { type: "ended", reason: "cancelled" };
          emit();
        },
        subscribe: (callback) => {
          listeners.add(callback);
          return () => listeners.delete(callback);
        },
      };
    },
  };
}

function MessageBody({
  message,
  onOpen,
  onApprove,
}: {
  message: ChatMessage;
  onOpen: (url: string) => void;
  onApprove?: (toolCallId: string, ok: boolean) => void;
}) {
  return <MessageParts parts={message.parts} role={message.role} onOpen={onOpen} onApprove={onApprove} />;
}

/**
 * The conversation: assistant-ui's thread primitives over our runtime, each message rendered by
 * `MessageParts`, with copy/reload/speak on assistant messages and suggestions when empty.
 */
export function ThreadView({ thread, picker }: { thread: ChatThread; picker?: React.ReactNode }) {
  const messages = useChatStore((state) => state.messages);
  const setMessages = useChatStore((state) => state.setMessages);
  const openThread = useChatStore((state) => state.openThread);
  const scopedModuleId = useChatStore((state) => state.scopedModuleId);
  const webSearch = useChatStore((state) => state.webSearch);
  const [running, setRunning] = useState(false);
  const context = useMemo(() => buildContext(scopedModuleId), [scopedModuleId]);
  const [approval, setApproval] = useState<ApprovalGateHandle | null>(null);
  const open = (url: string) => void windowChrome().openExternal(url);

  // The course tools read the store live, per request, so lab state is the lab open at send time.
  const courseToolDeps = () => {
    const app = useAppStore.getState();
    return {
      search: (query: string, limit: number) => localRuntime().searchContent(query, limit),
      store: {
        openModule: (id: string) => app.openModule(id),
        setCurrentStep: (id: string, step: number) => app.setCurrentStep(id, step),
        setSearchFocus: (focus: Parameters<typeof app.setSearchFocus>[0]) => app.setSearchFocus(focus),
        get activeModuleId() {
          return useAppStore.getState().activeModuleId;
        },
        get mode() {
          return useAppStore.getState().mode;
        },
        get moduleStates() {
          return useAppStore.getState().moduleStates;
        },
        get progress() {
          return useAppStore.getState().progress;
        },
      },
      modulesById: new Map(modules.map((module) => [module.id, module])),
      modulesBySlug,
    };
  };

  const runtime = useChatRuntime({
    thread,
    messages,
    setMessages: (next) => setMessages([...next]),
    transport: chatTransport(),
    repository: chatRepository(),
    context,
    web: webSearch,
    onApprovalGate: useCallback((handle: ApprovalGateHandle) => setApproval(handle), []),
    courseToolDeps,
    // The studio tools (course_start, course_confirm, course_regenerate, course_status) act on
    // the same store the Studio tab shows, read live per request.
    studioToolDeps: () => useCourseStudioStore,
    webToolDeps: () => ({ secretStore: secretStore(), settings: settingsSync() }),
    buildRequest: (next) => buildRequestFor(next),
    isRunning: running,
    setIsRunning: setRunning,
    onThreadSwitched: (branch) => openThread(branch.id),
    speech: platformSpeechAdapter(),
  });

  const suggestions = scopedModuleId ? SCOPED_SUGGESTIONS : GENERAL_SUGGESTIONS;
  const byId = useMemo(() => new Map(messages.map((message) => [message.id, message])), [messages]);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="chat-view">
        <ThreadPrimitive.Viewport className="chat-view__viewport">
          <ThreadPrimitive.Empty>
            <div className="chat-view__empty">
              <p>Ask about {scopedModuleId ? "this lab" : "what you are learning"}.</p>
              <div className="chat-view__suggestions">
                {suggestions.map((suggestion) => (
                  <ThreadPrimitive.Suggestion key={suggestion} prompt={suggestion} method="replace" autoSend={false}>
                    {suggestion}
                  </ThreadPrimitive.Suggestion>
                ))}
              </div>
            </div>
          </ThreadPrimitive.Empty>
          <ThreadPrimitive.Messages>
            {({ message }) => {
              const ours = message.id ? byId.get(message.id) : undefined;
              if (!ours) return null;
              const isAssistant = ours.role === "assistant";
              return (
                <MessagePrimitive.Root className={`chat-message chat-message--${ours.role}`}>
                  <span className="chat-message__who">{isAssistant ? "Guide" : "You"}</span>
                  <MessageBody message={ours} onOpen={open} onApprove={approval?.approveTool} />
                  {isAssistant && ours.status !== "streaming" && (
                    <ActionBarPrimitive.Root className="chat-message__actions">
                      <ActionBarPrimitive.Copy />
                      <ActionBarPrimitive.Reload />
                      <ActionBarPrimitive.Speak />
                    </ActionBarPrimitive.Root>
                  )}
                </MessagePrimitive.Root>
              );
            }}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Viewport>
        <Composer picker={picker} />
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}
