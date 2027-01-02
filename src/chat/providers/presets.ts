import type { ProviderId, ProviderProtocol } from "../types";

/**
 * A vendor the chat can connect to out of the box. The table is the single source of truth for
 * the settings page's provider list, the model registry's factory choice, and the discovery
 * step's endpoint shape. `compatible` has no base url of its own: the user supplies both the url
 * and the model id for a gateway that speaks the OpenAI wire protocol.
 */
export interface ProviderPreset {
  id: ProviderId;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  /** Relative path appended to `baseUrl` to list models (Task 8). */
  modelsPath: string;
  needsKey: boolean;
  extraHeaders?: Record<string, string>;
  /** Curated ids shown before discovery runs; empty for vendors we do not curate. */
  staticModels: string[];
  /**
   * The structured-output rung to assume before the settings page probes the model. Vendors
   * that only offer JSON mode (`json-object`) reject a `json_schema` response format; OpenAI
   * and Anthropic take a schema.
   */
  defaultStructuredOutput: "strict" | "schema" | "json-object" | "none";
  notes?: string;
}

export const providerPresets: ProviderPreset[] = [
  {
    id: "openai",
    name: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    modelsPath: "/models",
    needsKey: true,
    staticModels: ["gpt-6-astra", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"],
    defaultStructuredOutput: "schema",
  },
  {
    id: "anthropic",
    name: "Anthropic",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    modelsPath: "/models",
    needsKey: true,
    staticModels: ["claude-fable-5-1", "claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5"],
    defaultStructuredOutput: "schema",
  },
  {
    id: "google",
    name: "Google",
    protocol: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    modelsPath: "/models",
    needsKey: true,
    staticModels: ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.1-pro-preview", "gemini-2.5-pro"],
    defaultStructuredOutput: "schema",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    protocol: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    modelsPath: "/models",
    needsKey: true,
    extraHeaders: {
      "HTTP-Referer": "https://github.com/Fazmin/AILearningGuide",
      "X-Title": "Discover AI",
    },
    staticModels: ["openai/gpt-5.6-terra", "anthropic/claude-sonnet-5", "deepseek/deepseek-chat"],
    defaultStructuredOutput: "json-object",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    protocol: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1",
    modelsPath: "/models",
    needsKey: true,
    staticModels: ["deepseek-chat", "deepseek-reasoner"],
    defaultStructuredOutput: "json-object",
  },
  {
    id: "groq",
    name: "Groq",
    protocol: "openai-compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    modelsPath: "/models",
    needsKey: true,
    staticModels: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"],
    defaultStructuredOutput: "json-object",
  },
  {
    id: "together",
    name: "Together AI",
    protocol: "openai-compatible",
    baseUrl: "https://api.together.xyz/v1",
    modelsPath: "/models",
    needsKey: true,
    staticModels: ["meta-llama/Llama-3.3-70B-Instruct-Turbo", "deepseek-ai/DeepSeek-V3"],
    defaultStructuredOutput: "json-object",
  },
  {
    id: "mistral",
    name: "Mistral",
    protocol: "openai-compatible",
    baseUrl: "https://api.mistral.ai/v1",
    modelsPath: "/models",
    needsKey: true,
    staticModels: ["mistral-large-latest", "mistral-small-latest"],
    defaultStructuredOutput: "json-object",
  },
  {
    id: "xai",
    name: "xAI",
    protocol: "openai-compatible",
    baseUrl: "https://api.x.ai/v1",
    modelsPath: "/models",
    needsKey: true,
    staticModels: ["grok-4", "grok-3-mini"],
    defaultStructuredOutput: "json-object",
  },
  {
    id: "zhipu",
    name: "Zhipu AI (GLM)",
    protocol: "openai-compatible",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    modelsPath: "/models",
    needsKey: true,
    staticModels: ["glm-5.4", "glm-5.3", "glm-5.2", "glm-5", "glm-4.7"],
    defaultStructuredOutput: "json-object",
  },
  {
    id: "ollama",
    name: "Ollama",
    protocol: "openai-compatible",
    baseUrl: "http://localhost:11434/v1",
    modelsPath: "/models",
    needsKey: false,
    staticModels: [],
    defaultStructuredOutput: "json-object",
    notes: "Runs on this machine. No key needed.",
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    protocol: "openai-compatible",
    baseUrl: "http://localhost:1234/v1",
    modelsPath: "/models",
    needsKey: false,
    staticModels: [],
    defaultStructuredOutput: "json-object",
    notes: "Runs on this machine. No key needed.",
  },
  {
    id: "compatible",
    name: "OpenAI-compatible",
    protocol: "openai-compatible",
    baseUrl: "",
    modelsPath: "/models",
    needsKey: true,
    staticModels: [],
    defaultStructuredOutput: "json-object",
    notes: "Any gateway that speaks the OpenAI chat protocol. Enter its base URL and model id.",
  },
];

export function presetById(id: ProviderId): ProviderPreset | undefined {
  return providerPresets.find((preset) => preset.id === id);
}
