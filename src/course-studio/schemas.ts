import { z } from "zod";
import type { StudioStep } from "./types";

/**
 * One Zod schema per pipeline step. A schema mirrors exactly the `CoursePackage` fields its step
 * fills, so what the model returns slots straight into the studio state.
 *
 * Every object is `.strict()` so a model that invents a key fails validation instead of silently
 * carrying a field the validator never reads. `z.toJSONSchema` drops the `refine` rules (they are
 * runtime-only), which is fine: the refinements still run on every parsed value.
 */

const nonEmpty = z.string().min(1);

export const GlossaryEntrySchema = z
  .object({
    term: nonEmpty,
    definition: nonEmpty,
  })
  .strict();

export const OutlineSchema = z
  .object({
    slug: z
      .string()
      .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, "slug must be kebab-case and start with a letter"),
    title: nonEmpty,
    tagline: nonEmpty,
    objectives: z.array(nonEmpty).min(3).max(6),
    prerequisites: z.array(z.string()),
    glossary: z.array(GlossaryEntrySchema).min(6),
    steps: z.array(nonEmpty).min(3),
    stepInstructions: z.array(nonEmpty),
  })
  .strict()
  .refine((outline) => outline.stepInstructions.length === outline.steps.length, {
    message: "stepInstructions must carry one instruction per step",
    path: ["stepInstructions"],
  });

export const ReferenceSchema = z
  .object({
    authors: nonEmpty,
    title: nonEmpty,
    source: nonEmpty,
    year: z.number().int().min(1900).max(2100),
    url: z.string().url(),
    note: nonEmpty,
  })
  .strict();

export const ReferencesSchema = z
  .object({
    references: z.array(ReferenceSchema).min(7).max(15),
  })
  .strict();

/** One reading mode's body for one `##` section; the frontmatter is added by `assembleLesson`. */
export const SectionSchema = z
  .object({
    markdown: nonEmpty,
  })
  .strict();

export const GeneratedSectionSchema = SectionSchema.extend({
  markdown: z.string().trim().min(1)
    .refine((body) => !/^(?:todo|tbd|fixme|placeholder|待补充|待填写|待生成|占位符|\.\.\.|…)[.!。！]?$/i.test(body), "Write a complete section body instead of a placeholder.")
    .refine((body) => !/^\s*#{1,2}\s/m.test(body) && !/^---\s*\n/.test(body), "Omit the heading and frontmatter. Use ### for subheadings."),
});

export const CardInfoSchema = z
  .object({
    title: nonEmpty,
    summary: nonEmpty,
    whatYouSee: z.array(nonEmpty).min(2),
    howItWorks: z.array(nonEmpty).min(2),
    controls: z.array(nonEmpty).optional(),
    notice: z.array(nonEmpty).optional(),
    limits: z.array(nonEmpty).min(2),
  })
  .strict();

export const LabSchema = z
  .object({
    source: nonEmpty,
    cardInfo: z.record(z.string(), CardInfoSchema),
  })
  .strict();

/**
 * The checkpoint schema needs the outline's objective count, which is a closure value, so it is a
 * factory. Every question's `objective` index must point at a real objective; the per-question
 * rules (distinct options, no positional references) are the validator's job, not the schema's.
 */
export function checkpointSchema(objectiveCount: number) {
  return z
    .object({
      checkpoint: z
        .array(
          z
            .object({
              prompt: nonEmpty,
              options: z.array(nonEmpty).min(2),
              answer: z.number().int().min(0),
              explanation: nonEmpty,
              objective: z.number().int().min(0).optional(),
            })
            .strict(),
        )
        .min(3),
    })
    .strict()
    .superRefine((value, ctx) => {
      value.checkpoint.forEach((question, index) => {
        if (question.objective !== undefined && question.objective >= objectiveCount) {
          ctx.addIssue({
            code: "custom",
            path: ["checkpoint", index, "objective"],
            message: `question ${index + 1} tests objective ${question.objective}, but the outline has only ${objectiveCount} objectives`,
          });
        }
        if (question.answer >= question.options.length) {
          ctx.addIssue({
            code: "custom",
            path: ["checkpoint", index, "answer"],
            message: `question ${index + 1} answer must index one of its options`,
          });
        }
      });
    });
}

/** Kept as an alias so callers that do not need the closure can import a familiar name. */
export const CheckpointSchema = checkpointSchema;

/**
 * The schema a step's model reply must satisfy. `checkpoint` is the only step that needs the
 * objective count; passing it is required for that step and ignored for the others.
 */
export function schemaFor(step: StudioStep, objectiveCount = 0): z.ZodType {
  switch (step) {
    case "outline":
      return OutlineSchema;
    case "research":
      return ReferencesSchema;
    case "content":
      return SectionSchema;
    case "lab":
      return LabSchema;
    case "checkpoint":
      return checkpointSchema(objectiveCount);
  }
}

/**
 * The JSON Schema for a step, for the `none` rung's prompt (the model is shown the shape it must
 * produce). Refinements are runtime-only and do not appear here.
 */
export function jsonSchemaFor(step: StudioStep, objectiveCount = 0): Record<string, unknown> {
  return z.toJSONSchema(schemaFor(step, objectiveCount)) as Record<string, unknown>;
}
