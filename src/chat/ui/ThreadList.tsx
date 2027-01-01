import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChatThread } from "@app/chat/types";
import { useChatStore } from "@app/store/chat-store";
import "./threads.css";

interface ThreadListProps {
  /** Called after "New thread" so the host can focus the composer; optional. */
  onNewThread?: (thread: ChatThread) => void;
}

/** Threads with no parent, newest first, with their branches nested underneath (collapsed). */
export function groupThreads(threads: readonly ChatThread[], scopedModuleId: string | null) {
  const visible = scopedModuleId ? threads.filter((thread) => thread.moduleId === scopedModuleId) : threads;
  const byParent = new Map<string, ChatThread[]>();
  const roots: ChatThread[] = [];
  for (const thread of visible) {
    if (thread.parentSessionId && visible.some((parent) => parent.id === thread.parentSessionId)) {
      byParent.set(thread.parentSessionId, [...(byParent.get(thread.parentSessionId) ?? []), thread]);
    } else {
      roots.push(thread);
    }
  }
  return roots.map((root) => ({ root, branches: byParent.get(root.id) ?? [] }));
}

function ThreadRow({ thread, active, onOpen, onRename, onDelete }: {
  thread: ChatThread;
  active: boolean;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(thread.title);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const commit = async () => {
    const title = draft.trim();
    setEditing(false);
    if (title && title !== thread.title) await onRename(thread.id, title);
  };

  return (
    <li className={`chat-thread${active ? " is-active" : ""}`} data-thread-id={thread.id}>
      {editing ? (
        <input
          ref={inputRef}
          className="chat-thread__edit"
          aria-label="Thread title"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commit();
            }
            if (event.key === "Escape") {
              event.preventDefault();
              setEditing(false);
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="chat-thread__open"
          aria-current={active ? "true" : undefined}
          onClick={() => onOpen(thread.id)}
          onDoubleClick={() => {
            setDraft(thread.title);
            setEditing(true);
          }}
          title="Double-click to rename"
        >
          {thread.title}
        </button>
      )}
      <button type="button" className="chat-thread__delete" aria-label={`Delete thread ${thread.title}`} onClick={() => void onDelete(thread.id)}>
        <Trash2 />
      </button>
    </li>
  );
}

/**
 * The thread list above the conversation. Our store is the source of truth; each row renames in
 * place on double-click and deletes after a confirm. Threads forked by "edit" sit collapsed
 * under the thread they came from so the list does not fill with copies.
 */
export function ThreadList({ onNewThread }: ThreadListProps = {}) {
  const threads = useChatStore((state) => state.threads);
  const activeThreadId = useChatStore((state) => state.activeThreadId);
  const scopedModuleId = useChatStore((state) => state.scopedModuleId);
  const openThread = useChatStore((state) => state.openThread);
  const newThread = useChatStore((state) => state.newThread);
  const deleteThread = useChatStore((state) => state.deleteThread);
  const renameThread = useChatStore((state) => state.renameThread);

  const groups = groupThreads(threads, scopedModuleId);

  return (
    <nav className="chat-threads" aria-label="Threads">
      <div className="chat-threads__head">
        <span>{scopedModuleId ? "This lab" : "Threads"}</span>
        <button
          type="button"
          className="chat-threads__new"
          onClick={() => void newThread().then((thread) => onNewThread?.(thread))}
        >
          <Plus /> New thread
        </button>
      </div>
      {groups.length === 0 && <p className="chat-threads__empty">No conversations yet.</p>}
      <ul className="chat-threads__list">
        {groups.map(({ root, branches }) => (
          <li key={root.id} className="chat-thread-group">
            <ul className="chat-thread-group__main">
              <ThreadRow
                thread={root}
                active={root.id === activeThreadId}
                onOpen={openThread}
                onRename={renameThread}
                onDelete={(id) => {
                  if (window.confirm(`Delete "${root.title}"? Its messages are removed too.`)) return deleteThread(id);
                  return Promise.resolve();
                }}
              />
            </ul>
            {branches.length > 0 && (
              <details className="chat-branches">
                <summary>
                  <ChevronDown /> {branches.length} branch{branches.length === 1 ? "" : "es"}
                </summary>
                <ul className="chat-branches__list">
                  {branches.map((branch) => (
                    <ThreadRow
                      key={branch.id}
                      thread={branch}
                      active={branch.id === activeThreadId}
                      onOpen={openThread}
                      onRename={renameThread}
                      onDelete={(id) => {
                    if (window.confirm(`Delete "${branch.title}"? Its messages are removed too.`)) return deleteThread(id);
                    return Promise.resolve();
                  }}
                    />
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
