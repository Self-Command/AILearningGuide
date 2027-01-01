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
  return (
    <a
      className="chat-source"
      href={url}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        if (!onOpen) return;
        event.preventDefault();
        onOpen(url);
      }}
    >
      <small>{host}</small>
      {heading === host ? null : <span>{heading}</span>}
    </a>
  );
}
