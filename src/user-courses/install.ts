import type { CoursePackage, Issue } from "@app/lib/course-validator";
import { validateCourse } from "@app/lib/course-validator";
import type { Provenance, StudioIssue } from "@app/course-studio/types";
import type { StoredCourse, UserCourseRepository } from "./types";

/** A user course is ordered after every built-in lab, so it can never take a built-in's slot. */
export const USER_COURSE_ORDER_BASE = 1000;

export type InstallIssues = Array<Issue | StudioIssue>;

export type InstallResult =
  | { ok: true; record: StoredCourse }
  | { ok: false; issues: InstallIssues };

export interface InstallDeps {
  repository: UserCourseRepository;
  /** Distinguishes consecutive installs so two user courses never share an order value. */
  nextOrdinal: () => number;
  /** Slugs of the built-in labs; a user course may not reuse one. */
  builtInSlugs: Set<string>;
  /** Adds the course to the search index once it is written. */
  indexUserCourse: (record: StoredCourse) => Promise<void> | void;
  /** Which model built the course; recorded so the learner can see where it came from. */
  provenance: Provenance;
}

export interface UninstallDeps {
  repository: UserCourseRepository;
  /** Clears progress, bookmarks, reading positions and chat for the course, in one transaction. */
  cascade: (id: string) => Promise<void> | void;
  removeFromIndex: (id: string) => Promise<void> | void;
}

function slugIssue(slug: string, reason: string): StudioIssue {
  return {
    code: "studio/slug",
    path: "slug",
    message: `The slug "${slug}" ${reason}. Choose another slug for this course.`,
  };
}

/**
 * Validates a course, gives it its user-course identity, and writes it.
 *
 * Nothing is written until the course has passed the full validator twice: once as delivered,
 * and once after the `user-` id, the `mine` group and the `1000+` order are assigned, so a
 * course can never be installed in a state the registry would reject.
 */
export async function installCourse(
  pkg: CoursePackage,
  deps: InstallDeps,
): Promise<InstallResult> {
  const issues = validateCourse(pkg);
  if (issues.length > 0) return { ok: false, issues };

  if (deps.builtInSlugs.has(pkg.slug)) {
    return { ok: false, issues: [slugIssue(pkg.slug, "is already used by a built-in lab")] };
  }
  const installed = await deps.repository.list();
  if (installed.some((record) => record.package.slug === pkg.slug)) {
    return { ok: false, issues: [slugIssue(pkg.slug, "is already installed as one of your courses")] };
  }

  const assigned: CoursePackage = {
    ...pkg,
    id: `user-${pkg.slug}`,
    slug: pkg.slug,
    folder: pkg.slug,
    group: "mine",
    order: USER_COURSE_ORDER_BASE + Math.max(0, deps.nextOrdinal()),
    source: "user",
  };
  const assignedIssues = validateCourse(assigned);
  if (assignedIssues.length > 0) return { ok: false, issues: assignedIssues };

  const record: StoredCourse = {
    package: assigned,
    installedAt: new Date().toISOString(),
    provenance: deps.provenance,
  };
  await deps.repository.write(record);
  await deps.indexUserCourse(record);
  return { ok: true, record };
}

/**
 * Removes a course and every trace of it. The caller's `cascade` runs first so a failure
 * halfway leaves the course installed rather than leaving orphaned progress behind.
 */
export async function uninstallCourse(id: string, deps: UninstallDeps): Promise<void> {
  await deps.cascade(id);
  await deps.removeFromIndex(id);
  await deps.repository.delete(id);
}
