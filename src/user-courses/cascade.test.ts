import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@app/store/app-store";
import type { ChatThread } from "@app/chat/types";
import type { StoredCourse } from "./types";
import { cascadeUserCourse } from "./cascade";

const course = (id: string): StoredCourse =>
  ({
    package: { id, slug: id.replace(/^user-/, ""), title: id, group: "mine", order: 1000 },
    installedAt: "2027-01-02T00:00:00.000Z",
    provenance: { model: "m", provider: "p", structuredRung: "schema", startedAt: "", updatedAt: "", repairRounds: {} },
  }) as unknown as StoredCourse;

const thread = (id: string, moduleId: string | null): ChatThread =>
  ({ id, title: id, moduleId, createdAt: "", updatedAt: "", backend: "openai" }) as ChatThread;

describe("cascadeUserCourse", () => {
  beforeEach(() => {
    useAppStore.setState({
      progress: {
        "user-a": { visited: true, completed: false, checkpointResults: [], currentStep: 1, updatedAt: "" },
        "module-08-attention": { visited: true, completed: true, checkpointResults: [], currentStep: 2, updatedAt: "" },
      },
      bookmarks: [
        { id: "b1", moduleId: "user-a", mode: "plain", section: "What it is", parent: "What it is", createdAt: "" },
        { id: "b2", moduleId: "module-08-attention", mode: "plain", section: "What it is", parent: "What it is", createdAt: "" },
      ],
      readingPositions: { "user-a": { mode: "plain", section: "What it is", parent: "What it is", updatedAt: "" } },
      moduleStates: { "user-a": { x: 1 }, "module-08-attention": { y: 2 } },
    });
  });

  it("removes the course's progress, bookmarks, reading position and state together", async () => {
    await cascadeUserCourse("user-a", { chat: { listThreads: async () => [], deleteThread: async () => undefined } });
    const next = useAppStore.getState();
    expect(next.progress["user-a"]).toBeUndefined();
    expect(next.progress["module-08-attention"]).toBeDefined();
    expect(next.bookmarks.map((bookmark) => bookmark.moduleId)).toEqual(["module-08-attention"]);
    expect(next.readingPositions["user-a"]).toBeUndefined();
    expect(next.moduleStates["user-a"]).toBeUndefined();
    expect(next.moduleStates["module-08-attention"]).toEqual({ y: 2 });
    // Every slice is purged in the same store write, so a reader never observes a half-removed course.
    expect(
      ["user-a"].every(
        (id) =>
          !(id in next.progress) &&
          !next.bookmarks.some((bookmark) => bookmark.moduleId === id) &&
          !(id in next.readingPositions) &&
          !(id in next.moduleStates),
      ),
    ).toBe(true);
  });

  it("deletes the course's chat threads and leaves other threads alone", async () => {
    const deleteThread = vi.fn(async (_id: string) => undefined);
    await cascadeUserCourse("user-a", {
      chat: {
        listThreads: async () => [thread("t1", "user-a"), thread("t2", "module-08-attention"), thread("t3", "user-a")],
        deleteThread,
      },
    });
    expect(deleteThread.mock.calls.map(([id]) => id)).toEqual(["t1", "t3"]);
  });
});
