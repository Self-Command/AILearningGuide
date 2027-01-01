import type {
  LabScene,
  MdxModule,
  ModuleCardInfo,
  ModuleDefinition,
  ModuleGroupId,
} from "@app/module-sdk";

const moduleFiles = import.meta.glob<{ default: ModuleDefinition }>("./*/module.ts", {
  eager: true,
});

const contentFiles = import.meta.glob<MdxModule>("./*/content/*.mdx", {
  eager: true,
});

const cardInfoFiles = import.meta.glob<{ default: ModuleCardInfo }>("./*/card-info.ts", {
  eager: true,
});

const sceneFiles = import.meta.glob<{ default: LabScene[] }>("./*/scenes.ts", {
  eager: true,
});

export interface RegisteredModule extends ModuleDefinition {
  content: {
    simple: MdxModule["default"];
    plain: MdxModule["default"];
    standard: MdxModule["default"];
  };
  /** Per-surface explanations, keyed by `LabSurface` label. */
  cardInfo: ModuleCardInfo;
  /** Lab setups the lesson's sections can open; empty for a module without a scenes.ts. */
  scenes: LabScene[];
}

/**
 * The 62 built-in labs, discovered at build time. Everything below that validates uniqueness and
 * content runs on THIS array alone, so an installed user course can never make a built-in fail
 * to load (Invariant A). User courses join afterwards, in `mergeModules`.
 */
const builtInModules: RegisteredModule[] = Object.values(moduleFiles)
  .map(({ default: definition }) => {
    const standard = contentFiles[`./${definition.slug}/content/standard.mdx`]?.default;
    const plain = contentFiles[`./${definition.slug}/content/plain.mdx`]?.default;
    const simple = contentFiles[`./${definition.slug}/content/simple.mdx`]?.default;

    if (!standard || !plain || !simple) {
      throw new Error(`Module "${definition.slug}" is missing simple.mdx, plain.mdx or standard.mdx.`);
    }
    if (
      definition.steps.length === 0 ||
      definition.stepInstructions.length !== definition.steps.length ||
      definition.stepInstructions.some((instruction) => !instruction.trim())
    ) {
      throw new Error(
        `Module "${definition.slug}" must provide one non-empty instruction for every step.`,
      );
    }

    return {
      ...definition,
      content: { simple, plain, standard },
      cardInfo: cardInfoFiles[`./${definition.slug}/card-info.ts`]?.default ?? {},
      scenes: sceneFiles[`./${definition.slug}/scenes.ts`]?.default ?? [],
    };
  })
  .sort((a, b) => a.order - b.order);

/**
 * Every lab the app shows: the built-ins plus the user's installed courses, in `order` order.
 *
 * This is a `let` on purpose. ESM named imports are live bindings, so `refreshModules()` can
 * reassign it after an install or uninstall and every consumer (`Sidebar`, `HomeScreen`,
 * `LearnPanel`, `App`, the stores) reads the new array on its next access. The two consumers
 * that memoise on it (`ConnectionsScreen`, on `modulesVersion`) are keyed on the version counter.
 */
export let modules: RegisteredModule[] = builtInModules;

/** Bumped every time `modules` is reassigned, so memoised consumers can re-derive their work. */
export let modulesVersion = 0;

/**
 * The user-course source registers itself here after the registry has evaluated, so the two
 * modules never import each other at module-evaluation time. Until then `userCourseModules()`
 * returns `[]` and the registry holds the built-ins alone.
 */
let userCourseSource: () => RegisteredModule[] = () => [];

/** Called once by `src/user-courses/registry-merge.tsx` when it loads. */
export function setUserCourseSource(source: () => RegisteredModule[]): void {
  userCourseSource = source;
  // The source registers itself AFTER this module has fully evaluated (it imports us, so it is
  // our dependency and runs second). Merging here is the first moment user courses can exist.
  refreshModules();
}

function userCourseModules(): RegisteredModule[] {
  return userCourseSource();
}

export let modulesById = new Map(modules.map((module) => [module.id, module]));
/** Every lab by its slug, and by any slug it used to have, so old links keep working. */
export let modulesBySlug = new Map(
  modules.flatMap((module) => [module.slug, ...(module.formerSlugs ?? [])].map((slug) => [slug, module] as const)),
);

function mergeModules(builtIns: RegisteredModule[], userCourses: RegisteredModule[]): RegisteredModule[] {
  return [...builtIns, ...userCourses].sort((a, b) => a.order - b.order);
}

/**
 * Re-merges the registry from the current user-course cache. Called at startup by
 * `hydrateUserCourses` and after every install or uninstall.
 */
export function refreshModules(): void {
  modules = mergeModules(builtInModules, userCourseModules());
  modulesById = new Map(modules.map((module) => [module.id, module]));
  modulesBySlug = new Map(
    modules.flatMap((module) => [module.slug, ...(module.formerSlugs ?? [])].map((slug) => [slug, module] as const)),
  );
  modulesVersion += 1;
  assertMergedUniqueness();
}

/**
 * A safety net: `installCourse` already rejects a colliding id or slug, so this can only fire if
 * a course was written to the store by something other than the installer. It throws at the
 * merge point so a corrupt store is loud rather than silently showing two labs with one id.
 */
function assertMergedUniqueness(): void {
  const orders = modules.map((module) => module.order);
  const ids = modules.map((module) => module.id);
  if (new Set(orders).size !== orders.length || new Set(ids).size !== ids.length) {
    throw new Error("An installed course collides with a built-in id or order; remove it and restart.");
  }
}

export function modulesInGroup(group: ModuleGroupId) {
  return modules.filter((module) => module.group === group);
}

const orders = builtInModules.map((module) => module.order);
const ids = builtInModules.map((module) => module.id);

if (new Set(orders).size !== orders.length || new Set(ids).size !== ids.length) {
  throw new Error("Module IDs and order values must be unique.");
}

if (modulesBySlug.size !== modules.reduce((count, module) => count + 1 + (module.formerSlugs?.length ?? 0), 0)) {
  throw new Error("A module slug or former slug is used twice.");
}
