import { MessageCircle, X } from "lucide-react";
import { useEffect } from "react";
import { IconButton } from "@app/components/IconButton";
import { useAppStore } from "@app/store/app-store";
import { useChatStore } from "@app/store/chat-store";
import "./panel.css";

export interface ChatPanelProps {
  /** Resolves a module id to its title for the scoped header; tests inject one, the app reads the registry. */
  moduleTitle?: (moduleId: string) => string;
}

/**
 * The global chat panel: a right-side column with a thread list above a thread view.
 *
 * This file owns only the shell — open/close, the scoped header, and the two slots. Task 11
 * fills `thread-list` and `thread-view` with the real components; until then they are
 * placeholders so the shell can be mounted and tested on every screen.
 */
export function ChatPanel({ moduleTitle }: ChatPanelProps) {
  const open = useAppStore((state) => state.chatOpen);
  const setChatOpen = useAppStore((state) => state.setChatOpen);
  const scopedModuleId = useChatStore((state) => state.scopedModuleId);
  const loadThreads = useChatStore((state) => state.loadThreads);

  useEffect(() => {
    if (!open) return;
    void loadThreads();
  }, [open, loadThreads]);

  if (!open) return null;

  const scopedTitle = scopedModuleId && moduleTitle ? moduleTitle(scopedModuleId) : "";
  const heading = scopedTitle ? `About ${scopedTitle}` : "Chat";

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
        <div className="chat-panel__thread-list" data-chat-slot="thread-list" />
        <div className="chat-panel__thread-view" data-chat-slot="thread-view" />
      </aside>
    </>
  );
}
