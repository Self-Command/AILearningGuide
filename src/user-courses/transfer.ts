import JSZip from "jszip";
import type { CoursePackage, Issue } from "@app/lib/course-validator";
import { validateCourse } from "@app/lib/course-validator";
import type { StudioIssue } from "@app/course-studio/types";
import type { StoredCourse } from "./types";

/** A course zip is two small text files; anything larger is not one of ours. */
export const MAX_COURSE_ZIP_BYTES = 20 * 1024 * 1024;

const COURSE_ENTRY = "course.json";
const README_ENTRY = "README.txt";
const README_TEXT =
  "Import this file from Settings → My courses. Built with Discover AI's course studio.\n";
/** jszip stamps each entry with the current time unless told otherwise; a fixed date keeps exports comparable. */
const FIXED_ENTRY_DATE = new Date("2027-01-01T00:00:00.000Z");

export type TransferIssues = Array<Issue | StudioIssue>;

export type ImportResult =
  | { ok: true; package: CoursePackage }
  | { ok: false; issues: TransferIssues };

function importIssue(message: string): StudioIssue {
  return { code: "studio/import", path: COURSE_ENTRY, message };
}

/**
 * Writes a course as a zip holding the stored record and a short readme. Entry order is fixed so
 * two exports of the same course produce byte-identical archives.
 */
export async function exportCourseZip(stored: StoredCourse): Promise<Blob> {
  const zip = new JSZip();
  zip.file(README_ENTRY, README_TEXT, { date: FIXED_ENTRY_DATE });
  zip.file(COURSE_ENTRY, JSON.stringify(stored, null, 2), { date: FIXED_ENTRY_DATE });
  return zip.generateAsync({ type: "blob", compression: "DEFLATE" });
}

/**
 * An entry name that could escape the archive's folder if it were ever extracted: a parent
 * segment, a rooted path, or a Windows-style separator that some extractors normalise.
 */
function isUnsafeEntryName(name: string): boolean {
  if (name.includes("\\")) return true;
  if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) return true;
  return name.split("/").some((segment) => segment === "..");
}

/**
 * Reads a course zip in memory and validates its course; nothing is written and nothing is
 * extracted to disk. The caller installs the returned package through `installCourse`, which
 * applies the id, order and slug rules — this function only decides whether the archive holds
 * a course the validator would accept.
 */
export async function importCourseZip(file: Blob): Promise<ImportResult> {
  if (file.size > MAX_COURSE_ZIP_BYTES) {
    return {
      ok: false,
      issues: [
        importIssue(
          `This file is ${Math.round(file.size / (1024 * 1024))} MB; a course zip is under ${MAX_COURSE_ZIP_BYTES / (1024 * 1024)} MB.`,
        ),
      ],
    };
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch (error) {
    return { ok: false, issues: [importIssue(`This file is not a zip archive: ${String(error)}`)] };
  }

  const names = Object.keys(zip.files);
  const unsafe = names.find(isUnsafeEntryName);
  if (unsafe !== undefined) {
    return { ok: false, issues: [importIssue(`The archive contains an unsafe entry name: "${unsafe}".`)] };
  }

  const entry = zip.file(COURSE_ENTRY);
  if (!entry) {
    return { ok: false, issues: [importIssue(`The archive has no ${COURSE_ENTRY} entry.`)] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await entry.async("string"));
  } catch (error) {
    return { ok: false, issues: [importIssue(`${COURSE_ENTRY} is not valid JSON: ${String(error)}`)] };
  }

  const record = parsed as Partial<StoredCourse> | null;
  if (!record || typeof record !== "object" || !record.package) {
    return {
      ok: false,
      issues: [importIssue(`${COURSE_ENTRY} does not hold a course record with a "package".`)],
    };
  }

  const issues = validateCourse(record.package);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, package: record.package };
}
