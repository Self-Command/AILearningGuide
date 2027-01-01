# Stage 5C: User Courses — Install, Registry Merge, Search, Import/Export — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a validated `CoursePackage` from Stage 5B become a real course the learner can open, read, play, complete, bookmark, and search — stored on disk (Desktop: `app_data_dir/courses/<id>/`; Web: IndexedDB), merged into the module registry at startup without touching a single built-in course, listed under a new "My courses" group, importable/exportable as a zip, and removable with its progress/bookmarks/chat cascaded.

**Architecture:** `src/modules/registry.ts` keeps its build-time `import.meta.glob` for the 62 built-ins UNCHANGED (Invariant A) and gains ONE additive line: `modules = [...builtIns, ...userCourseModules]` where `userCourseModules` comes from a new `src/user-courses/registry-merge.ts` that runs at module-evaluation time, reads the `CourseRepository` synchronously from a cache that `main.tsx` hydrates BEFORE the app renders. A user course's `content` is wrapped: `simple`/`plain`/`standard` become React components rendering `LessonMarkdown` (Stage 5B) over the stored markdown, so `LearnPanel` works unchanged. The lab renders through `LabPreview`'s bundling path inside `CoursewareFrame` (Stage 5B), via a tiny `UserExplore` component that satisfies the `Explore` contract (`state`/`setState`/`currentStep`/`mode`/`narrate`). Search merges a writable user index (Desktop: `user-index.sqlite` via a new Rust command; Web: in-memory from the repository) with the packaged FTS index. Import/export is a zip of the course folder (Desktop: `tauri-plugin-dialog`-free — a Rust command with a path from the frontend's `<input type=file>`/download; Web: browser download/upload).

**Tech Stack:** Stage 5B's `CoursePackage`/`toPackage`/`validateCourse`, `LessonMarkdown`, `CoursewareFrame`+`bundleJsx`, `ChatRepository` pattern (IndexedDB via `idb` / Rust commands), `jszip` for zip (new dep), existing Zustand store + registry consumers.

**Spec:** `docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md` §5.7 (storage & merge), §5.8 (export as source is Stage 6 — NOT here), §6.4 (import/export), §6.5 (settings), §11 (rulings: `id` prefix `user-`, `order` from 1000, `group: "mine"`).

## Global Constraints

• **Invariant A, strictly**: `src/modules/*/` untouched; `registry.ts`'s glob block, validation, and uniqueness checks for built-ins are unchanged — the merge is additive and runs AFTER the built-in arrays exist. Built-in `modules` order and content are byte-identical when no user course is installed.
• **Startup hydration is synchronous from the app's point of view**: `main.tsx` awaits `hydrateUserCourses()` before `createRoot().render()`. If hydration fails (corrupt store, private-mode IndexedDB), the app still starts with ZERO user courses — never a crash.
• **A user course is installed only if `validateCourse(pkg)` returns `[]`** (Invariant B). Import re-validates; a failing import is rejected with the issue list, nothing written.
• **ID/order rules** (spec §11): `id = "user-" + slug`, `order = 1000 + n` (n = install ordinal; re-assigned on load to stay unique), `group: "mine"`, `folder = slug`. A slug colliding with a built-in or another user course is rejected at install.
• **Deletion cascades**: progress, bookmarks, reading positions, chat sessions/messages for the course id; the store's search index entry; the course folder. Desktop via one Rust transaction; Web via one `idb` transaction.
• **No Rust command signature changes**; new Rust commands are ADDITIVE (`user_course_list`, `user_course_read`, `user_course_write`, `user_course_delete`, `user_index_rebuild`, `export_course_zip`, `import_course_zip`). `rmcp`-style: written, `cargo check --lib` green, tests marked not-run (no MSVC here).
• Platform boundary: new `invoke` imports only under `src/platform/`. TypeScript strict; `npm run typecheck` green at every commit.

## Review Focus

1. **No user courses installed** — expected: `modules` is byte-identical to today (62 entries, same order, same content); every existing test passes unchanged. Pinned in Task 2 (`merges nothing when the repository is empty`).
2. **A user course whose slug collides with a built-in (`attention`)** — expected: install rejected with `studio/slug`; nothing written; the built-in is untouched. Pinned in Task 1 (`rejects a slug that collides with a built-in`).
3. **Hydration fails (IndexedDB throws in private mode)** — expected: app starts with zero user courses, a console warning, no crash. Pinned in Task 3 (`starts with no user courses when hydration throws`).
4. **Deleting a course the learner has progress/bookmarks in** — expected: every trace removed in one transaction; the sidebar/Home no longer list it; a stale `#/u-<slug>` link lands on Home. Pinned in Task 5 (`cascades progress, bookmarks and chat on delete`).
5. **Importing a zip whose `course.json` fails `validateCourse`** — expected: rejected with the formatted issues; nothing written; the UI shows the issues. Pinned in Task 6 (`rejects an invalid course without writing`).

---

## File Structure

• `src/user-courses/types.ts` — `StoredCourse = { package: CoursePackage; installedAt: string; provenance: Provenance }`, `UserCourseRecord`.
• `src/user-courses/install.ts` — `installCourse(pkg, deps): Promise<InstallResult>` (validate → slug check → id/order assignment → write → index); `uninstallCourse(id, deps)`.
• `src/platform/user-course-repository.ts` — `UserCourseRepository { list(): Promise<StoredCourse[]>; read(id); write(record); delete(id) }`; Web = IndexedDB store `user-courses` (key `id`); Desktop = Rust `user_course_*` commands over `app_data_dir/courses/<id>/course.json`. `userCourseRepository()` getter; `src/platform/index.ts` export.
• `src/user-courses/registry-merge.ts` — `hydrateUserCourses(): Promise<void>` (loads into a module-level cache), `userCourseModules: RegisteredModule[]` (built from the cache), `toRegisteredModule(stored): RegisteredModule` (wraps content via `LessonMarkdown`, lab via `UserExplore`).
• `src/user-courses/UserExplore.tsx` — the `Explore` for a user course: bundles `labSource` with `bundleJsx`, renders `CoursewareFrame`; `PlannedLab`-style fallback while bundling; `state` JSON-safe through `setState`.
• `src/modules/registry.ts` — ONE additive change: `modules = [...builtInModules, ...userCourseModules]` + the uniqueness check extended to the merged array (built-in checks untouched). `groups.ts` gains `{ id: "mine", title: "My courses", description: "…" }`.
• `src/main.tsx` — `await hydrateUserCourses()` before render (guarded by try/catch).
• `src/user-courses/search.ts` — `indexUserCourse(stored)` / `removeUserCourseFromIndex(id)` / `userSearchDocuments(): SearchDocument[]`; Desktop `user_index_rebuild` command; the search client merges packaged + user results.
• `src/user-courses/transfer.ts` — `exportCourseZip(stored): Promise<Blob>` / `importCourseZip(file): Promise<CoursePackage>` (jszip; schema-validated).
• `src/user-courses/ui/MyCoursesPanel.tsx` — list, install-from-studio (confirmB → install), delete (confirm), export, import; mounted in Settings (`data` tab neighbour: a new `courses` tab) AND reachable from the `mine` group header.
• `src-tauri/src/user_courses.rs` (new) + `lib.rs` registration; `src-tauri/migrations/003_user_courses.sql` NOT needed (files on disk + the existing chat/progress tables cascade by id).
• Tests beside each file; `src/modules/registry.test.ts` gains a "with a fake user course" case.

---

### Task 1: Install/uninstall with validation and cascade

**Files:** `src/user-courses/types.ts`, `src/user-courses/install.ts`, `src/user-courses/install.test.ts`

**Interfaces:**
• `installCourse(pkg: CoursePackage, deps: { repository; nextOrdinal: () => number; builtInSlugs: Set<string>; indexUserCourse; cascade?: never }): Promise<{ ok: true; record: StoredCourse } | { ok: false; issues: Issue[] }>` — `validateCourse(pkg)` non-empty → reject with issues; `slug` in `builtInSlugs` or already installed → reject `studio/slug`; assign `id = "user-" + slug`, `order = 1000 + nextOrdinal()`, `group: "mine"`, `source: "user"`, `folder: slug` (re-validate AFTER assignment so the folder/slug rule passes); write via `repository.write`; `indexUserCourse`.
• `uninstallCourse(id, deps: { repository; removeFromIndex; cascade: (id) => Promise<void> })` — `cascade(id)` (the caller's single-transaction cleanup of progress/bookmarks/reading positions/chat), `removeFromIndex(id)`, `repository.delete(id)`.
• `StoredCourse = { package: CoursePackage; installedAt: string; provenance: Provenance }`.

- [ ] Tests (fake repository + in-memory index): valid package installs with `user-` id and `1000+n` order; invalid package rejected with `validateCourse`'s issues and nothing written; slug colliding with a built-in rejected; slug colliding with an installed user course rejected; uninstall calls cascade → index → repository in that order. RED → GREEN.
- [ ] Commit `feat(user-courses): install and uninstall with validation and cascade`.

### Task 2: Registry merge — additive, built-ins untouched

**Files:** `src/user-courses/registry-merge.ts`, `src/user-courses/UserExplore.tsx`, `src/modules/registry.ts` (ONE additive change), `src/modules/groups.ts` (one entry), `src/user-courses/registry-merge.test.ts`, `src/modules/registry.test.ts` (one added case)

**Interfaces:**
• `hydrateUserCourses(repo = userCourseRepository()): Promise<void>` — reads `repo.list()` into a module-level `cache: StoredCourse[]`; on ANY throw → `cache = []`, `console.warn`, resolve (never reject).
• `userCourseModules: RegisteredModule[]` — computed from `cache`; `refreshUserCourseModules()` rebuilds the cache → reassigns the registry's `modules` (see below). **Verified fact (controller, 2027-01-02):** ESM named imports are LIVE BINDINGS — `import { modules } from "@app/modules/registry"` in Sidebar/Home/LearnPanel/BookmarksPanel/App/chat-store re-reads the current binding on every access, so once `registry.ts` exports `modules` via `let` + a `refreshModules()` that reassigns it, those consumers see the new array WITHOUT a hook. The ONE exception is `ConnectionsScreen.tsx:16-17`, which caches `buildGraph(modules)`/`layoutGraph(graph)` at module scope — Task 2 moves those two lines into a `useMemo` keyed on a `modulesVersion` counter exported from the registry (bumped by `refreshModules`). `useUserCoursesVersion()` is therefore NOT needed; a `modulesVersion` export + the one `useMemo` is enough.
• `toRegisteredModule(stored)` — `{ ...pkg, id, slug, title, group: "mine", order, accent: "#5a67d8", icon: "Sparkles" (must exist in `module-icons.ts` — verify; else `CircleDot`), estimatedMinutes: 10 + 2*steps.length, prerequisites: pkg.prerequisites, stateVersion: 1, initialState: {}, checkpoint: pkg.checkpoint, glossary: pkg.glossary, references: pkg.references, content: { simple: wrap(pkg.content.simple), plain: wrap(…), standard: wrap(…) }, cardInfo: pkg.cardInfo, scenes: [], Explore: UserExplore bound to pkg.labSource, serializeState: JSON.stringify, hydrateState: parse-or-{} }` where `wrap(markdown)` returns a component `() => <LessonMarkdown text={markdown} />`.
• `registry.ts`: `export let modules: RegisteredModule[] = mergeModules(builtInModules, userCourseModules)` + `export function refreshModules(): void { modules = mergeModules(builtInModules, userCourseModules); modulesVersion += 1; }` + `export let modulesVersion = 0` (and `modulesById`/`modulesBySlug` become functions or are rebuilt inside `refreshModules` — `App.tsx`/`HomeHero` read them at call time, so convert them to `getModulesById()`/`getModulesBySlug()` OR keep them as `let` Maps reassigned in `refreshModules`; pick the `let` reassignment — fewer call-site changes — and verify `App.tsx`'s route lookup reads the Map at call time, not a cached reference). The built-in uniqueness checks stay on `builtInModules`; a SECOND check on the merged array throws on duplicate id/order (a safety net — install already validates).
• `groups.ts`: add `{ id: "mine", title: "My courses", description: "Courses you built with the studio, installed on this device." }` — `ModuleGroupId` (in `module-sdk/types.ts`) gains `"mine"`. The `registry.test.ts` rule "every group has modules" must treat `mine` as allowed-empty (adjust that ONE assertion; Invariant A is about `src/modules/*/`, not this test).

- [ ] Tests: empty cache → `modules` deep-equals the built-in array (byte-identical order); one cached course → `modules` has 63 entries, the user course sorted after all built-ins (order ≥ 1000), `content.simple` renders the markdown via `LessonMarkdown`; `hydrateUserCourses` with a throwing repository → cache `[]` and no throw; `refreshModules()` reassigns `modules` (new array identity) and bumps `modulesVersion`; `getModulesById`/the reassigned Map resolves the new id. RED → GREEN.
- [ ] Commit `feat(user-courses): merge installed courses into the registry additively`.

### Task 3: Platform repository + startup hydration

**Files:** `src/platform/user-course-repository.ts`, `src/platform/index.ts` (export), `src-tauri/src/user_courses.rs`, `src-tauri/src/lib.rs` (register), `src/main.tsx` (hydrate before render), tests.

**Interfaces:**
• `UserCourseRepository { list(): Promise<StoredCourse[]>; read(id: string): Promise<StoredCourse | null>; write(record: StoredCourse): Promise<void>; delete(id: string): Promise<void> }`; Web = `idb` store `user-courses` (key `id`, index `installedAt`); Desktop = Rust commands over `app_data_dir/courses/<id>/course.json` (one JSON file per course — the package is data; the lab source is a string inside it).
• Rust `user_courses.rs`: `user_course_list() -> Vec<String>` (ids), `user_course_read(id) -> String` (JSON), `user_course_write(id, json)`, `user_course_delete(id)`; path-traversal guard (`id` must match `^user-[a-z0-9-]+$`); ADDITIVE; `cargo check --lib` green; tests written, marked not-run.
• `main.tsx`: `await hydrateUserCourses().catch(() => undefined)` BEFORE `createRoot(...).render(<App />)` — wrapped so a hydration failure still renders.

- [ ] Tests (fake `invoke`/`idb`): round-trip a record; `list` newest-first; `delete` removes; Rust arg shapes `{ id }`/`{ id, json }`; `main.tsx` order — assert via a small `bootstrap()` function the test can call with a throwing hydrator and still see `render` invoked (export `bootstrapApp(render, hydrate)` from `main.tsx` so it is testable without DOM side effects). RED → GREEN.
- [ ] Commit `feat(platform): user course repository with IndexedDB and file backends; hydrate before render`.

### Task 4: Search merge

**Files:** `src/user-courses/search.ts`, `src/search/client.ts` (merge), `src-tauri/src/user_courses.rs` (`user_index_rebuild`), tests.

**Interfaces:**
• `userSearchDocuments(stored): SearchDocument[]` — same shape as the packaged index (`module`, `step`, `glossary`, `checkpoint`, `learn` per mode/section, `card`) with `moduleId: pkg.id`, `moduleSlug: pkg.slug`, `groupId: "mine"`, `rankBoost` as the built-ins.
• Desktop: `user_index_rebuild(jsonDocs) -> usize` writes `app_data_dir/user-index.sqlite` (FTS5, same schema as `search_index.rs`); `search_content` (existing command) UNCHANGED — add a NEW `search_user_content(query, limit)` and merge in the client. Web: in-memory `searchDocuments(userDocs, query, limit)` merged with the packaged results.
• `src/search/client.ts`: `querySearchIndex` = packaged hits + user hits (deduped by `id`, user hits tagged so the palette can show a "My courses" chip).

- [ ] Tests: a user course produces one `module` doc + `steps` + `glossary` + `checkpoint` + `learn` docs with the right ids; search for a term unique to the user course returns it on Web (in-memory merge) and the merge dedupes; removing a course drops its docs. RED → GREEN.
- [ ] Commit `feat(search): merge user course documents into search on both platforms`.

### Task 5: Cascade cleanup + `MyCoursesPanel` + settings tab

**Files:** `src/user-courses/ui/MyCoursesPanel.tsx`, `src/user-courses/cascade.ts`, `src/components/SettingsScreen.tsx` (a `courses` tab), `src/store/app-store.ts` (`SettingsTab` gains `"courses"`; a `resetLearningData` extension is NOT needed), tests.

**Interfaces:**
• `cascadeUserCourse(id)` — Desktop: one Rust transaction would be ideal but the existing commands are per-table; call `delete_chat_session` for each session with `module_id = id` (list via `list_chat_sessions(Some(id))`), then the store clears `progress[id]`, `bookmarks.filter(moduleId !== id)`, `readingPositions[id]`, `moduleStates[id]` via existing actions (`importLearningData` is heavy — add a tiny `purgeModuleData(id)` action, additive). Web: same via the store + `chatRepository.deleteThread` per thread.
• `MyCoursesPanel` — list (title, installed date, provenance model, validate status badge), Install from studio (calls `installCourse(toPackage(state), …)` then `refreshUserCourseModules()`), Delete (confirm → `uninstallCourse`), Export, Import. Mounted in a new `courses` settings tab; the `mine` group header in Sidebar gets a "+ New course" affordance that opens the Studio tab.

- [ ] Tests: cascade removes progress/bookmarks/reading positions/module state and chat threads for the id and leaves others; panel renders the list, installs from a studio state, deletes with confirm, import rejects an invalid zip with issues shown. RED → GREEN.
- [ ] Commit `feat(user-courses): cascade cleanup, My Courses panel and settings tab`.

### Task 6: Import/export zip + end-to-end

**Files:** `src/user-courses/transfer.ts`, `src/user-courses/transfer.test.ts`, `src/user-courses/e2e.test.ts`; `package.json` (`jszip` dep + licence entry).

**Interfaces:** `exportCourseZip(stored): Promise<Blob>` — zip with `course.json` (the `StoredCourse`) + `README.txt` (how to import); `importCourseZip(file: Blob): Promise<{ ok: true; package: CoursePackage } | { ok: false; issues: Issue[] }>` — path-traversal guard on entry names, size cap (20 MB), `course.json` parsed, `validateCourse` → reject with issues (nothing written); the caller installs via Task 1.
• `e2e.test.ts`: studio state (from Stage 5B's fixtures) → `toPackage` → `installCourse` → `refreshUserCourseModules` → `modules` includes it → `LearnPanel`-style render of `content.simple` shows the markdown → `bundleJsx(labSource)` succeeds → export → import → `validateCourse` still `[]` → uninstall → `modules` back to built-ins only.

- [ ] Tests: round-trip; invalid `course.json` rejected; traversal entry rejected; oversize rejected; e2e green. RED → GREEN.
- [ ] Commit `feat(user-courses): zip import/export with validation; end-to-end install to uninstall`.

---

## Self-Review Notes

• Spec coverage: §5.7 storage (`app_data_dir/courses/<id>/`), id/order/group rules, search merge, import/export — Tasks 1–6; §6.4 import/export — Task 6; §6.5 settings — Task 5; §11 rulings honoured verbatim.
• Invariant A is enforced structurally: `registry.ts`'s glob block and built-in checks are untouched; the merge is one spread AFTER the built-in array; `registry.test.ts`'s "62 built-ins" assertions stay, with `mine` allowed empty.
• The one cross-cutting risk is **consumer memoisation on `modules`** (Sidebar/Home/Connections import the array at module scope): the `useUserCoursesVersion()` hook is the refresh signal; Task 2's tests pin that a refresh produces a new array and the panel tests pin the sidebar re-renders.
• Rust is additive only and unrunnable here (no MSVC) — same discipline as 5A/5B.
• Stage 6 (export as SOURCE — compiling a course into `src/modules/<slug>/` files) is deliberately NOT here.
