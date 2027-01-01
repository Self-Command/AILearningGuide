import { invoke } from "@tauri-apps/api/core";
import type { IDBPDatabase } from "idb";
import type { StoredCourse, UserCourseRepository } from "@app/user-courses/types";
import { isDesktop } from "./detect";
import type { InvokeFn } from "./secret-store";
import { closeChatDb, openChatDb } from "./chat-repository";

/**
 * Where installed user courses live.
 *
 * Web keeps them in the same IndexedDB database as chat (`discover-ai`), in a `user-courses`
 * store keyed by the course id (schema version 2 — see `chat-repository.ts`'s upgrade). Desktop
 * keeps one `course.json` per course under the app data directory, read and written through
 * the additive Rust commands in `user_courses.rs`. The stored shape is identical on both: a
 * `StoredCourse`, whose package is pure data.
 *
 * The Desktop `list` is two round-trips per launch (ids, then each JSON); a course count in the
 * tens makes that negligible. A malformed record is skipped rather than failing the listing, so
 * one corrupt file cannot hide every other course.
 */
const DB_NAME = "discover-ai";
const STORE = "user-courses" as const;

type CoursesDB = IDBPDatabase<{
  "user-courses": {
    key: string;
    value: StoredCourse;
    indexes: { "by-installed": string };
  };
}>;

/**
 * The chat module owns the one connection to `discover-ai` and caches it per name; this module
 * reuses that connection rather than opening a second one to the same database. The double cast
 * is needed because `idb` types the database by its FULL store set, so a one-store view of a
 * three-store database is not directly assignable; `chat-repository.ts` declares this same
 * `user-courses` store (schema version 2), so the runtime object really does carry it.
 */
const openCoursesDb = (name: string) => openChatDb(name) as unknown as Promise<CoursesDB>;

/** Close the cached connection so tests can delete the database between cases. */
export async function closeUserCourseDb(name = DB_NAME): Promise<void> {
  await closeChatDb(name);
}

export function webUserCourseRepository(dbName = DB_NAME): UserCourseRepository {
  const db = () => openCoursesDb(dbName);
  return {
    async list() {
      const all = await (await db()).getAll(STORE);
      // IndexedDB does not order by a non-indexed field; sort explicitly, newest first, with
      // the id as a stable tie-break for two courses installed in the same millisecond.
      return all.sort((a, b) =>
        a.installedAt === b.installedAt
          ? a.package.id < b.package.id
            ? -1
            : 1
          : a.installedAt < b.installedAt
            ? 1
            : -1,
      );
    },
    async read(id) {
      return (await (await db()).get(STORE, id)) ?? null;
    },
    async write(record) {
      await (await db()).put(STORE, record);
    },
    async delete(id) {
      await (await db()).delete(STORE, id);
    },
  };
}

function parseRecord(json: string): StoredCourse | null {
  try {
    const parsed = JSON.parse(json) as StoredCourse;
    return parsed && typeof parsed === "object" && parsed.package ? parsed : null;
  } catch {
    return null;
  }
}

export function desktopUserCourseRepository(invokeFn: InvokeFn): UserCourseRepository {
  return {
    async list() {
      const ids = await invokeFn<string[]>("user_course_list");
      const records: StoredCourse[] = [];
      for (const id of Array.isArray(ids) ? ids : []) {
        const json = await invokeFn<string>("user_course_read", { id });
        const record = parseRecord(json);
        if (record) records.push(record);
      }
      // Same order as the Web store: newest first, id as the tie-break.
      return records.sort((a, b) =>
        a.installedAt === b.installedAt
          ? a.package.id < b.package.id
            ? -1
            : 1
          : a.installedAt < b.installedAt
            ? 1
            : -1,
      );
    },
    async read(id) {
      return parseRecord(await invokeFn<string>("user_course_read", { id }));
    },
    async write(record) {
      await invokeFn("user_course_write", { id: record.package.id, json: JSON.stringify(record) });
    },
    async delete(id) {
      await invokeFn("user_course_delete", { id });
    },
  };
}

let instance: UserCourseRepository | undefined;

/**
 * Rewrites the Desktop search index from the given documents (the Rust `user_index_rebuild`
 * command replaces the file, so a removed course's documents cannot linger). The web build
 * merges user documents in memory on every query and needs no index, so this is a no-op there.
 */
export async function rebuildUserSearchIndex(jsonDocs: string, invokeFn: InvokeFn | null = isDesktop() ? invoke as InvokeFn : null): Promise<void> {
  if (!invokeFn) return;
  await invokeFn<number>("user_index_rebuild", { jsonDocs });
}

/** The user course repository for the current platform, created on first use. */
export function userCourseRepository(): UserCourseRepository {
  if (!instance) {
    instance = isDesktop()
      ? desktopUserCourseRepository(invoke as InvokeFn)
      : webUserCourseRepository();
  }
  return instance;
}
