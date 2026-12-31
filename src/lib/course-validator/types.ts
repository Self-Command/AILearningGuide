/**
 * The in-memory shape every course rule consumes, for built-in and AI-generated courses alike.
 *
 * A built-in module is adapted into this shape from its files on disk (see `builtin-adapter.ts`);
 * a user course arrives in this shape directly from Course Studio. Holding the lesson bodies and
 * the lab source as raw strings keeps the rules pure functions of data, so the same validator can
 * run in the browser and under Node without a TS or MDX toolchain.
 */

/** The three reading modes a lesson is written in. Mirrors the SDK's `ExplanationMode`. */
export type ExplanationMode = "simple" | "plain" | "standard";

export interface CourseCheckpoint {
  prompt: string;
  options: string[];
  /** Index into `options` as written; options are shuffled at render time. */
  answer: number;
  explanation: string;
  /** Zero-based index into `objectives` that this question tests. */
  objective?: number;
}

export interface CourseCardInfo {
  title: string;
  summary: string;
  whatYouSee: string[];
  howItWorks: string[];
  controls?: string[];
  notice?: string[];
  /** Must carry one `In this lab: ` bullet and one `In general: ` bullet. */
  limits: string[];
}

export interface CoursePackage {
  id: string;
  slug: string;
  /** The folder the course lives in; `slug` must equal it for built-in courses. */
  folder: string;
  title: string;
  group: string;
  order: number;
  icon: string;
  prerequisites: string[];
  objectives: string[];
  glossary: { term: string; definition: string }[];
  steps: string[];
  stepInstructions: string[];
  stateVersion: number;
  checkpoint: CourseCheckpoint[];
  /** Each mode's lesson as raw MDX/Markdown source, frontmatter included. */
  content: Record<ExplanationMode, string>;
  /** Keyed by the exact `LabSurface` label it explains. */
  cardInfo: Record<string, CourseCardInfo>;
  /** The `Explore.tsx` source text; scanned statically for `LabSurface` labels. */
  labSource: string;
  source: "builtin" | "user";
}

/** Every rule a validator can break. Rule functions emit exactly these codes. */
export type IssueCode =
  | "structure/id"
  | "structure/order"
  | "structure/steps"
  | "structure/glossary"
  | "structure/checkpoint-shape"
  | "structure/objective-coverage"
  | "lesson/headings"
  | "lesson/markers"
  | "lesson/terms"
  | "lesson/readability"
  | "cards/missing"
  | "cards/orphan"
  | "cards/fields"
  | "cards/limits"
  | "checkpoint/options"
  | "checkpoint/answer"
  | "checkpoint/positional"
  | "checkpoint/longest";

export interface Issue {
  code: IssueCode;
  /** Where the problem is, as a reader would open it: the folder, a file, or a file plus a mode. */
  path: string;
  message: string;
}
