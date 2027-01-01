import { Download, FileCode } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import { moduleGroups } from "@app/modules/groups";
import type { CoursePackage } from "@app/lib/course-validator";
import { compileCourse } from "@app/user-courses/compile/compile-course";
// Plain ESM under `scripts/lib/`, typed by the sibling `.d.ts` — the same arrangement the
// compiler uses, so the CLI and this button share one zip builder and one checklist.
// @ts-expect-error — untyped ESM module with a hand-written declaration beside it
import { exportZip, nextSteps } from "../../../scripts/lib/export-course.mjs";

/** A user course is exported INTO one of the seven built-in groups; `mine` is not a destination. */
const DESTINATION_GROUPS = moduleGroups.filter((group) => group.id !== "mine");

/**
 * Compiles an installed course into module source and downloads it as a zip. `order` is required
 * because `check-modules.mjs` rejects a module without a unique positive order; the id is derived
 * from it (`module-<order>-<slug>`), so a learner's progress on the user course never collides.
 */
export function ExportSourceButton({ pkg }: { pkg: CoursePackage }) {
  const [open, setOpen] = useState(false);
  const [order, setOrder] = useState("");
  const [group, setGroup] = useState<string>(DESTINATION_GROUPS[0]?.id ?? "foundations");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedOrder = Number(order);
  const orderValid = Number.isInteger(parsedOrder) && parsedOrder >= 1;

  const download = async (event: FormEvent) => {
    event.preventDefault();
    if (!orderValid) return;
    setBusy(true);
    setError(null);
    try {
      const opts = { id: `module-${parsedOrder}-${pkg.slug}`, order: parsedOrder, group };
      const files = compileCourse(pkg, opts);
      const blob = await exportZip(files, nextSteps(pkg, opts), "blob");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${opts.id}.zip`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setOpen(false);
    } catch (caught) {
      setError(String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="export-source">
      <button
        type="button"
        className="export-source__open"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <FileCode aria-hidden="true" />
        Export as source
      </button>
      {open && (
        <form className="export-source__form" onSubmit={download}>
          <label>
            Order
            <input
              type="number"
              min={1}
              step={1}
              value={order}
              onChange={(event) => setOrder(event.target.value)}
              aria-describedby="export-source-order-help"
            />
          </label>
          <span id="export-source-order-help" className="export-source__help">
            Unique across every module; the exported id is module-{orderValid ? parsedOrder : "<order>"}-{pkg.slug}.
          </span>
          <label>
            Group
            <select value={group} onChange={(event) => setGroup(event.target.value)}>
              {DESTINATION_GROUPS.map((option) => (
                <option key={option.id} value={option.id}>{option.title}</option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={!orderValid || busy}>
            <Download aria-hidden="true" />
            Download
          </button>
          {error && <span className="export-source__error" role="alert">{error}</span>}
        </form>
      )}
    </span>
  );
}
