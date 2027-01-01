import { describe, expect, it, vi } from "vitest";
import { desktopSettingsSync, webSettingsSync } from "./settings-sync";

describe("settingsSync", () => {
  it("web implementation is a no-op that never throws", async () => {
    await expect(webSettingsSync().setSetting("theme", "dark")).resolves.toBeUndefined();
    await expect(
      webSettingsSync().upsertProgress({ moduleId: "m", currentStep: 0, checkpointScore: 0, completed: false, updatedAt: "now" }),
    ).resolves.toBeUndefined();
  });

  it("desktop implementation serialises the value and forwards the record unchanged", async () => {
    const invoke = vi.fn(async () => undefined);
    const sync = desktopSettingsSync(invoke as never);
    await sync.setSetting("mode", "plain");
    await sync.upsertProgress({
      moduleId: "attention",
      currentStep: 2,
      checkpointScore: 0.5,
      completed: false,
      updatedAt: "2027-01-01T00:00:00Z",
    });
    expect(invoke).toHaveBeenNthCalledWith(1, "set_setting", { key: "mode", value: "\"plain\"" });
    expect(invoke).toHaveBeenNthCalledWith(2, "upsert_module_progress", {
      progress: {
        moduleId: "attention",
        currentStep: 2,
        checkpointScore: 0.5,
        completed: false,
        updatedAt: "2027-01-01T00:00:00Z",
      },
    });
  });

  it("desktop implementation swallows transport errors like the current code", async () => {
    const invoke = vi.fn(async () => {
      throw new Error("db locked");
    });
    await expect(desktopSettingsSync(invoke as never).setSetting("theme", "dark")).resolves.toBeUndefined();
  });
});
