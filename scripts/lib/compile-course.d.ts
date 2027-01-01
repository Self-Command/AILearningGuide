import type { CourseCardInfo, CourseCheckpoint, CoursePackage, ExplanationMode } from "../../src/lib/course-validator/types";

export interface CompileOptions {
  /** The `id` the exported module carries: `module-<order>-<slug>`. */
  id: string;
  /** The `order` a human assigns; `check-modules.mjs` requires a unique positive integer. */
  order: number;
  /** One of the seven built-in groups; a `mine` course is exported INTO a group. */
  group: string;
  icon?: string;
  accent?: string;
}

export interface CompiledCourse {
  "module.ts": string;
  "Explore.tsx": string;
  "card-info.ts": string;
  "scenes.ts": string;
  "assets.json": string;
  "lab.source.ts": string;
  "content/simple.mdx": string;
  "content/plain.mdx": string;
  "content/standard.mdx": string;
}

export function compileCourse(pkg: CoursePackage, opts: CompileOptions): CompiledCourse;
export function moduleSource(pkg: CoursePackage, opts: CompileOptions): string;
export function cardInfoSource(cardInfo: Record<string, CourseCardInfo>): string;
export function lessonSource(markdown: string, objectives: string[], terms: string[]): string;
export function checkpointSource(checkpoint: CourseCheckpoint[]): string;
export function glossarySource(glossary: CoursePackage["glossary"]): string;
