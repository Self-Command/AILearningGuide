import { z } from "zod";
import type { ExplanationMode } from "@app/lib/course-validator/types";
import type { Brief } from "@app/course-studio/prompts";
import type { StudioState, StudioStep } from "@app/course-studio/types";
import type { RegenerateTarget } from "@app/store/course-studio-store";
import type { ToolDefinition, ToolResult } from "./types";

/** The slice of the studio store the tools need; the real store satisfies it, tests pass a double. */
export interface CourseStudioStoreSlice {
  getState(): {
    state: StudioState | null;
    /** Set by the store's own `catch` when its last action failed; the store never rejects. */
    error: string | null;
    start(slug: string, title: string, brief: Brief): Promise<void>;
    confirmA(): void;
    confirmB(): void;
    regenerate(target: RegenerateTarget): Promise<void>;
  };
}

/** Pipeline order. `satisfies` makes a new `StudioStep` member a compile error here instead of a silent gap. */
const STEP_NAMES = ["outline", "research", "content", "lab", "checkpoint"] as const satisfies readonly StudioStep[];
const MODES: readonly ExplanationMode[] = ["simple", "plain", "standard"];

/** `how attention heads work` → `How Attention Heads Work`; stopwords are kept so the title reads naturally. */
export function titleFromTopic(topic: string): string {
  return topic
    .trim()
    .replace(/[^A-Za-z0-9\s-]/g, "")
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** `How attention heads work` → `how-attention-heads-work`. */
export function slugFromTopic(topic: string): string {
  return topic
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * The model may send the brief as a plain topic or as a JSON object with `topic`/`audience`.
 * A JSON object without `topic` is treated as plain text so a malformed blob never silently
 * becomes a course about "{}".
 */
export function briefFromText(text: string): Brief | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if (typeof record.topic === "string" && record.topic.trim()) {
          return {
            topic: record.topic.trim(),
            audience: typeof record.audience === "string" && record.audience.trim() ? record.audience.trim() : "a curious learner",
            ...(typeof record.depth === "string" && record.depth.trim() ? { depth: record.depth.trim() } : {}),
            ...(typeof record.prerequisitesHint === "string" && record.prerequisitesHint.trim()
              ? { prerequisitesHint: record.prerequisitesHint.trim() }
              : {}),
          };
        }
      }
    } catch {
      // Fall through: treat the text as a plain topic.
    }
  }
  return { topic: trimmed, audience: "a curious learner" };
}

/** `plain/What to notice` → `{ mode, sectionHeading }`; a bare step name passes through; else null. */
export function regenerateTargetFrom(target: string): RegenerateTarget | null {
  const trimmed = target.trim();
  if (!trimmed) return null;
  if ((STEP_NAMES as readonly string[]).includes(trimmed)) return trimmed as StudioStep;
  const slash = trimmed.indexOf("/");
  if (slash > 0) {
    const mode = trimmed.slice(0, slash).trim() as ExplanationMode;
    const sectionHeading = trimmed.slice(slash + 1).trim();
    if (MODES.includes(mode) && sectionHeading) return { mode, sectionHeading };
  }
  return null;
}

function pluralIssues(count: number): string {
  return `${count} issue${count === 1 ? "" : "s"}`;
}

/** One line per step, e.g. `outline: done`, in pipeline order so the model reads progress top-down. */
export function statusText(state: StudioState): string {
  const lines = STEP_NAMES.map((step) => `${step}: ${state.statuses[step]}`);
  lines.push(`issues: ${state.issues.length}`);
  lines.push(`confirmed A: ${state.confirmedA ? "yes" : "no"}`);
  lines.push(`confirmed B: ${state.confirmedB ? "yes" : "no"}`);
  return lines.join("\n");
}

function ok(text: string): ToolResult {
  return { text };
}

function fail(text: string): ToolResult {
  return { text, isError: true };
}

