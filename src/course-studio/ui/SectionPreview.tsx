import { useId, useRef, useState } from "react";
import type { ExplanationMode } from "@app/lib/course-validator/types";
import { isSectionModeComplete } from "@app/course-studio/pipeline";
import type { StudioState } from "@app/course-studio/types";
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
  state,
  busy,
  onRegenerate,
}: {
  state: StudioState;
  busy: boolean;
  onRegenerate: (target: string) => void;
}) {
  const [mode, setMode] = useState<ExplanationMode>("standard");
  const panelId = useId();
  const tabRefs = useRef<Partial<Record<ExplanationMode, HTMLButtonElement | null>>>({});
  const markdown = state.outline ? assembleLesson(mode, state.sections[mode], state.outline) : "";

  const moveTab = (current: ExplanationMode, direction: -1 | 1) => {
    const index = MODES.findIndex((item) => item.id === current);
    const next = MODES[(index + direction + MODES.length) % MODES.length].id;
    setMode(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="studio-sections" aria-busy={busy}>
      <div className="studio-sections__tabs" role="tablist" aria-label="Reading mode">
        {MODES.map((item) => (
          <button
            type="button"
            key={item.id}
            ref={(node) => {
              tabRefs.current[item.id] = node;
            }}
            id={`${panelId}-tab-${item.id}`}
            role="tab"
            aria-selected={mode === item.id}
            aria-controls={panelId}
            tabIndex={mode === item.id ? 0 : -1}
            onClick={() => setMode(item.id)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                moveTab(item.id, 1);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                moveTab(item.id, -1);
              } else if (event.key === "Home") {
                event.preventDefault();
                setMode(MODES[0].id);
                tabRefs.current[MODES[0].id]?.focus();
              } else if (event.key === "End") {
                event.preventDefault();
                const last = MODES[MODES.length - 1].id;
                setMode(last);
                tabRefs.current[last]?.focus();
              }
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="studio-sections__actions" role="group" aria-label="Regenerate a section">
        {LESSON_HEADINGS.map((heading) => {
          const key = `${mode}/${heading}`;
          const rawStatus = state.sectionProgress?.[key]?.status;
          const complete = isSectionModeComplete(state, mode, heading);
          const hasText = Boolean(state.sections[mode]?.[heading]?.trim());
          const status = complete
            ? "done"
            : rawStatus === "running"
              ? "running"
              : rawStatus === "needs-human" || rawStatus === "error"
                ? rawStatus
                : hasText
                  ? "incomplete"
                  : "idle";
          const statusLabel =
            status === "done"
              ? "complete"
              : status === "running"
                ? "generating"
                : status === "needs-human" || status === "error"
                  ? "needs attention"
                  : status === "incomplete"
                    ? "incomplete draft"
                    : "not generated";
          return (
            <button
              type="button"
              key={heading}
              className="studio-sections__regenerate"
              data-status={status}
              data-complete={complete}
              aria-busy={status === "running" || undefined}
              disabled={busy}
              title={`${heading} (${MODES.find((item) => item.id === mode)?.label}): ${statusLabel}`}
              onClick={() => onRegenerate(key)}
            >
              Regenerate {heading}
              <span className="sr-only">
                , {MODES.find((item) => item.id === mode)?.label}: {statusLabel}
              </span>
            </button>
          );
        })}
      </div>
      <div id={panelId} role="tabpanel" aria-labelledby={`${panelId}-tab-${mode}`} tabIndex={0}>
        <LessonMarkdown markdown={markdown} />
      </div>
    </div>
  );
}
