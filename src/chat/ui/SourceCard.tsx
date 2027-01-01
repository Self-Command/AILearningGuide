/** Same allow-list as GuideMarkdown's markdown links: a source card must not be the one clickable
 *  surface that accepts a model-provided `javascript:` or `data:` URL. */
const SAFE_HREF = /^(https?:|mailto:)/i;

/** The hostname of a URL, or the raw string when it does not parse (so nothing is hidden from the reader). */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

/**
 * A cited page. Opening is the parent's decision: Desktop routes it through the opener plugin,
 * Web uses a plain target=_blank link. When `onOpen` is given the default navigation is prevented.
 */
export function SourceCard({ url, title, onOpen }: { url: string; title?: string; onOpen?: (url: string) => void }) {
  const host = hostOf(url);
  // When the URL does not parse, the hostname falls back to the raw string; showing it again as
  // the title would print the same text twice.
  const heading = title ?? url;
  const safe = SAFE_HREF.test(url) ? url : undefined;
  const body = (
    <>
      <small>{host}</small>
      {heading === host ? null : <span>{heading}</span>}
    </>
  );
  // An unsafe scheme is still shown (the reader can see what the model cited) but never linked.
  if (!safe) return <span className="chat-source chat-source--unsafe">{body}</span>;
  return (
    <a
      className="chat-source"
      href={safe}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        if (!onOpen) return;
        event.preventDefault();
        onOpen(safe);
      }}
    >
      {body}
    </a>
  );
}
