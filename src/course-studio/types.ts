import type { Reference } from "@app/module-sdk";
import type { CourseCardInfo, CourseCheckpoint, ExplanationMode, Issue } from "@app/lib/course-validator/types";

/**
 * The five stages a generated course passes through, in order. Each one is a model call
 * (or, for content, several) whose output is checked before the pipeline advances.
 */
export type StudioStep = "outline" | "research" | "content" | "lab" | "checkpoint";

export type StepStatus = "idle" | "running" | "done" | "needs-human" | "error";

/** Durable, per-section outcome used by the section-by-section Studio workflow. */
export interface SectionProgress {
  status: StepStatus;
  retryAsSection?: boolean;
  updatedAt?: string;
  repairRounds?: number;
  error?: string;
  issues?: Array<Issue | StudioIssue>;
}

/** Which structured-output rung the model answered on, recorded so a course's provenance is honest. */
export type StructuredRung = "strict" | "schema" | "json-object" | "none";

export interface ReferenceVerification {
  status: "verified" | "mismatch" | "unverified";
  source?: "crossref" | "semantic-scholar" | "openalex";
  checkedAt: string;
}

/** A reference as the model wrote it, plus what the verification cascade found. Unverified entries are kept, never deleted. */
export type StudioReference = Reference & { verification?: ReferenceVerification };

/** The outline step's output; every later step reads these fields. */
export interface OutlineData {
  slug: string;
  title: string;
  tagline: string;
  objectives: string[];
  prerequisites: string[];
  glossary: { term: string; definition: string }[];
  steps: string[];
  stepInstructions: string[];
}

export interface Provenance {
  model: string;
  provider: string;
  structuredRung: StructuredRung;
  startedAt: string;
  updatedAt: string;
  repairRounds: Record<StudioStep, number>;
}

export interface StudioState {
  id: string;
  slug: string;
  title: string;
  step: StudioStep;
  statuses: Record<StudioStep, StepStatus>;
  outline?: OutlineData;
  references: StudioReference[];
  /** Per reading mode, the section bodies keyed by their `##` heading. */
  sections: Record<ExplanationMode, Record<string, string>>;
  /** Per-mode section progress keyed by `<mode>/<heading>`. */
  sectionProgress?: Record<string, SectionProgress>;
  /** Learner guidance keyed by lesson heading; applies to every mode generated for that heading. */
  sectionNotes?: Record<string, string>;
  lab?: { source: string; cardInfo: Record<string, CourseCardInfo> };
  checkpoint?: CourseCheckpoint[];
  issues: Array<Issue | StudioIssue>;
  provenance: Provenance;
  /** Confirmation point A: the learner approved the outline (and its reference list) before research runs. */
  confirmedA: boolean;
  /** Confirmation point B: the learner approved the full, validated preview before install. */
  confirmedB: boolean;
}

/**
 * Problems only the studio can see. The validator's `IssueCode` is closed and covers authored
 * courses only; a prerequisite that matches no lab, a slug already taken, or a reference that
 * failed verification are pipeline concerns, so they carry a `studio/` code and never reach
 * `validateCourse`.
 */
export type StudioIssueCode =
  | "studio/outline"
  | "studio/prerequisite"
  | "studio/slug"
  | "studio/reference"
  | "studio/schema"
  /** A model call did not answer within the step budget; the step can be rerun. */
  | "studio/timeout"
  /** A model call failed at the provider boundary; the step can be rerun. */
  | "studio/provider"
  | "studio/import";

export interface StudioIssue {
  code: StudioIssueCode;
  /** Where the problem is: the outline field, the reference index, or the slug. */
  path: string;
  message: string;
}

/**
 * A step's outcome: the data it produced (and how many repair rounds it took), or the issues
 * that parked it. The content step's section outcomes are the same shape with a narrower issue
 * type; it keeps its local alias so its existing tests stay untouched.
 */
export type StepResult<T> =
  | { ok: true; data: T; repairRounds?: number }
  | { ok: false; issues: Array<Issue | StudioIssue> };
