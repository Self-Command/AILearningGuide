import { useState } from "react";
import type { CourseCheckpoint } from "@app/lib/course-validator/types";

/**
 * The checkpoint as the learner will meet it, read-only: every answer stays hidden until that
 * question is revealed, so the person reviewing a generated course can try it first.
 */
export function CheckpointPreview({
  checkpoint,
  objectives,
}: {
  checkpoint: CourseCheckpoint[];
  objectives: string[];
}) {
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());

  const reveal = (index: number) =>
    setRevealed((current) => {
      const next = new Set(current);
      next.add(index);
      return next;
    });

  return (
    <section className="studio-checkpoint" aria-label="Checkpoint preview">
      <header className="studio-checkpoint__head">
        <strong>Checkpoint</strong>
        <span>{checkpoint.length} question{checkpoint.length === 1 ? "" : "s"} · answers hidden until revealed</span>
      </header>
      <ol className="studio-checkpoint__list">
        {checkpoint.map((question, index) => {
          const objective = question.objective !== undefined ? objectives[question.objective] : undefined;
          const isRevealed = revealed.has(index);
          const correct = question.options[question.answer];
          return (
            <li className="studio-checkpoint__item" key={`${index}-${question.prompt}`} data-checkpoint-index={index}>
              <p className="studio-checkpoint__prompt">{question.prompt}</p>
              {objective && (
                <p className="studio-checkpoint__objective">
                  Objective {question.objective! + 1} · {objective}
                </p>
              )}
              <ol className="studio-checkpoint__options">
                {question.options.map((option, optionIndex) => (
                  <li
                    key={option}
                    className={
                      !isRevealed
                        ? ""
                        : optionIndex === question.answer
                          ? "is-correct"
                          : ""
                    }
                  >
                    <i>{String.fromCharCode(65 + optionIndex)}</i>
                    <span>{option}</span>
                  </li>
                ))}
              </ol>
              {isRevealed ? (
                <div className="studio-checkpoint__answer" role="status">
                  <strong>Correct: {correct}</strong>
                  <span>{question.explanation}</span>
                </div>
              ) : (
                <button type="button" className="studio-checkpoint__reveal" onClick={() => reveal(index)}>
                  Reveal answer
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
