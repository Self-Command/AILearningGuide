import type { StudioReference } from "@app/course-studio/types";

type VerificationStatus = NonNullable<StudioReference["verification"]>["status"];

const STATUS_LABEL: Record<VerificationStatus, string> = {
  verified: "Verified",
  mismatch: "Title mismatch",
  unverified: "Not verified",
};

/**
 * The reference list with each entry's verification badge. Unverified entries are kept and
 * shown red; the pipeline never deletes them, so removing one is the user's decision.
 */
export function ReferenceReview({
  references,
  onRemove,
}: {
  references: StudioReference[];
  onRemove: (index: number) => void;
}) {
  if (references.length === 0) return <p className="studio-references__empty">No references yet.</p>;
  return (
    <ol className="studio-references">
      {references.map((reference, index) => {
        const verification: VerificationStatus = reference.verification?.status ?? "unverified";
        return (
          <li key={`${reference.url}-${index}`} data-verification={verification}>
            <div className="studio-references__copy">
              <span className="studio-references__badge" data-verification={verification}>
                {STATUS_LABEL[verification]}
              </span>
              <strong>{reference.title}</strong>
              <span>
                {reference.authors} ({reference.year}). {reference.source}.
              </span>
              {verification === "unverified" && (
                <small className="studio-references__warn">
                  No registry matched this entry. Check the DOI or title, or remove it before confirming.
                </small>
              )}
            </div>
            <button type="button" className="studio-references__remove" onClick={() => onRemove(index)}>
              Remove
            </button>
          </li>
        );
      })}
    </ol>
  );
}
