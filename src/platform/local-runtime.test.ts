import { describe, expect, it, vi } from "vitest";
import { desktopLocalRuntime, webLocalRuntime } from "./local-runtime";

describe("webLocalRuntime", () => {
  it("has no local model and says so", async () => {
    const rt = webLocalRuntime();
    expect(rt.desktop).toBe(false);
    expect(await rt.localAiStatus()).toBeNull();
    await expect(rt.localAiCommand("install_local_ai")).rejects.toThrow(/desktop app/);
  });

  it("searches the bundled index", async () => {
    const hits = await webLocalRuntime().searchContent("attention softmax", 8);
    expect(hits.length).toBeGreaterThan(0);
  });

  it("refuses local chat", async () => {
    await expect(webLocalRuntime().localChat({ requestId: "r", moduleTitle: "t", mode: "plain", objectives: [], currentStep: "s", stateJson: "{}", message: "m" })).rejects.toThrow(/desktop app/);
  });
});

describe("desktopLocalRuntime", () => {
  it("forwards local model commands and search to Rust", async () => {
    const invoke = vi.fn(async (cmd: string) => (cmd === "search_content" ? [{ id: "x" }] : { state: "ready" }));
    const rt = desktopLocalRuntime(invoke as never);
    expect(rt.desktop).toBe(true);
    expect(await rt.localAiStatus()).toEqual({ state: "ready" });
    await rt.localAiCommand("stop_local_ai");
    await rt.cancelLocalAiInstall();
    expect(await rt.searchContent("q", 4)).toEqual([{ id: "x" }]);
    expect(invoke).toHaveBeenCalledWith("local_ai_status");
    expect(invoke).toHaveBeenCalledWith("stop_local_ai");
    expect(invoke).toHaveBeenCalledWith("cancel_local_ai_install");
    expect(invoke).toHaveBeenCalledWith("search_content", { query: "q", limit: 4 });
  });

  it("falls back to the bundled index when the packaged search fails", async () => {
    const invoke = vi.fn(async () => {
      throw new Error("no index");
    });
    const hits = await desktopLocalRuntime(invoke as never).searchContent("attention", 8);
    expect(hits.length).toBeGreaterThan(0);
  });

  it("resolves local chat to the final string (no chunk callback; streaming is the component's listen)", async () => {
    const invoke = vi.fn(async (cmd: string) => (cmd === "local_chat" ? "final reply" : undefined));
    const rt = desktopLocalRuntime(invoke as never);
    const request = { requestId: "r1", moduleTitle: "Attention", mode: "plain", objectives: ["o"], currentStep: "Step", stateJson: "{}", message: "hi" };
    await expect(rt.localChat(request)).resolves.toBe("final reply");
    expect(invoke).toHaveBeenCalledWith("local_chat", { request });
    expect(rt.localChat.length).toBe(1);
  });

  it("speaks through Rust and falls back to the bundled Web Speech path when Rust refuses", async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === "speak_text") throw new Error("no engine");
      return undefined;
    });
    // The fallback needs window.speechSynthesis; jsdom has none, so the fallback throws its own clear error.
    const rt = desktopLocalRuntime(invoke as never);
    await expect(rt.speak("hello")).rejects.toThrow(/Speech is not available/);
    expect(invoke).toHaveBeenCalledWith("speak_text", { text: "hello" });
  });
});
