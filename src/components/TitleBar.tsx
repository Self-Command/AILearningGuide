import {
  Accessibility,
  Minus,
  Plus,
  Search,
  X,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { explanationModeLabel, explanationModes } from "@app/module-sdk";
import { windowChrome } from "@app/platform";
import { IconButton } from "./IconButton";
import { useAppStore } from "@app/store/app-store";

export function TitleBar() {
  const chrome = windowChrome();
  const {
    mode,
    setMode,
    fontStep,
    setFontStep,
    sidebarCollapsed,
    toggleSidebar,
    accessibilityOpen,
    setAccessibilityOpen,
    setSearchOpen,
  } = useAppStore();
  const searchShortcut = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    ? "Search the guide, Command K"
    : "Search the guide, Control K";

  return (
    <header
      className="titlebar"
      data-mac-overlay={chrome.isNativeMacChrome() || undefined}
      data-tauri-drag-region
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        void chrome.toggleMaximize();
      }}
      onMouseDown={(event) => {
        if (event.button !== 0 || (event.target as HTMLElement).closest("button, input")) return;
        void chrome.startDragging();
      }}
    >
      <div className="titlebar__left" data-tauri-drag-region>
        <IconButton
          label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={toggleSidebar}
        >
          {sidebarCollapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </IconButton>
        <div className="wordmark" data-tauri-drag-region>
          <span className="wordmark__mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <strong>Discover AI</strong>
        </div>
      </div>

      <div className="mode-toggle" aria-label="Explanation mode">
        {explanationModes.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => setMode(value)}
          >
            {explanationModeLabel[value]}
          </button>
        ))}
      </div>

      <div className="titlebar__right">
        <button
          type="button"
          className="titlebar-search"
          aria-label={searchShortcut}
          onClick={() => setSearchOpen(true)}
        >
          <Search />
          <span>Search</span>
          <kbd>{/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K"}</kbd>
        </button>
        <div className="font-stepper">
          <IconButton
            label="Decrease text size"
            disabled={fontStep === 0}
            onClick={() => setFontStep(fontStep - 1)}
          >
            <Minus />
          </IconButton>
          <span aria-live="polite">{Math.round([87.5, 100, 112.5, 125, 150, 175, 200][fontStep])}%</span>
          <IconButton
            label="Increase text size"
            disabled={fontStep === 6}
            onClick={() => setFontStep(fontStep + 1)}
          >
            <Plus />
          </IconButton>
        </div>
        <IconButton
          label="Accessibility options"
          tooltipAlign="end"
          aria-expanded={accessibilityOpen}
          className={accessibilityOpen ? "is-active" : ""}
          onClick={() => setAccessibilityOpen(!accessibilityOpen)}
        >
          <Accessibility />
        </IconButton>
        {chrome.desktop && !chrome.isNativeMacChrome() && (
          <div className="window-controls">
            <IconButton label="Minimize window" tooltipAlign="end" onClick={() => void chrome.minimize()}>
              <Minus />
            </IconButton>
            <IconButton label="Maximize window" tooltipAlign="end" onClick={() => void chrome.toggleMaximize()}>
              <Maximize2 />
            </IconButton>
            <IconButton label="Close window" tooltipAlign="end" className="window-close" onClick={() => void chrome.close()}>
              <X />
            </IconButton>
          </div>
        )}
      </div>
    </header>
  );
}
