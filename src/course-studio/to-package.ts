import type { CoursePackage, ExplanationMode } from "@app/lib/course-validator/types";
import { assembleLesson, type OutlineLike } from "./lesson";
import type { StudioState } from "./types";

export const USER_COURSE_ORDER_BASE = 1000;

/** The user-course group stage 5C adds to `ModuleGroupId`; the validator never reads `group`. */
const USER_COURSE_GROUP = "mine" as CoursePackage["group"];

const MODES: ReadonlyArray<ExplanationMode> = ["simple", "plain", "standard"];

/**
 * A package holding whatever the studio has produced so far. Every step-local rule call
 * (`cardIssues`, `checkpointIssues`) reads only the fields it owns, so the rest are empty
 * defaults and a half-finished course never throws on the way in.
 */
export function toPartialPackage(state: StudioState): CoursePackage {
  const slug = state.outline?.slug ?? state.slug;
  const outline = state.outline;
  return {
    id: `user-${slug}`,
    slug,
    folder: slug,
    title: state.outline?.title ?? state.title,
    group: USER_COURSE_GROUP,
    order: USER_COURSE_ORDER_BASE,
    icon: "CircleDot",
    prerequisites: outline?.prerequisites ?? [],
    objectives: outline?.objectives ?? [],
    glossary: outline?.glossary ?? [],
    steps: outline?.steps ?? [],
    stepInstructions: outline?.stepInstructions ?? [],
    stateVersion: 1,
    checkpoint: state.checkpoint ?? [],
    content: assembleContent(state),
    cardInfo: state.lab?.cardInfo ?? {},
    labSource: state.lab?.source ?? "",
    source: "user",
  };
}

/**
 * The finished course as the validator sees it. `folder` equals `slug` because `structure.ts`
 * enforces it; `order` starts at 1000 so a user course can never collide with a built-in lab.
 */
export function toPackage(state: StudioState, userCourseCount: number): CoursePackage {
  return {
    ...toPartialPackage(state),
    order: USER_COURSE_ORDER_BASE + Math.max(0, userCourseCount),
  };
}

function assembleContent(state: StudioState): Record<ExplanationMode, string> {
  const outline = outlineLike(state);
  if (!outline) return { simple: "", plain: "", standard: "" };
  const content = {} as Record<ExplanationMode, string>;
  for (const mode of MODES) {
    content[mode] = assembleLesson(mode, state.sections[mode] ?? {}, outline);
  }
  return content;
}

/** The outline as `assembleLesson` reads it; the studio's slug and title stand in until the outline step lands. */
function outlineLike(state: StudioState): OutlineLike | null {
  if (state.outline) return state.outline;
  if (!state.title && !state.slug) return null;
  return {
    slug: state.slug,
    title: state.title,
    tagline: "",
    objectives: [],
    prerequisites: [],
    glossary: [],
    steps: [],
    stepInstructions: [],
  };
}
