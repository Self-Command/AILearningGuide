import { LESSON_HEADINGS } from "@app/course-studio/lesson";
import { isSectionComplete, isSectionModeComplete } from "@app/course-studio/pipeline";
import type { StudioState } from "@app/course-studio/types";
import type { ExplanationMode } from "@app/lib/course-validator/types";

const MODES: ReadonlyArray<{ id: ExplanationMode; label: string }> = [
  { id: "standard", label: "Standard" },
  { id: "plain", label: "Plain" },
  { id: "simple", label: "Simple" },
];

interface SectionGeneratorProps {
  state: StudioState;
  busy: boolean;
  onGenerate: (heading: string, options?: { note?: string; rewrite?: boolean }) => void;
  onGenerateAll: () => void;
  onFinish: () => void;
  onNoteChange: (heading: string, note: string) => void;
}

export function SectionGenerator({ state, busy, onGenerate, onGenerateAll, onFinish, onNoteChange }: SectionGeneratorProps) {
  const canGenerate = state.confirmedA && state.statuses.research === "done";
  const completeCount = LESSON_HEADINGS.filter((heading) => isSectionComplete(state, heading)).length;
  const checkpointFailed = state.statuses.checkpoint === "error" || state.statuses.checkpoint === "needs-human";
  const showFinish =
    completeCount === LESSON_HEADINGS.length && state.statuses.checkpoint !== "done" && !state.confirmedB;

  return (
    <section className="studio-generator" aria-label="Lesson section generation">
      <div className="studio-generator__heading">
        <div>
          <strong>Generate one lesson section at a time</strong>
          <p>Each section is written, verified and saved in all three reading modes before moving on.</p>
        </div>
        <span className="studio-generator__count" aria-label="Completed lesson sections">
          {completeCount}/{LESSON_HEADINGS.length}
        </span>
      </div>
      {!canGenerate && (
        <p className="studio-generator__hint">Confirm the outline and finish research to unlock section generation.</p>
      )}
      <ol className="studio-generator__list">
        {LESSON_HEADINGS.map((heading, index) => {
          const progress = MODES.map((mode) => state.sectionProgress?.[`${mode.id}/${heading}`]);
          const modeComplete = MODES.map((mode) => isSectionModeComplete(state, mode.id, heading));
          const complete = isSectionComplete(state, heading);
          const running = busy && progress.some((item) => item?.status === "running");
          const failed = progress.some((item) => item?.status === "error" || item?.status === "needs-human");
          const written = MODES.map((mode) => Boolean(state.sections[mode.id]?.[heading]?.trim()));
          const incompleteDraft = written.some((hasText, modeIndex) => hasText && !modeComplete[modeIndex]);
          const needsAttention = !complete && (failed || incompleteDraft);
          const rewrite = complete;
          const note = state.sectionNotes?.[heading] ?? "";
          return (
            <li
              key={heading}
              className="studio-generator__item"
              data-testid={`section-${index + 1}`}
              data-status={running ? "running" : needsAttention ? "error" : complete ? "done" : "pending"}
              aria-busy={running || undefined}
            >
              <div className="studio-generator__row">
                <span className="studio-generator__number">{index + 1}</span>
                <div className="studio-generator__copy">
                  <strong>{heading}</strong>
                  <div className="studio-generator__modes" aria-label={`Reading modes for ${heading}`}>
                    {MODES.map((mode, modeIndex) => (
                      <span
                        key={mode.id}
                        data-done={modeComplete[modeIndex]}
                        data-state={
                          modeComplete[modeIndex]
                            ? "done"
                            : progress[modeIndex]?.status === "done"
                              ? "incomplete"
                              : progress[modeIndex]?.status ?? (written[modeIndex] ? "incomplete" : "idle")
                        }
                      >
                        {mode.label}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy || !canGenerate}
                  onClick={() => onGenerate(heading, { note, rewrite })}
                >
                  {running ? "Generating…" : complete ? "Rewrite section" : needsAttention ? "Retry section" : "Generate section"}
                </button>
              </div>
              <label className="studio-generator__note">
                <span>Optional guidance for this section</span>
                <textarea
                  rows={2}
                  maxLength={2_000}
                  value={note}
                  disabled={busy}
                  placeholder="e.g. Use a visual epsilon-delta explanation and a worked limit example"
                  onChange={(event) => onNoteChange(heading, event.target.value)}
                />
              </label>
              {needsAttention && (
                <p className="studio-generator__error" role="status">
                  {progress.find((item) => item?.error)?.error ?? "This section needs attention before it can be completed."}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        className="studio-generator__all"
        disabled={busy || !canGenerate || completeCount === LESSON_HEADINGS.length}
        onClick={onGenerateAll}
      >
        Generate all remaining sections
      </button>
      {showFinish && (
        <>
          {checkpointFailed && (
            <p className="studio-generator__hint" role="status">
              Checkpoint failed. Finish resumes the unfinished checkpoint phase without rewriting your saved lessons.
            </p>
          )}
          <button
            type="button"
            className="studio-generator__finish"
            data-retry={checkpointFailed}
            disabled={busy}
            onClick={onFinish}
          >
            {checkpointFailed ? "Finish course: retry checkpoint" : "Finish course: build lab and checkpoint"}
          </button>
        </>
      )}
    </section>
  );
}
