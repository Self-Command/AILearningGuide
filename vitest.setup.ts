/**
 * jsdom's realm has its own `Uint8Array`; Node's `TextEncoder` returns Node's. esbuild-wasm
 * checks `new TextEncoder().encode("") instanceof Uint8Array` when its module loads and
 * throws if it is false, which happens under Vitest's jsdom environment before any test's
 * `beforeAll` can run. Swapping the global constructor for Node's makes the check pass for the
 * whole worker; tests that need the jsdom one restore it themselves.
 */
const nodeUint8Array = Object.getPrototypeOf(new TextEncoder().encode("")).constructor;
Object.defineProperty(globalThis, "Uint8Array", {
  value: nodeUint8Array,
  writable: true,
  configurable: true,
});
