import type { CoursePackage } from "@app/lib/course-validator";
import type { Provenance } from "@app/course-studio/types";

/**
 * A course the learner built in the studio, validated, and installed on this device.
 *
 * Everything a user course needs lives inside `package` as data (the lesson as markdown, the
 * lab as source text): nothing here is executed when the course is listed or read.
 */
export interface StoredCourse {
  package: CoursePackage;
  /** ISO-8601, set once at install. */
  installedAt: string;
  /** Which model built it and how, so Settings can show where a course came from. */
  provenance: Provenance;
}

/**
 * Where installed courses live. Web keeps them in IndexedDB; the desktop app writes one
 * `course.json` per course under the app data directory. Both implementations satisfy this
 * one contract, so the install/uninstall logic never learns which platform it is on.
 */
export interface UserCourseRepository {
  /** Every installed course, in no particular order. */
  list(): Promise<StoredCourse[]>;
  read(id: string): Promise<StoredCourse | null>;
  write(record: StoredCourse): Promise<void>;
  delete(id: string): Promise<void>;
}
