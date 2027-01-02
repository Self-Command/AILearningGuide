import { z } from "zod";
import type { Brief } from "@app/course-studio/prompts";
import { parseRegenerateTarget, STUDIO_MODES, STUDIO_STEPS } from "@app/course-studio/regenerate-target";
import {
  isContentComplete,
  isCourseValidated,
  isSectionComplete,
  isSectionModeComplete,
} from "@app/course-studio/pipeline";
import type { StudioState } from "@app/course-studio/types";
import { LESSON_HEADINGS } from "@app/course-studio/lesson";
import type { RegenerateTarget } from "@app/store/course-studio-store";
import type { ToolDefinition, ToolResult } from "./types";

/** The slice of the studio store the tools need; the real store satisfies it, tests pass a double. */
export interface CourseStudioStoreSlice {
  getState(): {
    state: StudioState | null;
    /** Set by the store's own `catch` when its last action failed; the store never rejects. */
    error: string | null;
    start(slug: string, title: string, brief: Brief): Promise<void>;
    confirmA(): Promise<void>;
    confirmB(): void;
    generateSection(heading: string, options?: { note?: string; rewrite?: boolean }): Promise<void>;
    generateRemainingSections(): Promise<void>;
    regenerate(target: RegenerateTarget | string, options?: { note?: string }): Promise<void>;
  };
}

const STEP_NAMES = STUDIO_STEPS;
const MODES = STUDIO_MODES;

/** `how attention heads work` → `How Attention Heads Work`; stopwords are kept so the title reads naturally. */
export function titleFromTopic(topic: string): string {
  return topic
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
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
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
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
  return parseRegenerateTarget(target);
}

function pluralIssues(count: number): string {
  return `${count} issue${count === 1 ? "" : "s"}`;
}

