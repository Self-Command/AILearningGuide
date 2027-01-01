import type { MDXProps } from "mdx/types";
import type { ModuleState } from "@app/module-sdk";
import type { RegisteredModule } from "@app/modules/registry";
import { refreshModules, setUserCourseSource } from "@app/modules/registry";
import { userCourseRepository } from "@app/platform";
import { LessonMarkdown } from "@app/course-studio/ui/LessonMarkdown";
import type { StoredCourse } from "./types";
import { bindUserExplore } from "./UserExplore";

/**
 * STARTUP HYDRATION + REGISTRY MERGE (Stage 5C, Task 2).
 *
 * Every installed user course is data: a lesson as markdown and a lab as TSX source text. This
 * module turns each one into the `RegisteredModule` shape the rest of the app already consumes,
 * so the sidebar, the learning map, the lesson panel, checkpoints, bookmarks, search and the
 * prerequisite bar treat an installed course exactly like a built-in one.
 *
 * Invariant A: the 62 built-in labs are discovered by `import.meta.glob` at build time and are
 * never touched. The merge is one array spread AFTER the built-ins exist, and the registry's
 * own built-in validation still runs on the built-in array alone.
 *
 * The cache is module-level on purpose. `registry.ts` is evaluated once, and `modules` must be
 * readable synchronously at that moment; `bootstrapApp` awaits `hydrateUserCourses` before the
 * first render, so by the time any component reads `modules` the cache is already populated.
 * A later install or uninstall calls `refreshModules()`, which reassigns the registry's `let`
 * bindings — ESM named imports are live, so every consumer sees the new array without a hook.
 */

/** Installed courses, newest first. Empty until `hydrateUserCourses` resolves. */
let cache: StoredCourse[] = [];

/** The accent every user course shares, so the "My courses" group reads as one family. */
const USER_COURSE_ACCENT = "#5a67d8";

/** The sidebar resolves this name through `moduleIcons`; `CircleDot` is the documented fallback. */
const USER_COURSE_ICON = "CircleDot";

/**
 * Wraps one mode's markdown in a component so `LearnPanel` can render it the way it renders a
 * built-in lesson. The markdown carries its own `##` headings; `LessonMarkdown` maps them to the
 * `data-learn-section` attributes the table of contents, bookmarks and reading position read.
 */
function wrapLesson(markdown: string) {
  // `RegisteredModule.content` is typed as MDX content, which receives `MDXProps` (the shell's
  // `components` map). A markdown lesson needs none of them; the props are accepted and ignored.
  return function UserCourseLesson(_props: MDXProps) {
    return <LessonMarkdown markdown={markdown} />;
  };
}

/** Parses a shared link's state; anything malformed yields the empty initial state. */
function hydrateUserState(value: string): ModuleState {
  try {
    return { ...JSON.parse(value) };
  } catch {
    return {};
  }
}

/**
 * The one shape conversion in this stage: a stored package (data) becomes a registered module
 * (the interface every consumer already uses). `id`, `slug`, `title`, `order` and the lesson
 * content all come from the package, which `installCourse` already validated.
 */
export function toRegisteredModule(stored: StoredCourse): RegisteredModule {
  const pkg = stored.package;
  return {
    id: pkg.id,
    slug: pkg.slug,
    title: pkg.title,
    group: "mine",
    order: pkg.order,
    prerequisites: pkg.prerequisites,
    accent: USER_COURSE_ACCENT,
    icon: USER_COURSE_ICON,
    estimatedMinutes: 10 + 2 * pkg.steps.length,
    steps: pkg.steps,
    stepInstructions: pkg.stepInstructions,
    tagline: pkg.title,
    objectives: pkg.objectives,
    glossary: pkg.glossary,
    // Stage 5B's package carries no references field yet; the Learn panel treats this as "none".
    references: [],
    stateVersion: 1,
    initialState: {},
    checkpoint: pkg.checkpoint,
    scenes: [],
    content: {
      simple: wrapLesson(pkg.content.simple),
      plain: wrapLesson(pkg.content.plain),
      standard: wrapLesson(pkg.content.standard),
    },
    cardInfo: pkg.cardInfo,
    Explore: bindUserExplore(pkg.labSource),
    serializeState: (state) => JSON.stringify(state),
    hydrateState: hydrateUserState,
  };
}

/** Every installed course as a registered module, in cache order (newest first). */
export function userCourseModules(): RegisteredModule[] {
  return cache.map(toRegisteredModule);
}

// Register with the registry as soon as this module loads. The registry imports NOTHING from
// here (it would be a module-evaluation cycle), so it starts with the built-ins alone and pulls
// the user courses through this callback from the first `refreshModules()` onward.
setUserCourseSource(userCourseModules);

/**
 * Load every installed course from the platform repository and merge them into the registry.
 * Never throws: a private-mode browser or a corrupt store leaves the cache empty and the app
 * starts with the built-in labs alone.
 */
export async function hydrateUserCourses(repo = userCourseRepository()): Promise<void> {
  try {
    const records = await repo.list();
    cache = [...records].sort((a, b) => b.installedAt.localeCompare(a.installedAt));
  } catch (error) {
    cache = [];
    console.warn("User courses could not be read; starting with the built-in labs only.", error);
  }
  refreshModules();
}

/** Test-only: seeds the cache directly so the merge can be exercised without a repository. */
export function setUserCourseCacheForTests(records: StoredCourse[]) {
  cache = [...records];
  refreshModules();
}

/** Test-only: reads back the installed records in cache order. */
export function userCourses(): readonly StoredCourse[] {
  return cache;
}
