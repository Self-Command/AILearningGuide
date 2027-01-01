import { describe, expect, it, vi } from "vitest";
import { bootstrapApp } from "./bootstrap";

describe("bootstrapApp", () => {
  it("hydrates user courses before rendering", async () => {
    const order: string[] = [];
    await bootstrapApp(
      () => order.push("render"),
      async () => {
        order.push("hydrate:start");
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push("hydrate:end");
      },
    );
    expect(order).toEqual(["hydrate:start", "hydrate:end", "render"]);
  });

  it("still renders when hydration throws", async () => {
    const render = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await bootstrapApp(render, async () => {
      throw new Error("IndexedDB is not available");
    });
    expect(render).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
