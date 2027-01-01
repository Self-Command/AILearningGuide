/**
 * Compatibility surface: the local-model types now live in `src/platform/local-runtime.ts`
 * and the platform gate lives in `src/platform/detect.ts`. This module keeps every name the
 * app already imports so `App.tsx`, `Onboarding.tsx` and `local-ai.test.ts` compile unchanged.
 */
import { localRuntime } from "@app/platform";
export type {
  LocalAiProgress,
  LocalAiState,
  LocalAiStatus,
  LocalChatChunk,
  LocalChatRequest,
} from "@app/platform";

export const localAiAvailable = () => localRuntime().desktop;

/**
 * Reads the local model status. Only meaningful on the desktop (callers gate on
 * `localAiAvailable()`); the runtime answers `null` on the Web, which would mean a caller
 * skipped that gate, so it is surfaced as an error rather than propagated as a null.
 */
export async function getLocalAiStatus(): Promise<import("@app/platform").LocalAiStatus> {
  const status = await localRuntime().localAiStatus();
  if (!status) throw new Error("Local model status is only available in the desktop app.");
  return status;
}

/**
 * Binary units: the divisors are powers of 1024, so the labels are GiB, MiB and
 * KiB. (They used to read GB, which is 1,000,000,000 bytes and a different number.)
 */
export function formatBytes(bytes: number) {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(2)} GiB`;
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MiB`;
  if (bytes >= 1_024) return `${(bytes / 1_024).toFixed(1)} KiB`;
  return `${bytes} B`;
}
