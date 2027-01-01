import { useEffect, useState } from "react";
import type { OutlineData } from "@app/course-studio/types";

interface OutlineForm {
  title: string;
  tagline: string;
  objectives: string;
  steps: string;
}

function toForm(outline: OutlineData): OutlineForm {
  return {
    title: outline.title,
    tagline: outline.tagline,
    objectives: outline.objectives.join("\n"),
    steps: outline.steps.join("\n"),
  };
}

function lines(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter(Boolean);
}

/**
 * Edits the landed outline in place. Each change writes straight to the store through
 * `updateOutline`, which also un-confirms point A: an edited outline must be approved again
 * before research runs. Glossary and prerequisites are shown read-only here until a dedicated
 * editor lands; they change through regenerate.
 */
export function OutlineEditor({ outline, onUpdate }: { outline: OutlineData; onUpdate: (patch: Partial<OutlineData>) => void }) {
  const [form, setForm] = useState<OutlineForm>(() => toForm(outline));
  useEffect(() => setForm(toForm(outline)), [outline]);

  const commit = (next: OutlineForm) => {
    setForm(next);
    onUpdate({
      title: next.title,
      tagline: next.tagline,
      objectives: lines(next.objectives),
      steps: lines(next.steps),
    });
  };

  const field = (key: keyof OutlineForm) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    commit({ ...form, [key]: event.target.value });

  return (
    <div className="studio-outline">
      <label>
        <span>Title</span>
        <input aria-label="Title" value={form.title} onChange={field("title")} />
      </label>
      <label>
        <span>Tagline</span>
        <input aria-label="Tagline" value={form.tagline} onChange={field("tagline")} />
      </label>
      <label>
        <span>Objectives, one per line</span>
        <textarea aria-label="Objectives" rows={Math.max(3, lines(form.objectives).length)} value={form.objectives} onChange={field("objectives")} />
      </label>
      <label>
        <span>Steps, one per line</span>
        <textarea aria-label="Steps" rows={Math.max(3, lines(form.steps).length)} value={form.steps} onChange={field("steps")} />
      </label>
      <section className="studio-outline__glossary" aria-label="Glossary">
        <strong>Glossary</strong>
        <ol>
          {outline.glossary.map((item) => (
            <li key={item.term}>
              <strong>{item.term}</strong>
              <span>{item.definition}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
