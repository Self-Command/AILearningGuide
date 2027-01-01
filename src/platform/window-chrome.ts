/**
 * Native window actions behind one interface: dragging the frameless title bar, and the
 * minimize / maximize / close buttons that only exist in the desktop app. On the Web every
 * action is a no-op and the title bar renders no window controls.
 *
 * `isNativeMacChrome()` reproduces the title bar's existing rule — a Mac that is also the
 * desktop app uses the OS traffic lights, so the bar keeps clear of them. `desktop` is
 * exposed separately because the window-controls block needs "desktop AND not Mac", which
 * `isNativeMacChrome()` alone cannot express.
 */
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { isDesktop } from "./detect";

/** The slice of Tauri's window API this adapter needs; tests inject a fake. */
export interface ChromeWindow {
  startDragging(): Promise<void>;
  toggleMaximize(): Promise<void>;
  minimize(): Promise<void>;
  close(): Promise<void>;
}

export interface WindowChrome {
  readonly desktop: boolean;
  startDragging(): Promise<void>;
  toggleMaximize(): Promise<void>;
  minimize(): Promise<void>;
  close(): Promise<void>;
  isNativeMacChrome(): boolean;
  /** Open an external http(s) link: the OS browser on desktop, a new tab on the web. */
  openExternal(url: string): Promise<void>;
}

const MAC_PATTERN = /Mac|iPhone|iPad/;
/** Only http(s) links may leave the app. A model-sourced URL must never reach `openUrl` unchecked. */
const SAFE_EXTERNAL = /^https?:/i;

/** Inert on the Web: nothing to drag, no window to resize or close. */
export function webWindowChrome(): WindowChrome {
  const nothing = async () => undefined;
  return {
    desktop: false,
    startDragging: nothing,
    toggleMaximize: nothing,
    minimize: nothing,
    close: nothing,
    isNativeMacChrome: () => false,
    openExternal: async (url) => {
      if (!SAFE_EXTERNAL.test(url)) return;
      window.open(url, "_blank", "noopener,noreferrer");
    },
  };
}

/**
 * Desktop chrome. `platform` and `userAgent` are passed in rather than read here so a test
 * can exercise the Mac detection without a real navigator; the `platform || userAgent`
 * fallback matches the title bar's previous inline check.
 */
export function desktopWindowChrome(
  getWindow: () => ChromeWindow,
  userAgent: string,
  platform: string,
): WindowChrome {
  const isMac = MAC_PATTERN.test(platform || userAgent);
  return {
    desktop: true,
    startDragging: () => getWindow().startDragging(),
    toggleMaximize: () => getWindow().toggleMaximize(),
    minimize: () => getWindow().minimize(),
    close: () => getWindow().close(),
    isNativeMacChrome: () => isMac,
    openExternal: async (url) => {
      if (!SAFE_EXTERNAL.test(url)) return;
      await openUrl(url);
    },
  };
}

let cached: WindowChrome | undefined;

/** The platform's chrome, chosen once. `getCurrentWindow` is only ever touched on desktop. */
export function windowChrome(): WindowChrome {
  if (cached) return cached;
  cached = isDesktop()
    ? desktopWindowChrome(
        getCurrentWindow as unknown as () => ChromeWindow,
        typeof navigator === "undefined" ? "" : navigator.userAgent,
        typeof navigator === "undefined" ? "" : navigator.platform,
      )
    : webWindowChrome();
  return cached;
}
