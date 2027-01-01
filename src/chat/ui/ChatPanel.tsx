import { MessageCircle, X } from "lucide-react";
import { useEffect } from "react";
import { IconButton } from "@app/components/IconButton";
import type { ChatThread } from "@app/chat/types";
import { useAppStore } from "@app/store/app-store";
import { useChatStore } from "@app/store/chat-store";
import { ThreadList } from "./ThreadList";
import { ThreadView } from "./ThreadView";
import { StudioPanel } from "@app/course-studio/ui/StudioPanel";
import "./panel.css";

export interface ChatPanelProps {
  /** Resolves a module id to its title for the scoped header; tests inject one, the app reads the registry. */
  moduleTitle?: (moduleId: string) => string;
}

/**
 * The global chat panel: a right-side column with a thread list above a thread view.
 *
 * This file owns only the shell — open/close, the scoped header, and the two slots. The thread
 * list and the thread view are mounted into those slots; without an active thread the view
 * shows an empty state and the composer starts a thread on the first message.
 */
export function ChatPanel({ moduleTitle }: ChatPanelProps) {
  const open = useAppStore((state) => state.chatOpen);
  const setChatOpen = useAppStore((state) => state.setChatOpen);
  const scopedModuleId = useChatStore((state) => state.scopedModuleId);
  const loadThreads = useChatStore((state) => state.loadThreads);
  const activeThreadId = useChatStore((state) => state.activeThreadId);
  const threads = useChatStore((state) => state.threads);
  const newThread = useChatStore((state) => state.newThread);
  const migrationNotice = useChatStore((state) => state.chatMigrationNotice);
  const dismissMigrationNotice = useChatStore((state) => state.dismissMigrationNotice);
  const tab = useChatStore((state) => state.panelTab);
  const setTab = useChatStore((state) => state.setPanelTab);

  useEffect(() => {
    if (!open) return;
    void loadThreads();
  }, [open, loadThreads]);

  if (!open) return null;

  const scopedTitle = scopedModuleId && moduleTitle ? moduleTitle(scopedModuleId) : "";
  const heading = scopedTitle ? `About ${scopedTitle}` : "Chat";
  const active = threads.find((thread) => thread.id === activeThreadId) ?? null;
  // A thread is needed before the view can mount a runtime; create one lazily when none is active.
  const view: ChatThread | null = active;

  return (
    <>
      {/* Below 1050px the panel overlays the lab; the scrim dims it and closes the panel on click.
          Hidden above that width by panel.css. */}
      <button type="button" className="chat-panel__scrim" aria-label="Close chat" onClick={() => setChatOpen(false)} />
      <aside className="chat-panel" aria-label="Chat">
        <header className="chat-panel__header">
          <div className="chat-panel__title">
            <MessageCircle />
            <strong>{heading}</strong>
          </div>
          <IconButton label="Close chat" onClick={() => setChatOpen(false)}>
            <X />
          </IconButton>
        </header>
      {migrationNotice && (
        <div className="chat-panel__notice" role="status">
          <span>{migrationNotice}</span>
          <IconButton label="Dismiss import notice" onClick={dismissMigrationNotice}>
            <X />
          </IconButton>
        </div>
      )}
      <div className="chat-panel__tabs" role="tablist" aria-label="Panel">
        <button type="button" role="tab" aria-selected={tab === "chat"} onClick={() => setTab("chat")}>
          Threads
        </button>
        <button type="button" role="tab" aria-selected={tab === "studio"} onClick={() => setTab("studio")}>
          Studio
        </button>
      </div>
      {tab === "studio" ? (
        <div className="chat-panel__studio">
          <StudioPanel />
        </div>
      ) : (
        <>
          <div className="chat-panel__thread-list">
            <ThreadList />
          </div>
          <div className="chat-panel__thread-view">
            {view ? (
              <ThreadView thread={view} />
            ) : (
              <button type="button" className="chat-panel__start" onClick={() => void newThread()}>
                Start a conversation
              </button>
            )}
          </div>
        </>
      )}
      </aside>
    </>
  );
}
