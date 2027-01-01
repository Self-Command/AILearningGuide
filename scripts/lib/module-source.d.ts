export interface StepInstructions {
  steps: string[];
  instructions: string[];
}

export function moduleId(source: string): string | undefined;
export function moduleSlug(source: string): string | undefined;
export function moduleOrder(source: string): number;
export function moduleStateVersion(source: string): number;
export function stepsSource(source: string): string | undefined;
export function stepInstructionsSource(source: string): string | undefined;
export function quotedStringsOf(value: string | undefined): string[];
export function countStrings(value: string | undefined): number;
export function unescapeQuoted(value: string): string;
export function stepsAndInstructions(source: string): StepInstructions;
export function objectivesSource(source: string): string | undefined;
export function glossarySource(source: string): string | undefined;
export function objectivesAndGlossary(source: string): { objectives: string[]; glossaryTerms: string[] };
export function cardInfoDeclarations(source: string): { label: string; index: number }[];

/** Re-exported from `search-documents.mjs`; the checkpoint parser splits on `prompt`. */
export function checkpointBlock(source: string): {
  isList: boolean;
  questions: { prompt: string; options: string[]; answer: number | undefined; explanation: string; objective: number | undefined }[];
};
