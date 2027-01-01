import { useState } from "react";
import type { ExplanationMode } from "@app/lib/course-validator/types";
import type { OutlineData } from "@app/course-studio/types";
import { LESSON_HEADINGS, assembleLesson } from "@app/course-studio/lesson";
import { LessonMarkdown } from "./LessonMarkdown";

const MODES: ReadonlyArray<{ id: ExplanationMode; label: string }> = [
  { id: "standard", label: "Standard" },
  { id: "plain", label: "Plain" },
  { id: "simple", label: "Simple" },
];

/**
 * One reading mode's assembled lesson beside a per-section Regenerate. A section that has not
 * been written yet renders as its bare heading, exactly as `assembleLesson` emits it.
 */
export function SectionPreview({
  sections,
  outline,
  statuses,
  onRegenerate,
}: {
  sections: Record<ExplanationMode, Record<string, string>>;
  outline: OutlineData;
  statuses: Record<string, string>;
  onRegenerate: (target: string) => void;
}) {
  const [mode, setMode] = useState<ExplanationMode>("standard");
  const markdown = assembleLesson(mode, sections[mode], outline);
  return (
    <div className="studio-sections">
      <div className="studio-sections__tabs" role="tablist" aria-label="Reading mode">
        {MODES.map((item) => (
          <button type="button" key={item.id} role="tab" aria-selected={mode === item.id} onClick={() => setMode(item.id)}>
            {item.label}
          </button>
        ))}
      </div>
      <div className="studio-sections__actions" aria-label="Regenerate a section">
        {LESSON_HEADINGS.map((heading) => (
          <button
            type="button"
            key={heading}
            className="studio-sections__regenerate"
            data-status={statuses[`${mode}/${heading}`] ?? "idle"}
            onClick={() => onRegenerate(`${mode}/${heading}`)}
          >
            Regenerate {heading}
          </button>
        ))}
      </div>
      <LessonMarkdown markdown={markdown} />
    </div>
  );
}
