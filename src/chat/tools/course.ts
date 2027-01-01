import { z } from "zod";
import type { ExplanationMode, ModuleState } from "@app/module-sdk";
import type { SearchFocus, SearchHit } from "@app/search/types";
import type { ToolContext, ToolDefinition, ToolResult } from "./types";

/** A lab as the course tools see it: enough to name it and to clamp a step. */
export interface CourseToolModule {
  id: string;
  slug: string;
  title: string;
  steps: string[];
}

/** The slice of the app store the course tools act on, injected so the file stays unit-testable. */
export interface CourseToolStore {
  openModule(id: string): void;
  setCurrentStep(id: string, step: number): void;
  setSearchFocus(focus: SearchFocus): void;
  activeModuleId: string | null;
  mode: ExplanationMode;
  moduleStates: Record<string, ModuleState>;
  progress: Record<string, { currentStep: number }>;
}

export interface CourseToolDeps {
  search(query: string, limit: number): Promise<SearchHit[]>;
  store: CourseToolStore;
  modulesById: Map<string, CourseToolModule>;
  modulesBySlug: Map<string, CourseToolModule>;
}

const SEARCH_DEFAULT_LIMIT = 5;
const SEARCH_MAX_LIMIT = 10;

const searchSchema = z.object({
  query: z.string().trim().min(1),
  limit: z.number().int().optional(),
});

const openSchema = z.object({
  moduleIdOrSlug: z.string().trim().min(1),
  step: z.number().int().optional(),
  section: z.string().trim().min(1).optional(),
});

const stateSchema = z.object({});

/**
 * The three tools that let the guide look around the course: search every lesson, open a lab, and
 * read the lab the learner is in. `search_course` is always offered; the registry gates the other
 * two on a lab being in scope. Everything the tools touch is injected, so no app runtime import
 * is needed here and the file is unit-testable with fakes.
 */
export function createCourseTools(deps: CourseToolDeps): ToolDefinition[] {
  return [
    {
      name: "search_course",
      description:
        "Search every lesson, glossary term and checkpoint in this guide. Returns matching sections with a link to the lab. Use it before answering from memory.",
      inputSchema: searchSchema,
      needsApproval: false,
      timeoutMs: 8_000,
      async execute(args): Promise<ToolResult> {
        const parsed = searchSchema.safeParse(args);
        if (!parsed.success) return { text: "Invalid arguments for search_course.", isError: true };
        const limit = Math.min(SEARCH_MAX_LIMIT, Math.max(1, parsed.data.limit ?? SEARCH_DEFAULT_LIMIT));
        const hits = await deps.search(parsed.data.query, limit);
        if (hits.length === 0) return { text: `No lesson matched "${parsed.data.query}".`, isError: false, sources: [] };

        const text = hits
          .map((hit) => `• ${hit.title}${hit.subtitle ? ` — ${hit.subtitle}` : ""}\n  ${hit.snippet}`)
          .join("\n");
        const sources = hits.flatMap((hit) =>
          hit.moduleSlug ? [{ url: `#/${hit.moduleSlug}`, title: hit.moduleTitle ?? hit.title }] : [],
        );
        return { text, isError: false, sources };
      },
    },
    {
      name: "open_module",
      description:
        "Open a lab for the learner, optionally at a step or a lesson section. Asks the learner before changing what they are looking at.",
      inputSchema: openSchema,
      needsApproval: true,
      timeoutMs: 8_000,
      async execute(args, ctx): Promise<ToolResult> {
        const parsed = openSchema.safeParse(args);
        if (!parsed.success) return { text: "Invalid arguments for open_module.", isError: true };
        const { moduleIdOrSlug, step, section } = parsed.data;
        const module = deps.modulesById.get(moduleIdOrSlug) ?? deps.modulesBySlug.get(moduleIdOrSlug);
        if (!module) return { text: `No lab named "${moduleIdOrSlug}".`, isError: true };
        if (!(await ctx.approval.request("open_module", args))) return { text: "Denied", isError: true };

        deps.store.openModule(module.id);
        let text = `Opened ${module.title}`;
        if (step !== undefined) {
          const clamped = Math.min(Math.max(0, step), module.steps.length - 1);
          deps.store.setCurrentStep(module.id, clamped);
          text = `Opened ${module.title} at step ${clamped + 1}`;
        }
        if (section) {
          deps.store.setSearchFocus({ kind: "learn", moduleId: module.id, mode: deps.store.mode, section });
        }
        return { text, isError: false };
      },
    },
    {
      name: "get_current_lab_state",
      description: "Read which lab the learner has open, the step they are on, and the lab's current settings.",
      inputSchema: stateSchema,
      needsApproval: false,
      timeoutMs: 8_000,
      async execute(args): Promise<ToolResult> {
        const parsed = stateSchema.safeParse(args);
        if (!parsed.success) return { text: "Invalid arguments for get_current_lab_state.", isError: true };
        const id = deps.store.activeModuleId;
        if (!id) return { text: "No lab is open", isError: true };
        const module = deps.modulesById.get(id);
        if (!module) return { text: "No lab is open", isError: true };

        const step = deps.store.progress[id]?.currentStep ?? 0;
        const stepName = module.steps[step] ?? module.steps[0] ?? "";
        const lines = [`Lab: ${module.title}`, `Step ${step + 1}: ${stepName}`.trimEnd()];
        const state = deps.store.moduleStates[id];
        if (state && Object.keys(state).length > 0) lines.push(`State: ${JSON.stringify(state)}`);
        return { text: lines.join("\n"), isError: false };
      },
    },
  ];
}
