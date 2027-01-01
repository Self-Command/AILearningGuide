/**
 * Stall supervision for the courseware sandbox, kept off the main thread.
 *
 * The in-page watchdog in `CoursewareFrame` counts missed heartbeats on the host's
 * own timer. That works in Chromium, where the wrapper and the courseware share a
 * renderer process and a hung courseware freezes the wrapper's heartbeat too. It
 * fails in Firefox when the host's main thread is itself busy: the watchdog that
 * would notice the stall is on the frozen thread. A `SharedWorker` runs on its own
 * thread, so it keeps ticking while the page is blocked and can ask the host to
 * rebuild the frame.
 *
 * This module is the pure half — no `SharedWorker`, no DOM — so its logic can be
 * pinned with a fake clock in Node. `supervisor.worker.ts` is the thin shell.
 */

export const SUPERVISOR_STALL_MS = 3_000;

export type SupervisorMessage =
  | { type: "connect"; frameId: string }
  | { type: "beat"; frameId: string }
  | { type: "disconnect"; frameId: string }
  | { type: "stall"; frameId: string };

export interface Supervisor {
  connect(frameId: string): void;
  beat(frameId: string): void;
  disconnect(frameId: string): void;
  /** Post a `stall` for every connected frame silent for longer than `SUPERVISOR_STALL_MS`, once per gap. */
  tick(): void;
}

interface FrameState {
  lastBeat: number;
  /** Set once a stall has been posted for the current silent gap, so a gap reports once, not per tick. */
  reported: boolean;
}

/**
 * Builds the supervisor. `post` receives every `stall`; `now` is injectable so tests
 * drive the clock instead of waiting.
 */
export function createSupervisor(
  post: (message: SupervisorMessage) => void,
  now: () => number = Date.now,
  stallMs: number = SUPERVISOR_STALL_MS,
): Supervisor {
  const frames = new Map<string, FrameState>();

  return {
    connect(frameId) {
      // A reconnect (after the host rebuilt the frame) re-arms reporting from now.
      frames.set(frameId, { lastBeat: now(), reported: false });
    },
    beat(frameId) {
      // A beat from an unknown frame is ignored: only connected frames are supervised.
      const frame = frames.get(frameId);
      if (!frame) return;
      frame.lastBeat = now();
      frame.reported = false;
    },
    disconnect(frameId) {
      frames.delete(frameId);
    },
    tick() {
      const time = now();
      for (const [frameId, frame] of frames) {
        if (frame.reported || time - frame.lastBeat <= stallMs) continue;
        frame.reported = true;
        post({ type: "stall", frameId });
      }
    },
  };
}
