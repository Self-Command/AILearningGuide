import { invoke } from "@tauri-apps/api/core";
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { ChatMessage, ChatPart, ChatThread } from "@app/chat/types";
import { isDesktop } from "./detect";
import type { InvokeFn } from "./secret-store";

/**
 * Where chat threads and messages live.
 *
 * Web keeps them in IndexedDB (database `discover-ai`, stores `threads` and `messages`).
 * Desktop keeps them in the application's SQLite database through the existing Rust commands;
 * that store is the one the legacy per-lab guide already wrote to, so an upgrade keeps its history.
 *
 * Both backends store the same `ChatThread`/`ChatMessage` shapes. The Desktop row is a flat
 * `(role, content, parts_json)` triple: `content` is the concatenated text parts (the column is
 * NOT NULL) and `parts_json` is the structured part list, so a legacy row with a null
 * `parts_json` still reads back as a single text part.
 */
export interface ChatRepository {
  listThreads(): Promise<ChatThread[]>;
  createThread(input: {
    title: string;
    moduleId: string | null;
    backend: string;
    parentSessionId?: string | null;
    branchPointMessageId?: string | null;
  }): Promise<ChatThread>;
  renameThread(id: string, title: string): Promise<void>;
  /**
   * Patch a thread's own fields in place (title, backend, moduleId…). Both backends are
   * upserts keyed by id, so the thread keeps its identity and its messages stay attached.
   * Used by the legacy `guide-*` migration to mark a thread without rewriting its rows.
   */
  updateThread?(id: string, patch: Partial<Omit<ChatThread, "id" | "createdAt">>): Promise<void>;
  deleteThread(id: string): Promise<void>;
  /** Bump `updatedAt`. The Desktop store does this as a side effect of appending a message. */
  touchThread(id: string): Promise<void>;
  listMessages(threadId: string): Promise<ChatMessage[]>;
  appendMessage(threadId: string, message: ChatMessage): Promise<void>;
  updateMessage(message: ChatMessage): Promise<void>;
  /** Remove one message; a thread's history is its own, so the id is scoped by thread on Web. */
  deleteMessage(threadId: string, messageId: string): Promise<void>;
}

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

