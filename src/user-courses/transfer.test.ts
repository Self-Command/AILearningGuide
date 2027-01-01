import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import type { Provenance } from "@app/course-studio/types";
import type { StoredCourse } from "./types";
import { exportCourseZip, importCourseZip, MAX_COURSE_ZIP_BYTES } from "./transfer";

const provenance: Provenance = {
  repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
  model: "test-model",
  provider: "test-provider",
  structuredRung: "schema",
  startedAt: "2027-01-02T00:00:00.000Z",
  updatedAt: "2027-01-02T00:00:00.000Z",
};

/** jsdom's Blob has no `arrayBuffer()`; a FileReader gives the bytes on every platform. */
function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** A record as `installCourse` would write it: the validator's valid package with the user identity applied. */
function storedRecord(): StoredCourse {
  const base = makePackage();
  return {
    package: {
      ...base,
      id: `user-${base.slug}`,
      group: "mine",
      order: 1000,
      source: "user",
      folder: base.slug,
    },
    installedAt: "2027-01-02T00:00:00.000Z",
    provenance,
  };
}

async function zipWith(entries: Record<string, string>): Promise<Blob> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(entries)) zip.file(name, content);
  return zip.generateAsync({ type: "blob" });
}

describe("exportCourseZip", () => {
  it("writes course.json and README.txt in a fixed order", async () => {
    const blob = await exportCourseZip(storedRecord());
    const zip = await JSZip.loadAsync(blob);
    expect(Object.keys(zip.files)).toEqual(["README.txt", "course.json"]);
    const record = JSON.parse(await zip.file("course.json")!.async("string")) as StoredCourse;
    expect(record.package.id).toBe("user-my-lab");
    expect(await zip.file("README.txt")!.async("string")).toContain("Settings → My courses");
  });

  it("is deterministic: two exports of one record are byte-identical", async () => {
    const first = await exportCourseZip(storedRecord());
    const second = await exportCourseZip(storedRecord());
    expect(await bytesOf(second)).toEqual(await bytesOf(first));
  });
});

describe("importCourseZip", () => {
  it("round-trips an exported course and validates it", async () => {
    const result = await importCourseZip(await exportCourseZip(storedRecord()));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.package.slug).toBe("my-lab");
  });

  it("rejects a zip without course.json", async () => {
    const result = await importCourseZip(await zipWith({ "README.txt": "nothing here" }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0]?.code).toBe("studio/import");
      expect(result.issues[0]?.message).toContain("course.json");
    }
  });

  it("rejects an entry that would escape the archive folder", async () => {
    const result = await importCourseZip(
      await zipWith({ "../evil.txt": "x", "course.json": JSON.stringify(storedRecord()) }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toContain("unsafe entry name");
  });

  it("rejects a course.json that is not valid JSON", async () => {
    const result = await importCourseZip(await zipWith({ "course.json": "{not json" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toContain("not valid JSON");
  });

  it("rejects a course that fails the validator, with the validator's issues", async () => {
    const record = storedRecord();
    record.package.objectives = ["only one"];
    const result = await importCourseZip(await zipWith({ "course.json": JSON.stringify(record) }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.some((issue) => issue.code.startsWith("structure/"))).toBe(true);
  });

  it("rejects a file over the size cap without reading it", async () => {
    const oversized = new Blob([new Uint8Array(1)], { type: "application/zip" });
    Object.defineProperty(oversized, "size", { value: MAX_COURSE_ZIP_BYTES + 1 });
    const result = await importCourseZip(oversized);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toContain("under 20 MB");
  });

  it("rejects a file that is not a zip", async () => {
    const result = await importCourseZip(new Blob(["not a zip"], { type: "application/zip" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toContain("not a zip archive");
  });
});
