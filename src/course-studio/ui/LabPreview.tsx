import { useEffect, useMemo, useState } from "react";
import type { CourseCardInfo } from "@app/lib/course-validator/types";
import { bundleJsx, initBundler } from "@app/sandbox/bundler";
import { CoursewareFrame } from "@app/sandbox/CoursewareFrame";
// @ts-expect-error — untyped ESM script shared with `npm run check:modules` (same import as `cards.ts`)
import { labSurfaceLabels } from "../../../scripts/lib/lab-surfaces.mjs";

/**
 * The generated lab, running for real: the JSX is bundled in the browser by the stage-0
 * bundler and rendered inside the stage-0 sandbox frame, so the reviewer sees the actual
 * interactive before confirming the course. Nothing runs in the host document.
 */
export function LabPreview({
  source,
  cardInfo,
  onRegenerate,
}: {
  source: string;
  cardInfo: Record<string, CourseCardInfo>;
  onRegenerate?: () => void;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [result, setResult] = useState<{ code: string } | { error: string } | null>(null);

  useEffect(() => {
    let disposed = false;
    setStatus("loading");
    setResult(null);
    void (async () => {
      await initBundler();
      const bundled = await bundleJsx(source);
      if (disposed) return;
      setResult(bundled);
      setStatus("error" in bundled ? "error" : "ready");
    })();
    return () => {
      disposed = true;
    };
  }, [source]);

  // The compiled IIFE needs a document to mount into; the spike page's wrapper is the
  // stage-0 shape (a root div plus the script), and CoursewareFrame adds the CSP + sandbox.
  const document_ = useMemo(
    () => (result && "code" in result ? `<div id="lab-root"></div><script>${result.code}</script>` : ""),
    [result],
  );

  const labels = useMemo<string[]>(() => labSurfaceLabels(source).labels, [source]);

  return (
    <section className="studio-lab" aria-label="Lab preview">
      <header className="studio-lab__head">
        <strong>Lab</strong>
        <span>
          {status === "loading" && "Loading the bundling engine…"}
          {status === "ready" && "Lab ready"}
          {status === "error" && "The lab did not compile"}
        </span>
      </header>
      {status === "loading" && <p className="studio-lab__loading">Loading the bundling engine…</p>}
      {status === "error" && result && "error" in result && (
        <div className="studio-lab__error" role="alert">
          <pre>{result.error}</pre>
          {onRegenerate && (
            <button type="button" onClick={onRegenerate}>
              Regenerate lab
            </button>
          )}
        </div>
      )}
      {status === "ready" && (
        <div className="studio-lab__frame">
          <CoursewareFrame source={document_} />
        </div>
      )}
      {labels.length > 0 && (
        <ul className="studio-lab__coverage" aria-label="Card explanations">
          {labels.map((label) => {
            const info = cardInfo[label];
            const covered = Boolean(
              info && info.limits.some((limit) => limit.startsWith("In this lab: ")) && info.limits.some((limit) => limit.startsWith("In general: ")),
            );
            return (
              <li key={label} data-lab-coverage={label} className={covered ? "is-covered" : "is-missing"}>
                <span aria-hidden="true">{covered ? "✓" : "✗"}</span>
                <span className="sr-only">{covered ? "Explained:" : "Missing card explanation:"}</span>
                {label}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
