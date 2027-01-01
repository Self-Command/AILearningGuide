/**
 * Desktop-only capabilities behind one interface: the local llama.cpp model, read-aloud
 * speech, and content search. On the Web the local model is absent (the panel says so),
 * speech uses the browser's SpeechSynthesis, and search runs over the bundled index.
 *
 * Every Desktop method is a thin pass-through to an existing Rust command with the same
 * name and argument shape; `src-tauri/` is not aware of this layer. Streaming for local
 * chat stays with the component's `listen("local-chat-chunk")` subscription — `localChat`
 * resolves to the final string only, so the two never double-consume the stream.
 */
import { invoke } from "@tauri-apps/api/core";
import index from "../search/content-index.json";
import { mergeSearchHits } from "../search/merge";
import { searchDocuments } from "../search/query";
import type { SearchHit, SearchIndexFile } from "../search/types";
import { isDesktop } from "./detect";
import type { InvokeFn } from "./secret-store";

export type LocalAiState = "notInstalled" | "installing" | "ready" | "running" | "error";

export interface LocalAiStatus {
  state: LocalAiState;
  engine: string;
  engineVersion: string;
  platform: string;
  modelId: string;
  modelName: string;
  modelBytes: number;
  modelSha256: string;
  engineInstalled: boolean;
  modelInstalled: boolean;
  serverRunning: boolean;
  port: number | null;
  error: string | null;
}

export interface LocalAiProgress {
  stage: "prepare" | "engine" | "model" | "verify" | "extract" | "launch" | "ready" | "cancel" | "error";
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export interface LocalChatChunk {
  requestId: string;
  content: string;
  done: boolean;
}

/** Mirrors `LocalChatRequest` in `src-tauri/src/local_ai.rs` (camelCase on the wire). */
export interface LocalChatRequest {
  requestId: string;
  moduleTitle: string;
  mode: string;
  objectives: string[];
  currentStep: string;
  stateJson: string;
  message: string;
}

export type LocalAiCommand =
  | "install_local_ai"
  | "start_local_ai"
  | "stop_local_ai"
  | "remove_local_ai"
  | "local_ai_status";

export interface LocalRuntime {
  readonly desktop: boolean;
  localAiStatus(): Promise<LocalAiStatus | null>;
  /** Runs a status-returning local-model command. `cancel_local_ai_install` is separate because it returns nothing. */
  localAiCommand(command: LocalAiCommand): Promise<LocalAiStatus>;
  cancelLocalAiInstall(): Promise<void>;
  localChat(request: LocalChatRequest): Promise<string>;
  speak(text: string): Promise<void>;
  stopSpeaking(): Promise<void>;
  searchContent(query: string, limit: number): Promise<SearchHit[]>;
}

const bundled = index as SearchIndexFile;
const DESKTOP_ONLY = "Local model is only available in the desktop app.";

function bundledSearch(query: string, limit: number): SearchHit[] {
  return searchDocuments(bundled.documents, query, limit);
}

/** The browser's SpeechSynthesis path, moved here from `lib/speech.ts`. Each runtime owns its cancel flag. */
function webSpeaker() {
  let cancelled = false;

  function pickVoice(): SpeechSynthesisVoice | null {
    const voices = window.speechSynthesis.getVoices();
    const lang = (document.documentElement.lang || navigator.language || "en").toLowerCase();
    const prefix = lang.slice(0, 2);
    const local = voices.filter((voice) => voice.localService);
    const pool = local.length > 0 ? local : voices;
    return (
      pool.find((voice) => voice.default && voice.lang.toLowerCase().startsWith(lang)) ??
      pool.find((voice) => voice.default) ??
      pool.find((voice) => voice.lang.toLowerCase().startsWith(prefix)) ??
      pool[0] ??
      null
    );
  }

  function waitForVoices() {
    if (window.speechSynthesis.getVoices().length > 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = () => {
        window.speechSynthesis.removeEventListener("voiceschanged", done);
        resolve();
      };
      window.speechSynthesis.addEventListener("voiceschanged", done);
      window.setTimeout(done, 400);
    });
  }