export function createCourseStudioTools({ store }: { store: CourseStudioStoreSlice }): ToolDefinition[] {
  const start: ToolDefinition = {
    name: "course_start",
    description:
      "Start building a new course from a one-paragraph brief. Runs the outline step (objectives, steps, glossary, prerequisites) and returns the outline's status. " +
      "The learner must then confirm the outline with course_confirm point A before research continues. " +
      "Input: { brief: string } — the topic, optionally JSON with { topic, audience, depth, prerequisitesHint }.",
    inputSchema: z.object({ brief: z.string().min(1) }),
    needsApproval: false,
    timeoutMs: 8_000,
    async execute(raw) {
      const args = z.object({ brief: z.string() }).parse(raw);
      const brief = briefFromText(args.brief);
      if (!brief) return fail("Give the course a brief: a topic, or JSON with a topic and audience.");
      const slug = slugFromTopic(brief.topic) || "new-course";
      const title = titleFromTopic(brief.topic) || "New course";
      await store.getState().start(slug, title, brief);
      const after = store.getState();
      // The store catches the step's failure and records it instead of rejecting; reading the
      // unchanged snapshot here would report a course that does not exist.
      if (after.error) return fail(after.error);
      const snapshot = after.state;
      const issues = snapshot?.issues.length ?? 0;
      const parked = snapshot?.statuses.outline === "needs-human";
      if (parked) {
        return fail(
          `Started "${title}" but the outline is parked (needs-human) with ${pluralIssues(issues)}. ` +
            "Edit the outline or call course_regenerate with target \"outline\".",
        );
      }
      return ok(
        `Started "${title}" — outline generated, ${pluralIssues(issues)}. Confirm the outline to continue.`,
      );
    },
  };

  const status: ToolDefinition = {
    name: "course_status",
    description:
      "Report the course studio's current progress: the status of each step (outline, research, content, lab, checkpoint), the open issue count, and whether the learner has confirmed the outline (A) or the final preview (B). Call this before course_confirm or course_regenerate so you describe the real state.",
    inputSchema: z.object({}),
    needsApproval: false,
    timeoutMs: 8_000,
    async execute() {
      const snapshot = store.getState().state;
      if (!snapshot) return ok("No course is in progress. Start one with course_start.");
      return ok(`Course "${snapshot.title}"\n${statusText(snapshot)}`);
    },
  };

  const confirm: ToolDefinition = {
    name: "course_confirm",
    description:
      "Confirm a course milestone on the learner's behalf. point \"A\" approves the outline (required before research runs); " +
      "point \"B\" approves the full validated preview (refused while validator issues remain). Only call it after the learner has explicitly agreed.",
    inputSchema: z.object({ point: z.enum(["A", "B"]) }),
    needsApproval: true,
    timeoutMs: 8_000,
    async execute(raw, ctx) {
      const args = z.object({ point: z.string() }).parse(raw);
      const point = args.point.toUpperCase();
      if (point !== "A" && point !== "B") return fail('point must be "A" (outline) or "B" (final preview).');
      if (!(await ctx.approval.request("course_confirm", args))) return fail("Denied");
      const snapshot = store.getState().state;
      if (!snapshot) return fail("No course is in progress. Start one with course_start.");
      if (point === "A") {
        store.getState().confirmA();
        return ok("Outline confirmed. Research can run next.");
      }
      try {
        store.getState().confirmB();
        return ok("Final preview confirmed. The course is ready to install.");
      } catch (error) {
        const attached = (error as { issues?: unknown }).issues;
        if (Array.isArray(attached) && attached.length > 0) {
          return fail(`Not ready: ${pluralIssues(attached.length)} remain`);
        }
        const message = error instanceof Error ? error.message : String(error);
        const match = message.match(/(\d+)\s+validator issue/);
        return fail(`Not ready: ${pluralIssues(Number(match?.[1] ?? snapshot.issues.length))} remain`);
      }
    },
  };

  const regenerate: ToolDefinition = {
    name: "course_regenerate",
    description:
      "Regenerate one part of the course. target is either a step name (outline, research, content, lab, checkpoint) to redo that whole step, " +
      "or \"<mode>/<heading>\" such as \"plain/What to notice\" to rewrite one section of one reading mode (modes: simple, plain, standard). " +
      "Use the step's issue list to choose the target.",
    inputSchema: z.object({ target: z.string().min(1) }),
    needsApproval: true,
    timeoutMs: 8_000,
    async execute(raw, ctx) {
      const args = z.object({ target: z.string() }).parse(raw);
      const target = regenerateTargetFrom(args.target);
      if (!target) {
        return fail(
          `Unknown target "${args.target}". Use a step name (${STEP_NAMES.join(", ")}) or "<mode>/<heading>" with mode ${MODES.join(", ")}.`,
        );
      }
      if (!(await ctx.approval.request("course_regenerate", args))) return fail("Denied");
      await store.getState().regenerate(target);
      const after = store.getState();
      // Same contract as course_start: a failed rerun is recorded in `error`, never thrown.
      if (after.error) return fail(after.error);
      const snapshot = after.state;
      if (!snapshot) return fail("No course is in progress. Start one with course_start.");
      return ok(`Regenerated ${typeof target === "string" ? target : `${target.mode}/${target.sectionHeading}`}\n${statusText(snapshot)}`);
    },
  };

  return [start, status, confirm, regenerate];
}
