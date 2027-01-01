export { isDesktop } from "./detect";
export { desktopSecretStore, secretStore, webSecretStore } from "./secret-store";
export type { InvokeFn, SecretStore } from "./secret-store";
export { desktopSettingsSync, settingsSync, webSettingsSync } from "./settings-sync";
export type { ProgressRecord, SettingsSync } from "./settings-sync";
export { desktopLocalRuntime, localRuntime, webLocalRuntime } from "./local-runtime";
export type {
  LocalAiCommand,
  LocalAiProgress,
  LocalAiState,
  LocalAiStatus,
  LocalChatChunk,
  LocalChatRequest,
  LocalRuntime,
} from "./local-runtime";
export { desktopWindowChrome, webWindowChrome, windowChrome } from "./window-chrome";
export type { ChromeWindow, WindowChrome } from "./window-chrome";
export { chatRepository, desktopChatRepository, webChatRepository } from "./chat-repository";
export type { ChatRepository } from "./chat-repository";
export {
  desktopProviderConfigStore,
  providerConfigStore,
  webProviderConfigStore,
  webSlotModels,
} from "./provider-config";
export type { ModelSlot, ProviderConfigStore, SlotModel, SlotModels } from "./provider-config";
export { chatTransport, desktopChatTransport, webChatTransport } from "./chat-transport";
export type {
  ChatContext,
  ChatRequest,
  ChatStreamCallbacks,
  ChatStreamHandle,
  ChatTransport,
} from "./chat-transport";
export { desktopMcp, mcp, mcpCallTool, mcpListTools, webMcp, MCP_TIMEOUT_SECONDS } from "./mcp";
export type { Mcp, McpToolInfo } from "./mcp";
export {
  desktopUserCourseRepository,
  rebuildUserSearchIndex,
  userCourseRepository,
  webUserCourseRepository,
} from "./user-course-repository";
