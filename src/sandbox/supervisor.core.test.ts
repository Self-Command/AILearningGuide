import { describe, expect, it } from "vitest";
import { createSupervisor, SUPERVISOR_STALL_MS, type SupervisorMessage } from "./supervisor.core";

function harness() {
  const posted: SupervisorMessage[] = [];
  let clock = 10_000;
  const supervisor = createSupervisor((message) => posted.push(message), () => clock);
  return {
    posted,
    supervisor,
    advance: (ms: number) => {
      clock += ms;
    },
    stalls: () => posted.filter((message) => message.type === "stall"),
  };
}

describe("supervisor core", () => {
  it("never reports a stall while beats keep arriving", () => {
    const h = harness();
    h.supervisor.connect("frame-a");
    h.supervisor.beat("frame-a");
    for (let i = 0; i < 20; i += 1) {
      h.advance(1_000);
      h.supervisor.beat("frame-a");
      h.supervisor.tick();
    }
    expect(h.stalls()).toEqual([]);
  });

  it("reports a stall exactly once per silent gap, not on every tick", () => {
    const h = harness();
    h.supervisor.connect("frame-a");
    h.supervisor.beat("frame-a");
    h.advance(SUPERVISOR_STALL_MS + 1);
    h.supervisor.tick();
    h.supervisor.tick();
    h.advance(5_000);
    h.supervisor.tick();
    expect(h.stalls()).toEqual([{ type: "stall", frameId: "frame-a" }]);
  });

  it("does not report a frame that has never connected, and stops after disconnect", () => {
    const h = harness();
    h.supervisor.beat("ghost");
    h.advance(SUPERVISOR_STALL_MS + 1);
    h.supervisor.tick();
    expect(h.stalls()).toEqual([]);

    h.supervisor.connect("frame-a");
    h.supervisor.beat("frame-a");
    h.supervisor.disconnect("frame-a");
    h.advance(SUPERVISOR_STALL_MS + 1);
    h.supervisor.tick();
    expect(h.stalls()).toEqual([]);
  });

  it("re-arms reporting after a late beat follows a stall", () => {
    const h = harness();
    h.supervisor.connect("frame-a");
    h.supervisor.beat("frame-a");
    h.advance(SUPERVISOR_STALL_MS + 1);
    h.supervisor.tick();
    expect(h.stalls()).toHaveLength(1);

    h.supervisor.beat("frame-a");
    h.advance(SUPERVISOR_STALL_MS + 1);
    h.supervisor.tick();
    expect(h.stalls()).toHaveLength(2);
  });

  it("tracks frames independently and ignores duplicate connects", () => {
    const h = harness();
    h.supervisor.connect("frame-a");
    h.supervisor.connect("frame-a");
    h.supervisor.connect("frame-b");
    h.supervisor.beat("frame-a");
    h.supervisor.beat("frame-b");
    h.advance(SUPERVISOR_STALL_MS + 1);
    // Only frame-b goes silent after this point; frame-a keeps beating.
    h.supervisor.beat("frame-a");
    h.supervisor.tick();
    expect(h.stalls()).toEqual([{ type: "stall", frameId: "frame-b" }]);
  });
});
