/**
 * The `SharedWorker` shell around `createSupervisor`.
 *
 * Every `CoursewareFrame` on the page connects its own port. The host relays the
 * wrapper's heartbeat as a `beat` message and receives `stall` messages for its own
 * frame. Stalls are posted to every connected port; each host ignores stalls whose
 * `frameId` is not its own.
 *
 * The supervisor logic lives in `supervisor.core.ts` so it can be tested without a
 * worker. This file only wires the port and the timer.
 */
import { createSupervisor, type SupervisorMessage } from "./supervisor.core";

const ports = new Set<MessagePort>();

const supervisor = createSupervisor((message) => {
  for (const port of ports) port.postMessage(message);
});

function onMessage(event: MessageEvent<SupervisorMessage>) {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "connect") supervisor.connect(data.frameId);
  else if (data.type === "beat") supervisor.beat(data.frameId);
  else if (data.type === "disconnect") supervisor.disconnect(data.frameId);
}

// `SharedWorkerGlobalScope.onconnect` — typed loosely because the DOM lib types the
// scope differently across TS versions; the runtime shape is a port with start().
const scope = globalThis as unknown as { onconnect: (event: { ports: MessagePort[] }) => void };
scope.onconnect = (event) => {
  for (const port of event.ports) {
    ports.add(port);
    port.onmessage = onMessage;
    port.start();
  }
};

setInterval(() => supervisor.tick(), 1_000);
