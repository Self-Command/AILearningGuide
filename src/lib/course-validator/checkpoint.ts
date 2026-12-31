import type { CourseCheckpoint, CoursePackage, Issue } from "./types";

/** An option that refers to another by position breaks once options are shuffled at render time. */
const POSITIONAL = /\b(?:all|none) of the above\b|\b(?:both|neither) (?:of )?(?:A|B|C|D)\b|\boption [A-D]\b/i;

/**
 * The checkpoint-quality rules `src/modules/registry.test.ts` enforces on every module. Objective
 * indices and objective coverage live in `structureIssues`; this function judges each question's
 * options, answer index, and explanation, then the module-wide "longest option gives it away" test.
 */
export function checkpointIssues(pkg: CoursePackage): Issue[] {
  const issues: Issue[] = [];
  pkg.checkpoint.forEach((question, index) => {
    questionIssues(question, (code, message) =>
      issues.push({ code, path: `${pkg.slug}#question-${index}`, message }),
    );
  });

  const hits = pkg.checkpoint.filter(isAnswerStrictlyLongest).length;
  const total = pkg.checkpoint.length;
  if (total > 0 && (hits >= total || hits / total > 0.5)) {
    issues.push({
      code: "checkpoint/longest",
      path: pkg.slug,
      message: `the correct option is the longest in ${hits} of ${total} questions; it must be fewer than half`,
    });
  }
  return issues;
}

function questionIssues(
  question: CourseCheckpoint,
  at: (code: Issue["code"], message: string) => void,
) {
  if (question.options.length < 2) {
    at("checkpoint/options", `question needs at least two options, found ${question.options.length}`);
  }
  if (new Set(question.options).size !== question.options.length) {
    at("checkpoint/options", "question repeats an option");
  }
  if (!Number.isInteger(question.answer) || question.answer < 0 || question.answer >= question.options.length) {
    at("checkpoint/answer", `answer ${question.answer} does not index one of the question's ${question.options.length} options`);
  }
  if (question.explanation.length <= 20) {
    at("checkpoint/answer", "question needs an explanation longer than 20 characters");
  }
  for (const option of question.options) {
    if (POSITIONAL.test(option)) {
      at("checkpoint/positional", `option "${option}" refers to another option by position`);
    }
  }
}

/** True when the correct option is the unique longest one — the tell `registry.test.ts` caps. */
function isAnswerStrictlyLongest(question: CourseCheckpoint): boolean {
  const lengths = question.options.map((option) => option.length);
  const best = Math.max(...lengths);
  return lengths[question.answer] === best && lengths.filter((length) => length === best).length === 1;
}
