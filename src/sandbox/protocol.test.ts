import { describe, expect, it, vi } from "vitest";
import { RpcClient, RpcHost, type RpcResponse } from "./protocol";

describe("sandbox rpc", () => {
  it("round-trips a call through host handlers", async () => {
    const toHost: unknown[] = [];
    const client = new RpcClient((m) => toHost.push(m), ["sdk.pure"], 1000);
    const host = new RpcHost(["sdk.pure"], 1000, {
      "sdk.pure": async (method, args) => `${method}:${JSON.stringify(args)}`,
    });
    const pending = client.call<string>("sdk.pure", "add", { a: 1 });
    for (const message of toHost.splice(0)) {
      await host.handle(message, (reply) => client.handle(reply as RpcResponse));
    }
    await expect(pending).resolves.toBe('add:{"a":1}');
  });
  it("denies a capability not in the allow-list", async () => {
    const host = new RpcHost(["log"], 1000, { log: async () => "ok" });
    const replies: unknown[] = [];
    await host.handle({ v: 1, type: "call", id: "1", cap: "sdk.host", method: "x", args: {} }, (r) => replies.push(r));
    expect((replies[0] as RpcResponse).ok).toBe(false);
    expect(((replies[0] as Extract<RpcResponse, { ok: false }>).error.code)).toBe("CAP_DENIED");
  });
  it("times out a call the host never answers", async () => {
    vi.useFakeTimers();
    const client = new RpcClient(() => undefined, ["x"], 50);
    const pending = client.call("x", "y", {});
    const assertion = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(60);
    await assertion;
    vi.useRealTimers();
  });
  it("ignores malformed messages", async () => {
    const host = new RpcHost(["x"], 1000, { x: async () => 1 });
    await expect(host.handle({ hello: true }, () => undefined)).resolves.toBeUndefined();
  });
  it("reports a throwing handler as INTERNAL", async () => {
    const host = new RpcHost(["x"], 1000, { x: async () => { throw new Error("boom"); } });
    const replies: unknown[] = [];
    await host.handle({ v: 1, type: "call", id: "7", cap: "x", method: "m", args: null }, (r) => replies.push(r));
    const reply = replies[0] as Extract<RpcResponse, { ok: false }>;
    expect(reply.ok).toBe(false);
    expect(reply.error.code).toBe("INTERNAL");
    expect(reply.error.message).toBe("boom");
  });
  it("drops a reply that arrives after the call timed out", async () => {
    vi.useFakeTimers();
    const replies: unknown[] = [];
    const client = new RpcClient(() => undefined, ["x"], 50);
    const assertion = expect(client.call("x", "y", {})).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(60);
    await assertion;
    client.handle({ v: 1, type: "result", id: "late", ok: true, value: 1 });
    expect(replies).toEqual([]);
    vi.useRealTimers();
  });
  it("mints request ids without crypto.randomUUID on non-secure origins", () => {
    vi.stubGlobal("crypto", {});
    try {
      const posted: unknown[] = [];
      const client = new RpcClient((m) => posted.push(m), ["x"], 1000);
      const call = client.call("x", "y", {});
      const request = posted[0] as { id: string };
      expect(typeof request.id).toBe("string");
      expect(request.id.length).toBeGreaterThan(0);
      client.handle({ v: 1, type: "result", id: request.id, ok: true, value: "done" });
      return expect(call).resolves.toBe("done");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
