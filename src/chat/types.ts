// The chat data model shared by the Web (IndexedDB) and Desktop (SQLite) repositories, the
// transport, and assistant-ui's external-store runtime. Everything here is JSON-safe so a
// ChatMessage serialises unchanged into parts_json on the Rust side.

export type ChatRole = "user" | "assistant" | "system";

/** Every vendor the chat can talk to. `compatible` is the generic OpenAI-compatible endpoint. */
export type ProviderId =
  | "openai"
  | "anthropic"
  | "google"
  | "openrouter"
  | "deepseek"
  | "groq"
  | "together"
  | "mistral"
  | "xai"
  | "zhipu"
  | "ollama"
  | "lmstudio"
  | "compatible";

/** Which wire protocol a provider speaks; decides which AI SDK factory builds its model. */
export type ProviderProtocol = "openai" | "anthropic" | "google" | "openai-compatible";

/** What a model was measured to support. Filled by capability probing (Task 9) and cached on the config. */
export interface ModelCapabilities {
  tools: boolean;
  toolChoice: boolean;
  structuredOutput: "strict" | "schema" | "json-object" | "none";
  checkedAt: string;
}

/** A user's connection to one provider. Secrets are NOT here — they live in SecretStore. */
export interface ProviderConfig {
  id: ProviderId;
  baseUrl: string;
  model: string;
  enabled: boolean;
  capabilities?: ModelCapabilities;
  extraHeaders?: Record<string, string>;
}

/**
 * One model as the vendor's list endpoint describes it, normalised across protocols. Every field
 * beyond `id`/`displayName` is optional because vendors disagree on what they publish; discovery
 * never invents a value it was not given.
 */
export interface ModelInfo {
  id: string;
  displayName: string;
  contextWindow?: number;
  maxOutput?: number;
  inputModalities?: string[];
  supportsTools?: boolean;
  supportsStructuredOutput?: boolean;
  supportsReasoning?: boolean;
  /** USD per token, as OpenRouter reports it; absent for vendors that do not publish pricing. */
  pricing?: { prompt: number; completion: number };
  lifecycle?: string;
}

export type ChatPart =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | {
      type: "tool-call";
      toolCallId: string;
      toolName: string;
      args: unknown;
      /** Set by the runtime's approval gate; absent on calls that never needed approval. */
      approval?: "pending" | "approved" | "denied";
    }
  | { type: "tool-result"; toolCallId: string; result: unknown; isError?: boolean }
  | { type: "source"; url: string; title?: string }
  | { type: "file"; name: string; mime: string; size: number };

export type ChatMessageStatus = "streaming" | "complete" | "error";

export interface ChatMessage {
  id: string;
  // The thread this message belongs to; the Web store indexes by it, the Desktop row carries it as session_id.
  threadId: string;
  role: ChatRole;
  parts: ChatPart[];
  createdAt: string;
  model?: string;
  provider?: string;
  parentId?: string | null;
  status?: ChatMessageStatus;
}

// `backend` stays a free string for compatibility with the legacy per-lab guide, which wrote values
// like built-in, local, openai, anthropic, google, compatible, or <provider>-error. New code writes the provider id.
export interface ChatThread {
  id: string;
  title: string;
  moduleId: string | null;
  createdAt: string;
  updatedAt: string;
  backend: string;
  // Spec §11: editing a message branches by copying into a new thread that records its parent…
  parentSessionId?: string | null;
  // …and the message the fork happened at. BranchPickerPrimitive groups siblings by these two.
  branchPointMessageId?: string | null;
}
