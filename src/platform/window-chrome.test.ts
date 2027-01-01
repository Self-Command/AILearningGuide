import { describe, expect, it, vi } from "vitest";
import { desktopWindowChrome, webWindowChrome } from "./window-chrome";

const inert = () => ({
  startDragging: async () => {},
  toggleMaximize: async () => {},
  minimize: async () => {},
  close: async () => {},
});

describe("windowChrome", () => {
  it("web implementation is inert", async () => {
    await expect(webWindowChrome().startDragging()).resolves.toBeUndefined();
    expect(webWindowChrome().desktop).toBe(false);
    expect(webWindowChrome().isNativeMacChrome()).toBe(false);
  });

  it("web openExternal refuses non-http(s) URLs and opens safe ones in a new tab", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const chrome = webWindowChrome();
    await chrome.openExternal("javascript:alert(1)");
    await chrome.openExternal("file:///etc/passwd");
    await chrome.openExternal("/relative/path");
    expect(open).not.toHaveBeenCalled();
    await chrome.openExternal("https://example.com/doc?a=1");
    expect(open).toHaveBeenCalledWith("https://example.com/doc?a=1", "_blank", "noopener,noreferrer");
    open.mockRestore();
  });

  it("desktop chrome reports native mac chrome on a Mac user agent", () => {
    expect(desktopWindowChrome(inert, "Mozilla/5.0 (Macintosh)", "MacIntel").desktop).toBe(true);
    expect(
      desktopWindowChrome(inert, "Mozilla/5.0 (Macintosh)", "MacIntel").isNativeMacChrome(),
    ).toBe(true);
    expect(
      desktopWindowChrome(inert, "Mozilla/5.0 (Windows NT 10.0)", "Win32").isNativeMacChrome(),
    ).toBe(false);
  });

  it("falls back to the user agent when the platform string is empty", () => {
    expect(desktopWindowChrome(inert, "Mozilla/5.0 (Macintosh)", "").isNativeMacChrome()).toBe(true);
  });

  it("desktop chrome forwards window actions", async () => {
    const win = {
      startDragging: vi.fn(async () => {}),
      toggleMaximize: vi.fn(async () => {}),
      minimize: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    };
    const chrome = desktopWindowChrome(() => win, "", "Win32");
    await chrome.startDragging();
    await chrome.toggleMaximize();
    await chrome.minimize();
    await chrome.close();
    expect(win.startDragging).toHaveBeenCalledOnce();
    expect(win.toggleMaximize).toHaveBeenCalledOnce();
    expect(win.minimize).toHaveBeenCalledOnce();
    expect(win.close).toHaveBeenCalledOnce();
  });
});
