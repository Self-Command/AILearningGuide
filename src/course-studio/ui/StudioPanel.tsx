import { useState } from "react";
import { STUDIO_STEPS } from "@app/course-studio/pipeline";
import type { StudioStep } from "@app/course-studio/types";
import type { RegenerateTarget } from "@app/store/course-studio-store";
import { useCourseStudioStore } from "@app/store/course-studio-store";
import { OutlineEditor } from "./OutlineEditor";
import { ReferenceReview } from "./ReferenceReview";
import { SectionPreview } from "./SectionPreview";
import { CheckpointPreview } from "./CheckpointPreview";
import { LabPreview } from "./LabPreview";
import "./studio.css";

const STEP_LABEL: Record<StudioStep, string> = {
  outline: "Outline",
  research: "References",
  content: "Lessons",
  lab: "Lab",
  checkpoint: "Checkpoint",
};

type Surface = "outline" | "references" | "lessons" | "lab" | "checkpoint";

const SURFACES: ReadonlyArray<{ id: Surface; label: string }> = [
  { id: "outline", label: "Outline" },
  { id: "references", label: "References" },
  { id: "lessons", label: "Lessons" },
  { id: "lab", label: "Lab" },
  { id: "checkpoint", label: "Checkpoint" },
];

/**
 * The course studio's surface inside the chat panel: a five-step tracker, the current step's
 * editor or review, and the two confirmation points. Every write goes through the store; the
 * panel holds only which surface and reading mode are showing.
 */
export function StudioPanel() {
  const state = useCourseStudioStore((store) => store.state);
  const busy = useCourseStudioStore((store) => store.busy);
  const error = useCourseStudioStore((store) => store.error);
  const confirmA = useCourseStudioStore((store) => store.confirmA);
  const confirmB = useCourseStudioStore((store) => store.confirmB);
  const regenerate = useCourseStudioStore((store) => store.regenerate);
  const updateOutline = useCourseStudioStore((store) => store.updateOutline);
  const removeReference = useCourseStudioStore((store) => store.removeReference);
  const [surface, setSurface] = useState<Surface>("outline");

  if (!state) {
    return (
      <div className="studio-panel studio-panel--empty">
        <p>No course is in progress. Ask the guide to build a course to start one.</p>
      </div>
    );
  }

  const allDone = STUDIO_STEPS.every((step) => state.statuses[step] === "done");
  const confirmBDisabled = busy || !allDone || state.issues.length > 0;

  return (
    <div className="studio-panel" aria-label="Course studio" aria-busy={busy}>
      <header className="studio-panel__header">
        <strong>{state.outline?.title ?? state.title}</strong>
        {busy && <small>{state.confirmedA ? "Building the course…" : "Working…"}</small>}
      </header>
      <ol className="studio-steps" aria-label="Course steps">
        {STUDIO_STEPS.map((step) => (
          <li
            key={step}
            data-testid={`studio-step-${step}`}
            data-status={state.statuses[step]}
            aria-current={state.step === step ? "step" : undefined}
          >
            <i aria-hidden="true" />
            <span>{STEP_LABEL[step]}</span>
          </li>
        ))}
      </ol>
      {error && (
        <div className="studio-panel__error" role="alert">
          {error}
        </div>
      )}
      {state.issues.length > 0 && (
        <ul className="studio-panel__issues" aria-label="Issues to resolve">
          {state.issues.map((issue, index) => (
            <li key={`${issue.code}-${index}`}>
              <code>{issue.code}</code> {issue.path}: {issue.message}
            </li>
          ))}
        </ul>
      )}
      <nav className="studio-panel__surfaces" aria-label="Studio sections">
        {SURFACES.map((tab) => (
          <button type="button" key={tab.id} aria-current={surface === tab.id ? "page" : undefined} onClick={() => setSurface(tab.id)}>
            {tab.label}
          </button>
        ))}
      </nav>
      <div className="studio-panel__body">
        {surface === "outline" && state.outline && <OutlineEditor outline={state.outline} onUpdate={updateOutline} />}
        {surface === "references" && <ReferenceReview references={state.references} onRemove={removeReference} />}
        {surface === "lessons" && state.outline && (
          <SectionPreview
            sections={state.sections}
            outline={state.outline}
            statuses={state.statuses}
            onRegenerate={(target) => void regenerate(target as RegenerateTarget)}
          />
        )}
        {surface === "lab" && (
          <LabPreview
            source={state.lab?.source ?? ""}
            cardInfo={state.lab?.cardInfo ?? {}}
            onRegenerate={() => void regenerate("lab")}
          />
        )}
        {surface === "checkpoint" && (
          <CheckpointPreview checkpoint={state.checkpoint ?? []} objectives={state.outline?.objectives ?? []} />
        )}
      </div>
      <footer className="studio-panel__footer">
        {!state.confirmedA && (
          <button type="button" disabled={busy || state.statuses.outline !== "done"} onClick={() => void confirmA()}>
            {busy ? "Working…" : "Confirm outline and build"}
          </button>
        )}
        {state.confirmedA && !state.confirmedB && (
          <button type="button" disabled={confirmBDisabled} onClick={confirmB}>
            {busy ? "Building…" : ""}
            Confirm and validate
          </button>
        )}
        {state.confirmedB && <span className="studio-panel__ready">Validated, ready to install.</span>}
      </footer>
    </div>
  );
}
