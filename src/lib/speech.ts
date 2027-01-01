import { localRuntime } from "@app/platform";

export function canUseSpeech() {
  // Desktop can always speak (Rust engine with a Web Speech fallback); the Web needs the API.
  return localRuntime().desktop || (typeof window !== "undefined" && "speechSynthesis" in window);
}

export function normalizeSpeechText(text: string) {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The text of `element` without its `[data-speech-skip]` parts, such as the lab scene cards. */
function speakableText(element: Element | null) {
  if (!element) return "";
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll("[data-speech-skip]").forEach((skipped) => skipped.remove());
  return copy.textContent ?? "";
}

export function textFromLearnRoot(root: ParentNode) {
  return [".objectives", ".learn-copy"]
    .map((selector) => normalizeSpeechText(speakableText(root.querySelector(selector))))
    .filter(Boolean)
    .join("\n\n");
}

export function splitForSpeech(text: string, maxLength = 240) {
  const cleaned = normalizeSpeechText(text);
  if (!cleaned) return [];
  const sentences = cleaned.match(/[^.!?\n]+[.!?]+|[^.!?\n]+/g) ?? [cleaned];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const piece = sentence.trim();
    if (!piece) continue;
    const next = current ? `${current} ${piece}` : piece;
    if (next.length > maxLength && current) {
      chunks.push(current);
      current = piece;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Stops whatever is reading. The cancel flag and the engine call live in the platform runtime. */
export function stopSpeaking() {
  void localRuntime().stopSpeaking().catch(() => undefined);
}

/** Reads `text` aloud: the desktop engine first, the browser's speech synthesis as fallback. */
export async function speakLesson(text: string) {
  const cleaned = normalizeSpeechText(text);
  if (!cleaned) throw new Error("Nothing to read.");
  await localRuntime().speak(cleaned);
}
