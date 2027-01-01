import { redactSecret } from "@app/lib/cloud-providers";

export type ChatErrorKind =
  | "auth"
  | "rate-limit"
  | "quota"
  | "model-not-found"
  | "context-length"
  | "network"
  | "server"
  | "unknown";

// A chat failure the UI can name. `kind` drives the user-facing copy; status/provider aid debugging.
export class ChatError extends Error {
  readonly kind: ChatErrorKind;
  readonly status?: number;
  readonly provider?: string;

  constructor(kind: ChatErrorKind, message: string, options: { status?: number; provider?: string } = {}) {
    super(message);
    this.name = "ChatError";
    this.kind = kind;
    this.status = options.status;
    this.provider = options.provider;
  }
}

// Tokens that look like provider credentials, so a body echoing the key never reaches the UI even
// when the caller could not tell us which secret to strip. Matches sk-…-style prefixes and any
// 40+ character run of key-ish characters (OpenRouter, Google AIza…, Anthropic sk-ant-…, etc.).
const KEY_LIKE = /\b(?:sk-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{40,})\b/g;

// Strips a known secret first, then any key-shaped token. The known secret wins so odd formats are still covered.
export function redactErrorText(text: string, secret = ""): string {
  return redactSecret(text, secret).replace(KEY_LIKE, "•••");
}

// Maps an HTTP failure from a provider to a ChatError. The body is kept in the message because
// providers put the useful detail there ("context_length_exceeded", "model not found"), but only after redaction.
export function classifyHttpError(status: number, body: string, provider: string, secret = ""): ChatError {
  const detail = redactErrorText(body.trim(), secret);
  const message = detail ? `${provider} returned HTTP ${status}: ${detail}` : `${provider} returned HTTP ${status}.`;
  const options = { status, provider };
  const lower = body.toLowerCase();

  if (status === 401 || status === 403) return new ChatError("auth", message, options);
  if (status === 429) {
    const quota = /quota|billing|insufficient|credit/.test(lower);
    return new ChatError(quota ? "quota" : "rate-limit", message, options);
  }
  if (status === 404 && /model/.test(lower)) return new ChatError("model-not-found", message, options);
  if ((status === 400 || status === 413) && /context|token|length/.test(lower)) {
    return new ChatError("context-length", message, options);
  }
  if (status >= 500) return new ChatError("server", message, options);
  return new ChatError("unknown", message, options);
}

// Maps a thrown transport error. An AbortError is rethrown untouched so the caller can treat it as
// a user cancel rather than a failure; everything else becomes a ChatError.
export function classifyTransportError(error: unknown): ChatError {
  if (error instanceof DOMException && error.name === "AbortError") throw error;
  if (error instanceof Error && error.name === "AbortError") throw error;
  if (error instanceof ChatError) return error;
  const networkMessage = "The provider could not be reached. Check your connection and try again.";
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) {
    return new ChatError("network", networkMessage);
  }
  if (error instanceof Error && /network/i.test(error.name)) {
    return new ChatError("network", networkMessage);
  }
  const detail = error instanceof Error ? error.message : String(error);
  return new ChatError("unknown", redactErrorText(detail) || "Something went wrong.");
}
