import { describe, expect, it } from "vitest";
import { ChatError, classifyHttpError, classifyTransportError } from "./errors";

describe("classifyHttpError", () => {
  it("classifies 401 as auth and redacts the key in the body", () => {
    const error = classifyHttpError(401, "Incorrect API key provided: sk-live-123", "openai");
    expect(error.kind).toBe("auth");
    expect(error.message).not.toContain("sk-live-123");
    expect(error.status).toBe(401);
  });
  it("redacts a caller-supplied secret even when it does not look like a key", () => {
    const error = classifyHttpError(401, "Rejected token abc-DEF-123", "openai", "abc-DEF-123");
    expect(error.message).not.toContain("abc-DEF-123");
    expect(error.message).toContain("•••");
  });
  it("distinguishes quota from plain rate limiting on 429", () => {
    expect(classifyHttpError(429, "You exceeded your current quota", "google").kind).toBe("quota");
    expect(classifyHttpError(429, "Rate limit reached", "openai").kind).toBe("rate-limit");
  });
  it("recognises model-not-found and context-length", () => {
    expect(classifyHttpError(404, "The model gpt-x does not exist", "openai").kind).toBe("model-not-found");
    expect(classifyHttpError(400, "context_length_exceeded", "anthropic").kind).toBe("context-length");
  });
  it("maps 5xx to server and everything else to unknown", () => {
    expect(classifyHttpError(503, "", "openai").kind).toBe("server");
    expect(classifyHttpError(418, "", "openai").kind).toBe("unknown");
  });
  it("carries the provider and status on every error", () => {
    const error = classifyHttpError(429, "Rate limit reached", "groq");
    expect(error.provider).toBe("groq");
    expect(error).toBeInstanceOf(ChatError);
    expect(error.name).toBe("ChatError");
  });
});

describe("classifyTransportError", () => {
  it("maps fetch failures to network", () => {
    expect(classifyTransportError(new TypeError("fetch failed")).kind).toBe("network");
  });
  it("rethrows AbortError so the caller can treat it as a cancel", () => {
    const abort = new DOMException("Aborted", "AbortError");
    expect(() => classifyTransportError(abort)).toThrow(abort);
  });
  it("wraps unknown errors", () => {
    expect(classifyTransportError("boom").kind).toBe("unknown");
  });
});
