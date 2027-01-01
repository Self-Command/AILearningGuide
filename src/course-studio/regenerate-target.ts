import type { ExplanationMode } from "@app/lib/course-validator/types";
import type { StudioStep } from "./types";
import type { RegenerateTarget } from "@app/store/course-studio-store";

/** Pipeline order. `satisfies` makes a new `StudioStep` member a compile error here instead of a silent gap. */
export const STUDIO_STEPS = ["outline", "research", "content", "lab", "checkpoint"] as const satisfies readonly StudioStep[];

export const STUDIO_MODES: readonly ExplanationMode[] = ["simple", "plain", "standard"];

/**
 * The one parser for regenerate targets, shared by the chat tool and the store so a section reference
 * written as `"<mode>/<heading>"` can never reach the pipeline as a bare string (where it would be
 * mistaken for a step name). A step name passes through; anything else is `null`.
 */
export function parseRegenerateTarget(target: string): RegenerateTarget | null {
  const trimmed = target.trim();
  if (!trimmed) return null;
  if ((STUDIO_STEPS as readonly string[]).includes(trimmed)) return trimmed as StudioStep;
  const slash = trimmed.indexOf("/");
  if (slash > 0) {
    const mode = trimmed.slice(0, slash).trim() as ExplanationMode;
    const sectionHeading = trimmed.slice(slash + 1).trim();
    if (STUDIO_MODES.includes(mode) && sectionHeading) return { mode, sectionHeading };
  }
  return null;
}
