import type { CoursePackage } from "../../src/lib/course-validator/types";
import type { CompileOptions } from "./compile-course";

export const MODULE_FILES: readonly string[];
export function nextSteps(pkg: CoursePackage, opts: CompileOptions): string;
export function exportZip(files: Record<string, string>, readme: string, type?: "nodebuffer"): Promise<Buffer>;
export function exportZip(files: Record<string, string>, readme: string, type: "blob"): Promise<Blob>;