const textOf = (parts: ChatPart[]) =>
  parts
    .filter((part): part is Extract<ChatPart, { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("");

// ---------------------------------------------------------------------------
// Web — IndexedDB
// ---------------------------------------------------------------------------

interface ChatDB extends DBSchema {
  threads: {
    key: string;
    value: ChatThread;
    indexes: { "by-updated": string };
  };
  messages: {
    key: string;
    value: ChatMessage;
    indexes: { "by-thread": string };
  };
  /** Installed user courses (Stage 5C). Added in schema version 2; see `user-course-repository.ts`. */
  "user-courses": {
    key: string;
    value: import("@app/user-courses/types").StoredCourse;
    indexes: { "by-installed": string };
  };
}

// One open connection per database name. Tests delete the database between cases, so a closed
// connection must be dropped from the cache rather than reused.
const openDatabases = new Map<string, Promise<IDBPDatabase<ChatDB>>>();

/**
 * The one cached connection to `discover-ai`. Exported so `user-course-repository.ts` can
 * share it (the database holds both modules' stores) instead of opening a second connection.
 */
export function openChatDb(name: string): Promise<IDBPDatabase<ChatDB>> {
  let pending = openDatabases.get(name);
  if (!pending) {
    pending = openDB<ChatDB>(name, 2, {
      upgrade(db, oldVersion) {
        // Version 1: chat threads and messages. A database created before Stage 5C arrives
        // here with `oldVersion === 1` and already holds both stores, so they are created
        // only for a brand-new database.
        if (oldVersion < 1) {
          const threads = db.createObjectStore("threads", { keyPath: "id" });
          threads.createIndex("by-updated", "updatedAt");
          const messages = db.createObjectStore("messages", { keyPath: "id" });
          messages.createIndex("by-thread", "threadId");
        }
        // Version 2: installed user courses, one record per course keyed by id.
        if (oldVersion < 2) {
          const courses = db.createObjectStore("user-courses", { keyPath: "package.id" });
          courses.createIndex("by-installed", "installedAt");
        }
      },
    });
    openDatabases.set(name, pending);
    void pending.then((database) => {
      database.addEventListener("close", () => {
        if (openDatabases.get(name) === pending) openDatabases.delete(name);
      });
    });
  }
  return pending;
}

/**
 * Close the cached connection to `name`. Production never needs this (the app keeps one
 * connection for its lifetime); tests use it so a database can be deleted between cases.
 */
export async function closeChatDb(name = "discover-ai"): Promise<void> {
  const pending = openDatabases.get(name);
  openDatabases.delete(name);
  if (!pending) return;
  try {
    (await pending).close();
  } catch {
    // The connection failed to open; nothing to close.
  }
}

export function webChatRepository(dbName = "discover-ai"): ChatRepository {
  const db = () => openChatDb(dbName);
  return {
    async listThreads() {
      const all = await (await db()).getAll("threads");
      return all.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
    },
    async createThread(input) {
      const now = new Date().toISOString();
      const thread: ChatThread = {
        id: newId(),
        title: input.title,
        moduleId: input.moduleId,
        createdAt: now,
        updatedAt: now,
        backend: input.backend,
        parentSessionId: input.parentSessionId ?? null,
        branchPointMessageId: input.branchPointMessageId ?? null,
      };
      await (await db()).put("threads", thread);
      return thread;
    },
    async renameThread(id, title) {
      const database = await db();
      const tx = database.transaction("threads", "readwrite");
      const existing = await tx.store.get(id);
      if (!existing) {
        await tx.done;
        return;
      }
      await tx.store.put({ ...existing, title, updatedAt: new Date().toISOString() });
      await tx.done;
    },
    async updateThread(id, patch) {
      const database = await db();
      const tx = database.transaction("threads", "readwrite");
      const existing = await tx.store.get(id);
      if (!existing) {
        await tx.done;
        return;
      }
      await tx.store.put({ ...existing, ...patch, id, updatedAt: new Date().toISOString() });
      await tx.done;
    },
    async deleteThread(id) {
      const database = await db();
      const tx = database.transaction(["threads", "messages"], "readwrite");
      await tx.objectStore("threads").delete(id);
      // `idb`'s async iterator yields each cursor inside the same request cycle, so the
      // transaction cannot auto-commit between a cursor advance and its delete.
      const messages = tx.objectStore("messages");
      for await (const cursor of messages.index("by-thread").iterate(IDBKeyRange.only(id))) {
        void messages.delete(cursor.primaryKey);
      }
      await tx.done;
    },
    async touchThread(id) {
      const database = await db();
      const tx = database.transaction("threads", "readwrite");
      const existing = await tx.store.get(id);
      if (existing) await tx.store.put({ ...existing, updatedAt: new Date().toISOString() });
      await tx.done;
    },
    async listMessages(threadId) {
      const database = await db();
      const messages = await database.getAllFromIndex("messages", "by-thread", threadId);
      // The index is keyed by thread, not by time; the thread's order is the order messages were
      // created in. `id` breaks ties so two messages written in the same millisecond stay stable.
      return messages.sort((a, b) => {
        if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
    },
    async appendMessage(threadId, message) {
      const database = await db();
      const tx = database.transaction(["messages", "threads"], "readwrite");
      await tx.objectStore("messages").add({ ...message, threadId });
      const thread = await tx.objectStore("threads").get(threadId);
      if (thread) await tx.objectStore("threads").put({ ...thread, updatedAt: new Date().toISOString() });
      await tx.done;
    },
    async updateMessage(message) {
      await (await db()).put("messages", message);
    },
    async deleteMessage(threadId, messageId) {
      const database = await db();
      const tx = database.transaction("messages", "readwrite");
      const existing = await tx.store.get(messageId);
      // Guard against deleting a message that belongs to another thread by a stale id.
      if (existing?.threadId === threadId) await tx.store.delete(messageId);
      await tx.done;
    },
  };
}

// ---------------------------------------------------------------------------
// Desktop — SQLite through Rust
// ---------------------------------------------------------------------------

/** Mirrors the Rust `ChatSessionRecord` (`#[serde(rename_all = "camelCase")]`). */
interface SessionRecord {
  id: string;
  moduleId: string;
  backend: string;
  title: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  model?: string | null;
  provider?: string | null;
  parentSessionId?: string | null;
  branchPointMessageId?: string | null;
}

/** Mirrors the Rust `ChatMessageRecord`. */
interface MessageRecord {
  id: string;
  sessionId: string;
  role: string;
  content: string;
  createdAt?: string | null;
  partsJson?: string | null;
  model?: string | null;
  provider?: string | null;
}

/**
 * Rust's `chat_sessions.module_id` is a non-null `String`, while `ChatThread.moduleId` is
 * `string | null` (a global thread has no lab). The empty string is the storage form of "no lab".
 */
const toStoredModule = (moduleId: string | null) => moduleId ?? "";
const fromStoredModule = (moduleId: string | null | undefined) => (moduleId ? moduleId : null);

function parseParts(partsJson: string | null | undefined, content: string): ChatPart[] {
  if (partsJson) {
    try {
      const parsed: unknown = JSON.parse(partsJson);
      if (Array.isArray(parsed)) return parsed as ChatPart[];
    } catch {
      // A corrupt parts blob falls through to the legacy single-text reading.
    }
  }
  return [{ type: "text", text: content }];
}

export function desktopChatRepository(invokeFn: InvokeFn): ChatRepository {
  const upsertSession = (session: {
    id: string;
    moduleId: string;
    backend: string;
    title: string;
    parentSessionId?: string | null;
    branchPointMessageId?: string | null;
  }) => invokeFn("upsert_chat_session", { session });

  return {
    async listThreads() {
      const rows = await invokeFn<SessionRecord[]>("list_chat_sessions", { moduleId: null });
      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        moduleId: fromStoredModule(row.moduleId),
        createdAt: row.createdAt ?? "",
        updatedAt: row.updatedAt ?? "",
        backend: row.backend,
        parentSessionId: row.parentSessionId ?? null,
        branchPointMessageId: row.branchPointMessageId ?? null,
      }));
    },
    async createThread(input) {
      const now = new Date().toISOString();
      const thread: ChatThread = {
        id: newId(),
        title: input.title,
        moduleId: input.moduleId,
        createdAt: now,
        updatedAt: now,
        backend: input.backend,
        parentSessionId: input.parentSessionId ?? null,
        branchPointMessageId: input.branchPointMessageId ?? null,
      };
      await upsertSession({
        id: thread.id,
        moduleId: toStoredModule(input.moduleId),
        backend: input.backend,
        title: input.title,
        parentSessionId: thread.parentSessionId,
        branchPointMessageId: thread.branchPointMessageId,
      });
      return thread;
    },
    async renameThread(id, title) {
      // The Rust upsert needs the full row; re-read the thread so a rename keeps its lab and backend.
      const existing = (await this.listThreads()).find((thread) => thread.id === id);
      if (!existing) return;
      await upsertSession({
        id,
        moduleId: toStoredModule(existing.moduleId),
        backend: existing.backend,
        title,
        parentSessionId: existing.parentSessionId,
        branchPointMessageId: existing.branchPointMessageId,
      });
    },
    async updateThread(id, patch) {
      // Same shape as renameThread: the Rust upsert needs the whole row, so merge the patch
      // over the current one. `id` is never taken from the patch.
      const existing = (await this.listThreads()).find((thread) => thread.id === id);
      if (!existing) return;
      const next: ChatThread = { ...existing, ...patch, id };
      await upsertSession({
        id,
        moduleId: toStoredModule(next.moduleId),
        backend: next.backend,
        title: next.title,
        parentSessionId: next.parentSessionId,
        branchPointMessageId: next.branchPointMessageId,
      });
    },
    async deleteThread(id) {
      await invokeFn("delete_chat_session", { id });
    },
    async touchThread() {
      // The Rust side bumps `chat_sessions.updated_at` whenever a message is appended.
    },
    async listMessages(threadId) {
      const rows = await invokeFn<MessageRecord[]>("list_chat_messages", { sessionId: threadId });
      return rows.map((row) => ({
        id: row.id,
        threadId: row.sessionId,
        role: row.role as ChatMessage["role"],
        parts: parseParts(row.partsJson, row.content),
        createdAt: row.createdAt ?? "",
        model: row.model ?? undefined,
        provider: row.provider ?? undefined,
      }));
    },
    async appendMessage(_threadId, message) {
      await invokeFn("append_chat_message", {
        message: {
          id: message.id,
          sessionId: message.threadId,
          role: message.role,
          content: textOf(message.parts),
          partsJson: JSON.stringify(message.parts),
          model: message.model ?? null,
          provider: message.provider ?? null,
        },
      });
    },
    async updateMessage(message) {
      await this.appendMessage(message.threadId, message);
    },
    async deleteMessage(_threadId, messageId) {
      await invokeFn("delete_chat_message", { id: messageId });
    },
  };
}

let instance: ChatRepository | undefined;

/** The chat repository for the current platform, created on first use. */
export function chatRepository(): ChatRepository {
  if (!instance) {
    instance = isDesktop() ? desktopChatRepository(invoke as InvokeFn) : webChatRepository();
  }
  return instance;
}
