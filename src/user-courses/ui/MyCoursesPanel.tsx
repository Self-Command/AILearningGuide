import { useEffect, useState } from "react";
import type { CoursePackage, Issue } from "@app/lib/course-validator/types";
import { validateCourse } from "@app/lib/course-validator";
import { chatRepository, rebuildUserSearchIndex, userCourseRepository } from "@app/platform";
import { modules, refreshModules } from "@app/modules/registry";
import { useCourseStudioStore } from "@app/store/course-studio-store";
import type { StudioIssue } from "@app/course-studio/types";
import type { Provenance } from "@app/course-studio/types";
import { cascadeUserCourse } from "@app/user-courses/cascade";
import { installCourse, uninstallCourse, type InstallResult } from "@app/user-courses/install";
import { userSearchDocuments } from "@app/user-courses/search";
import { hydrateUserCourses, userCourses } from "@app/user-courses/registry-merge";
import type { StoredCourse, UserCourseRepository } from "@app/user-courses/types";
import { ExportSourceButton } from "./ExportSourceButton";

type Issues = Array<Issue | StudioIssue>;

/** Everything the panel does, injected so the surface can be tested without IndexedDB or the model. */
export interface MyCoursesPanelDeps {
  repository: UserCourseRepository;
  /** The validator's verdict on the studio's package; the real one is `validateCourse`. */
  validate: (pkg: CoursePackage) => Issues;
  install: (pkg: CoursePackage) => Promise<InstallResult>;
  uninstall: (id: string) => Promise<void>;
  refreshModules: () => void;
  /** The course the studio would install, or `null` when nothing is in progress. */
  studioPackage: () => CoursePackage | null;
}

/**
 * Wires the panel to the real adapters. Installs are serialised by awaiting each one inside the
 * handler; `install` reads the ordinal from the repository at the moment it runs — after any earlier
 * install has resolved — so two courses never share an order value.
 */
export function defaultPanelDeps(): MyCoursesPanelDeps {
  const repository = userCourseRepository();
  const builtInSlugs = new Set(modules.filter((module) => module.group !== "mine")
    .flatMap((module) => [module.slug, ...(module.formerSlugs ?? [])]));
  // Desktop keeps a file index that must be rewritten whenever a course is added or removed; the
  // web build merges user documents in memory on each query, where the rebuild is a no-op.
  const reindex = (removed?: string) => rebuildUserSearchIndex(JSON.stringify(
    userCourses().filter((course) => course.package.id !== removed).flatMap(userSearchDocuments),
  ));
  return {
    repository,
    validate: (pkg) => validateCourse(pkg),
    install: async (pkg) => {
      const ordinal = (await repository.list()).length;
      return installCourse(pkg, {
        repository,
        nextOrdinal: () => ordinal,
        builtInSlugs,
        // The course is already written when this runs; a failure leaves it installed but
        // unindexed, which the panel surfaces as a rebuild notice rather than a failed install.
        indexUserCourse: async () => {
          await hydrateUserCourses(repository);
          await reindex();
        },
        provenance: useCourseStudioStore.getState().state?.provenance ?? emptyProvenance(),
      });
    },
    uninstall: async (id) => {
      await uninstallCourse(id, {
        repository,
        cascade: (courseId) => cascadeUserCourse(courseId, { chat: chatRepository() }),
        removeFromIndex: () => reindex(id),
      });
      await hydrateUserCourses(repository);
    },
    refreshModules: refreshModules,
    studioPackage: () => {
      const studio = useCourseStudioStore.getState();
      return studio.state ? studio.toPackage() : null;
    },
  };
}

/** A course installed without a studio record still needs a well-typed provenance for the list. */
const emptyProvenance = (): Provenance => ({
  // Every step key must be present for the type; a course built outside the studio has no repair history.
  repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
  model: "unknown",
  provider: "unknown",
  structuredRung: "schema",
  startedAt: "",
  updatedAt: "",
});

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString();
}

export function MyCoursesPanel({ deps = defaultPanelDeps() }: { deps?: MyCoursesPanelDeps }) {
  const [courses, setCourses] = useState<StoredCourse[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const studioPackage = deps.studioPackage();
  const issues = studioPackage ? deps.validate(studioPackage) : [];
  const canInstall = studioPackage !== null && issues.length === 0;

  const reload = async () => {
    // A private-mode window (no IndexedDB) or an unreadable course folder must leave the panel
    // usable — an empty list with a notice, never an unhandled rejection from the effect.
    try {
      setCourses(await deps.repository.list());
    } catch (error) {
      setCourses([]);
      setNotice(`Could not read your installed courses: ${String(error)}`);
    }
  };

  useEffect(() => {
    void reload();
    // The deps are a stable object for the panel's lifetime; re-running on identity would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const install = async () => {
    if (!studioPackage) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await deps.install(studioPackage);
      if (!result.ok) {
        setNotice(`The course could not be installed: ${result.issues.length} issue${result.issues.length === 1 ? "" : "s"}.`);
        return;
      }
      deps.refreshModules();
      await reload();
      useCourseStudioStore.getState().dismiss();
    } catch (error) {
      // The course is written before it is indexed; an indexing failure must not read as success.
      setNotice(`Installed, but search was not updated — rebuild search. (${error instanceof Error ? error.message : String(error)})`);
      deps.refreshModules();
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm("Remove this course and its progress, bookmarks and conversations?")) return;
    setBusy(true);
    await deps.uninstall(id);
    deps.refreshModules();
    await reload();
    setBusy(false);
  };

  return (
    <section className="my-courses" aria-label="My courses" aria-busy={busy}>
      <header className="my-courses__header">
        <div>
          <h2>My courses</h2>
          <p>Courses built in the studio and installed on this device. They appear under “My courses” in the sidebar.</p>
        </div>
        <button type="button" className="my-courses__install" disabled={!canInstall || busy} onClick={() => void install()}>
          Install from studio
        </button>
      </header>
      {studioPackage && issues.length > 0 && (
        <p className="my-courses__issues" role="status">
          The studio's course has {issues.length} issue{issues.length === 1 ? "" : "s"} to fix before it can be installed.
        </p>
      )}
      {notice && (
        <p className="my-courses__notice" role="alert">
          {notice}
        </p>
      )}
      {courses.length === 0 ? (
        <p className="my-courses__empty">No courses installed yet. Build one in the studio, then install it here.</p>
      ) : (
        <ul className="my-courses__list">
          {courses.map((course) => (
            <li key={course.package.id} className="my-courses__row">
              <div>
                <strong>{course.package.title}</strong>
                <small>
                  Installed {formatDate(course.installedAt)} · built with {course.provenance.model}
                </small>
              </div>
              <span className="my-courses__badge" data-course-status="validated">
                Validated
              </span>
              <button type="button" className="my-courses__delete" disabled={busy} onClick={() => void remove(course.package.id)}>
                Delete
              </button>
              <ExportSourceButton pkg={course.package} />
            </li>
          ))}
        </ul>
      )}
      <div className="my-courses__transfer">
        <button type="button" disabled title="Coming in the next step">
          Export
        </button>
        <button type="button" disabled title="Coming in the next step">
          Import
        </button>
      </div>
    </section>
  );
}
