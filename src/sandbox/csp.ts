/**
 * Content-Security-Policy strings for the courseware sandbox.
 *
 * The inner document runs AI-generated code. It may run inline scripts and
 * styles and show data: images, but it can reach no network, load no frame,
 * submit no form and resolve no base URL other than itself. Anything it needs
 * from the host goes through the postMessage RPC, never through a request.
 */
export const INNER_CSP =
  "default-src 'none'; " +
  "script-src 'unsafe-inline'; " +
  "style-src 'unsafe-inline'; " +
  "img-src data: blob:; " +
  "font-src data:; " +
  "connect-src 'none'; " +
  "base-uri 'none'; " +
  "form-action 'none'";

/** The outer wrapper document additionally refuses to host any child frame navigation. */
export const WRAPPER_CSP = `${INNER_CSP}; frame-src 'none'`;

/**
 * Wraps author markup in a minimal HTML document whose first element is the CSP meta,
 * so an author-supplied `<meta http-equiv>` later in the document can only tighten policy.
 */
export function withCsp(html: string, csp: string = INNER_CSP): string {
  return (
    "<!doctype html><html><head>" +
    '<meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `</head><body>${html}</body></html>`
  );
}