/** One line per step, e.g. `outline: done`, in pipeline order so the model reads progress top-down. */
export function statusText(state: StudioState): string {
  const lines = STEP_NAMES.map((step) => `${step}: ${state.statuses[step]}`);
  const sections = LESSON_HEADINGS.map((heading, index) => {
    const modes = MODES.map((mode) => {
      const key = `${mode}/${heading}`;
      const progress = state.sectionProgress?.[key]?.status;
      const status = progress ?? (state.sections[mode]?.[heading] ? "done" : "pending");
      return `${mode}:${status}`;
    });
    const note = state.sectionNotes?.[heading]?.trim();
    return `  ${index + 1}. ${heading} [${modes.join(", ")}]${note ? ` note: ${note}` : ""}`;
  });
  lines.push("sections:");
  lines.push(...sections);
  lines.push(`issues: ${state.issues.length}`);
  lines.push(`confirmed A: ${state.confirmedA ? "yes" : "no"}`);
  lines.push(`confirmed B: ${isCourseValidated(state) ? "yes" : "no"}`);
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
      "REQUIRED whenever the learner asks to build, create, generate, make, or start a course (or a lesson/lab) on ANY topic, even one outside the current module: " +
      "call this tool instead of answering in text. Starts building a new course from a one-paragraph brief. " +
      "Runs the outline step (objectives, steps, glossary, prerequisites) and returns the outline's status. " +
      "The learner must then confirm the outline with course_confirm point A before research continues. " +
      "Input: { brief: string, replace?: boolean } — the topic, optionally JSON with { topic, audience, depth, prerequisitesHint }. " +
      "If a course is already in progress the call is refused unless replace is true; call course_status first and ask the learner before replacing their work.",
    inputSchema: z.object({ brief: z.string().min(1), replace: z.boolean().optional() }),
    needsApproval: false,
    timeoutMs: 5 * 60_000,
    async execute(raw) {
      const args = z.object({ brief: z.string(), replace: z.boolean().optional() }).parse(raw);
      const brief = briefFromText(args.brief);
      if (!brief) return fail("Give the course a brief: a topic, or JSON with a topic and audience.");
      const existing = store.getState().state;
      if (existing && !args.replace) {
        return fail(
          `A course is already in progress ("${existing.title}", outline ${existing.statuses.outline}). ` +
            "Nothing was started. Use course_status to describe it, or call course_start again with replace=true only after the learner agrees to discard it.",
        );
      }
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
      if (!snapshot || snapshot.statuses.outline !== "done") {
        return fail(`Outline did not complete (status: ${snapshot?.statuses.outline ?? "missing"}).`);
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
      "Confirm a course milestone on the learner's behalf. point \"A\" approves the outline and runs the research step only; " +
      "lesson content is generated separately section by section with course_generate; " +
      "point \"B\" approves the full validated preview (refused while validator issues remain). Only call it after the learner has explicitly agreed.",
    inputSchema: z.object({ point: z.enum(["A", "B"]) }),
    needsApproval: true,
    timeoutMs: 6 * 60_000,
    async execute(raw, ctx) {
      const args = z.object({ point: z.string() }).parse(raw);
      const point = args.point.toUpperCase();
      if (point !== "A" && point !== "B") return fail('point must be "A" (outline) or "B" (final preview).');
      if (!(await ctx.approval.request("course_confirm", args))) return fail("Denied");
      const snapshot = store.getState().state;
      if (!snapshot) return fail("No course is in progress. Start one with course_start.");
      if (point === "A") {
        await store.getState().confirmA();
        const after = store.getState();
        if (after.error) return fail(after.error);
        const built = after.state;
        if (!built) return fail("The course disappeared while building.");
        if (built.statuses.research !== "done") {
          return fail(
            `Outline confirmed, but research is ${built.statuses.research} with ${pluralIssues(built.issues.length)}. ` +
              "Show the learner the issues; call course_regenerate with target \"research\" after they are addressed.",
          );
        }
        return ok(
          "Outline confirmed and research is done. Lessons have NOT been generated yet. " +
            "Use course_generate for one section at a time, or with all=true only when the learner explicitly asks to generate every remaining section. " +
            `Available sections: ${LESSON_HEADINGS.map((heading, index) => `${index + 1}. ${heading}`).join("; ")}.`,
        );
      }
      try {
        store.getState().confirmB();
        const after = store.getState();
        if (after.error) return fail(after.error);
        const confirmed = after.state;
        if (!confirmed) return fail("The course disappeared while confirming.");
        if (!isCourseValidated(confirmed)) {
          return fail(`Not ready: ${pluralIssues(confirmed.issues.length || 1)} remain`);
        }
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
      "Use the step's issue list to choose the target. Optional note steers a section rewrite and is preserved as learner guidance.",
    inputSchema: z.object({ target: z.string().min(1), note: z.string().max(2_000).optional() }),
    needsApproval: true,
    timeoutMs: 20 * 60_000,
    async execute(raw, ctx) {
      const args = z.object({ target: z.string(), note: z.string().max(2_000).optional() }).parse(raw);
      const target = regenerateTargetFrom(args.target);
      if (!target) {
        return fail(
          `Unknown target "${args.target}". Use a step name (${STEP_NAMES.join(", ")}) or "<mode>/<heading>" with mode ${MODES.join(", ")}.`,
        );
      }
      if (!(await ctx.approval.request("course_regenerate", args))) return fail("Denied");
      if (args.note) await store.getState().regenerate(target, { note: args.note });
      else await store.getState().regenerate(target);
      const after = store.getState();
      // Same contract as course_start: a failed rerun is recorded in `error`, never thrown.
      if (after.error) return fail(after.error);
      const snapshot = after.state;
      if (!snapshot) return fail("No course is in progress. Start one with course_start.");
      const targetComplete = typeof target === "string"
        ? snapshot.statuses[target] === "done"
        : isSectionModeComplete(snapshot, target.mode, target.sectionHeading);
      if (!targetComplete) {
        const label = typeof target === "string" ? target : `${target.mode}/${target.sectionHeading}`;
        return fail(`Regeneration did not complete ${label}.\n${statusText(snapshot)}`);
      }
      return ok(`Regenerated ${typeof target === "string" ? target : `${target.mode}/${target.sectionHeading}`}\n${statusText(snapshot)}`);
    },
  };

  const generate: ToolDefinition = {
    name: "course_generate",
    description:
      "Generate lesson content ONLY through the Studio's per-section pipeline. Supply section as one of the exact headings listed by course_status, " +
      "with optional note guidance applied to standard, plain and simple reading modes. Missing modes of that heading are generated in order and persisted individually; " +
      "rewrite=true regenerates existing modes after explicit learner consent. Set all=true only when the learner explicitly asks to generate every remaining section; " +
      "it runs the same per-section pipeline and can take many minutes. Never claim a section exists unless this tool reports it complete.",
    inputSchema: z.object({
      section: z.string().min(1).optional(),
      note: z.string().max(2_000).optional(),
      rewrite: z.boolean().optional(),
      all: z.boolean().optional(),
    }),
    needsApproval: true,
    timeoutMs: 20 * 60_000,
    async execute(raw, ctx) {
      const args = z
        .object({
          section: z.string().min(1).optional(),
          note: z.string().max(2_000).optional(),
          rewrite: z.boolean().optional(),
          all: z.boolean().optional(),
        })
        .parse(raw);
      if (!args.all && !args.section) return fail("Specify one exact section heading, or all=true when the learner asked for the whole course.");
      if (args.all && args.section) return fail("Use either section or all=true, not both.");
      if (args.all && args.note !== undefined) return fail("Guidance notes apply to one section; pass section with note, or omit note with all=true.");
      if (args.section && !LESSON_HEADINGS.includes(args.section as (typeof LESSON_HEADINGS)[number])) {
        return fail(`Unknown section "${args.section}". Use one of: ${LESSON_HEADINGS.join("; ")}.`);
      }
      if (!(await ctx.approval.request("course_generate", args))) return fail("Denied");
      if (args.all) {
        await store.getState().generateRemainingSections();
      } else {
        await store.getState().generateSection(args.section!, { note: args.note, rewrite: args.rewrite });
      }
      const after = store.getState();
      if (after.error) return fail(after.error);
      const snapshot = after.state;
      if (!snapshot) return fail("No course is in progress. Start one with course_start.");
      const target = args.all ? "all remaining sections" : args.section!;
      const complete = args.all ? isContentComplete(snapshot) : isSectionComplete(snapshot, args.section!);
      if (!complete) {
        return fail(`Generation did not complete ${target}.\n${statusText(snapshot)}`);
      }
      return ok(`Generation pass finished for ${target}.\n${statusText(snapshot)}`);
    },
  };

  return [start, status, confirm, generate, regenerate];
}
