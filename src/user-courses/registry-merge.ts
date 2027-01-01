import { userCourseRepository } from "@app/platform";
import type { StoredCourse } from "./types";

/**
 * STARTUP HYDRATION (Stage 5C, Task 3). Task 2 of this stage replaces this file with the full
 * registry merge (`userCourseModules`, `toRegisteredModule`, `refreshModules`); this module
 * exists so `main.tsx` can wire the hydrate-before-render order before that lands.
 *
 * The cache is deliberately module-level: the registry reads it synchronously when the module
 * registry is first evaluated, which happens after `bootstrapApp` has awaited this function.
 */
let cache: StoredCourse[] = [];

/** Every installed course, as loaded at startup. Empty until `hydrateUserCourses` resolves. */
export function userCourses(): readonly StoredCourse[] {
  return cache;
}

/**
 * Load every installed course from the platform repository. Never throws: a private-mode
 * browser or a corrupt store leaves the cache empty and the app starts with the built-in labs.
 */
export async function hydrateUserCourses(): Promise<void> {
  try {
    cache = await userCourseRepository().list();
  } catch (error) {
    cache = [];
    console.warn("User courses could not be read; starting with the built-in labs only.", error);
  }
}
