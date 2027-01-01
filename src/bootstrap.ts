/**
 * Startup order for the whole app.
 *
 * Installed user courses are merged into the module registry BEFORE anything renders, because
 * the registry's `modules` array is read by the sidebar, the learning map and the router at
 * module scope. Hydration reads the platform repository (IndexedDB or the app data directory),
 * so it is asynchronous; the render waits for it.
 *
 * A hydration failure must never keep the app from starting. A learner in a private-mode
 * browser, or with a corrupt course file, gets the 62 built-in labs and no user courses — the
 * registry merge treats an empty list as "nothing to add".
 */
export async function bootstrapApp(render: () => void, hydrate: () => Promise<void>): Promise<void> {
  try {
    await hydrate();
  } catch (error) {
    // The registry merges whatever hydrated (nothing, on failure); the app still starts.
    console.warn("User courses could not be loaded; starting with the built-in labs only.", error);
  }
  render();
}
