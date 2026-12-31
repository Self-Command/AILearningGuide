import type { Issue } from "./types";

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