  function speakChunk(text: string, voice: SpeechSynthesisVoice | null) {
    return new Promise<void>((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text);
      if (voice) utterance.voice = voice;
      utterance.onend = () => resolve();
      utterance.onerror = (event) => {
        if (event.error === "canceled" || event.error === "interrupted") resolve();
        else reject(new Error(`Speech failed: ${event.error}`));
      };
      window.speechSynthesis.speak(utterance);
    });
  }

  return {
    async speak(text: string, chunks: string[]) {
      if (!("speechSynthesis" in window)) {
        throw new Error("Speech is not available in this window.");
      }
      await waitForVoices();
      const voice = pickVoice();
      window.speechSynthesis.cancel();
      for (const chunk of chunks) {
        if (cancelled) return;
        await speakChunk(chunk, voice);
      }
    },
    cancel() {
      cancelled = true;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    },
    isCancelled() {
      return cancelled;
    },
    reset() {
      cancelled = false;
    },
  };
}

export function webLocalRuntime(): LocalRuntime {
  const speaker = webSpeaker();
  return {
    desktop: false,
    async localAiStatus() {
      return null;
    },
    async localAiCommand() {
      throw new Error(DESKTOP_ONLY);
    },
    async cancelLocalAiInstall() {
      throw new Error(DESKTOP_ONLY);
    },
    async localChat() {
      throw new Error(DESKTOP_ONLY);
    },
    async speak(text) {
      speaker.reset();
      await speaker.speak(text, splitForSpeech(text));
    },
    async stopSpeaking() {
      speaker.cancel();
    },
    async searchContent(query, limit) {
      return bundledSearch(query, limit);
    },
  };
}

export function desktopLocalRuntime(invokeFn: InvokeFn): LocalRuntime {
  const speaker = webSpeaker();
  return {
    desktop: true,
    async localAiStatus() {
      return (await invokeFn<LocalAiStatus>("local_ai_status")) ?? null;
    },
    async localAiCommand(command) {
      return invokeFn<LocalAiStatus>(command);
    },
    async cancelLocalAiInstall() {
      await invokeFn("cancel_local_ai_install");
    },
    async localChat(request) {
      return invokeFn<string>("local_chat", { request });
    },
    async speak(text) {
      speaker.reset();
      try {
        await invokeFn("speak_text", { text });
        return;
      } catch {
        if (speaker.isCancelled()) return;
      }
      await speaker.speak(text, splitForSpeech(text));
    },
    async stopSpeaking() {
      speaker.cancel();
      await invokeFn("stop_speaking").catch(() => undefined);
    },
    async searchContent(query, limit) {
      try {
        const hits = await invokeFn<SearchHit[]>("search_content", { query, limit });
        if (Array.isArray(hits)) {
          // The user index is a separate, writable FTS file; a failure there must not hide the
          // packaged hits, so it is asked for on its own and an empty answer is fine.
          const userHits = await invokeFn<SearchHit[]>("search_user_content", { query, limit })
            .catch(() => []);
          return mergeSearchHits(hits, Array.isArray(userHits) ? userHits : [], limit);
        }
      } catch {
        // The packaged FTS index is preferred; the bundled documents stay available as a fallback.
      }
      return bundledSearch(query, limit);
    },
  };
}

// The two pure text helpers below are duplicated from `lib/speech.ts` on purpose: speech.ts
// will import this module for speak/stop, and a reverse import for the helpers would make a
// cycle. They are six lines each and `speech.test.ts` pins the originals' behaviour.

/** Sentence splitting for read-aloud, identical to `lib/speech.ts`'s `splitForSpeech`. */
function splitForSpeech(text: string, maxLength = 240): string[] {
  const cleaned = normalizeSpeechText(text);
  if (!cleaned) return [];
  const sentences = cleaned.match(/[^.!?\n]+[.!?]+|[^.!?\n]+/g) ?? [cleaned];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const piece = sentence.trim();
    if (!piece) continue;
    const next = current ? `${current} ${piece}` : piece;
    if (next.length > maxLength && current) {
      chunks.push(current);
      current = piece;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function normalizeSpeechText(text: string) {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

let instance: LocalRuntime | undefined;

/** The platform's runtime, chosen once. Desktop wraps the real `invoke`; Web has no local model. */
export function localRuntime(): LocalRuntime {
  if (!instance) {
    instance = isDesktop() ? desktopLocalRuntime(invoke as InvokeFn) : webLocalRuntime();
  }
  return instance;
}
