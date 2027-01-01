/**
 * The typed surface of the course compiler. The implementation is plain ESM under `scripts/lib/`
 * so the Node CLI (`scripts/export-course.mjs`) and the app import ONE implementation — the same
 * arrangement `scripts/lib/lab-surfaces.mjs` already has.
 */
// No extension: `moduleResolution: Bundler` resolves this to the sibling `compile-course.d.ts`
// for the types, and Vite resolves it to `compile-course.mjs` at runtime — one implementation,
// typed for the app, plain ESM for the Node CLI.
export {
  compileCourse,
  moduleSource,
  cardInfoSource,
  lessonSource,
  checkpointSource,
  glossarySource,
} from "../../../scripts/lib/compile-course";
export type { CompileOptions, CompiledCourse } from "../../../scripts/lib/compile-course";
