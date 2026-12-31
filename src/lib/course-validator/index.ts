import type { CoursePackage, Issue } from "./types";
import { cardIssues } from "./cards";
import { checkpointIssues } from "./checkpoint";
import { lessonIssues } from "./lesson";
import { structureIssues } from "./structure";

export type {
  CourseCardInfo,
  CourseCheckpoint,
  CoursePackage,
  ExplanationMode,
  Issue,
  IssueCode,
} from "./types";

/**
 * Renders issues one per line as `<path>: <message>`, with no header: the script that prints
 * them adds its own, and Course Studio groups them by path.
 */
export function formatIssues(issues: Issue[]): string {
  return issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n");
}

/**
 * Every rule the project enforces on a course, as one pure pass over a `CoursePackage`.
 * Structure and lesson issues come first because they are the ones a repair loop should
 * settle before cards and checkpoints make sense.
 */
export function validateCourse(pkg: CoursePackage): Issue[] {
  return [...structureIssues(pkg), ...lessonIssues(pkg), ...cardIssues(pkg), ...checkpointIssues(pkg)];
}
