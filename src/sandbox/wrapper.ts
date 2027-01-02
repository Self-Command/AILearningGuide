import { INNER_CSP, WRAPPER_CSP, withCsp } from "./csp";
import { PROTOCOL_VERSION } from "./protocol";

/**
 * The outer document of the double-`srcdoc` sandbox.
 *
 * It is ours, not the model's: it creates the inner frame that runs the
 * courseware, hands it a `MessagePort`, relays everything the inner frame says to
 * the host, and refuses to let the inner frame navigate anywhere. Its own CSP
 * (`frame-src 'none'`) blocks a child from loading a second document over itself,
 * and a second `load` on the inner frame is reported to the host as a navigation
 * attempt so the host can tear the frame down.
 *
 * Every message it posts carries the protocol version; the host drops anything else.
 */

/**
 * The wrapper's inline script. It runs inside the outer frame, so it is written as
 * a string and must not reference anything from this module's scope. Two values are
 * spliced in by `buildWrapper`: the heartbeat interval, and whether a message whose
 * `source` is null may be treated as coming from the host (jsdom only).
 *
 * No backticks may appear inside this template.
 */
function wrapperScript(heartbeatMs: number, allowNullSource: boolean): string {
  return String.raw`
(function () {
  var inner = null;
  var loads = 0;
  var parentPort = null;
  var ALLOW_NULL_SOURCE = ${allowNullSource ? "true" : "false"};

  // Everything the wrapper says goes to the host: over the private port once the
  // host has handed one over, on the bare window until then.
  function post(message) {
    if (parentPort) parentPort.postMessage(message);
    else parent.postMessage(message, "*");
  }

  // A message is from the host only if the browser says so. jsdom reports the
  // source of every frame message as null, so under test null is accepted as well;
  // a real browser never produces null here, so this opens nothing in production.
  function fromHost(event) {
    return event.source === parent || (ALLOW_NULL_SOURCE && event.source === null);
  }

  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.v !== 1) return;

    // The host hands over a private port; everything after this rides on it.
    if (data.type === "handshake:ack" && fromHost(event) && event.ports && event.ports[0]) {
      parentPort = event.ports[0];
      parentPort.addEventListener("message", function (e) { post(e.data); });
      parentPort.start();
      return;
    }

    if (data.type === "content" && fromHost(event)) {
      if (inner) inner.remove();
      inner = document.createElement("iframe");
      inner.setAttribute("sandbox", "allow-scripts");
      inner.setAttribute("referrerpolicy", "no-referrer");
      inner.style.width = "100%";
      inner.style.height = "100%";
      inner.style.border = "0";
      // The loads that mount the courseware are not navigation. A browser loads the
      // frame's empty initial document and then the srcdoc (two); jsdom loads only the
      // document written into it (one). A courseware navigation is the load after those.
      var booting = ALLOW_NULL_SOURCE ? 1 : 2;
      inner.addEventListener("load", function () {
        if (booting > 0) { booting -= 1; return; }
        loads += 1;
        var url = "";
        try { url = String(inner.contentWindow.location.href); } catch (_) { url = "unknown"; }
        post({ v: 1, type: "navigated", url: url });
      });
      document.body.textContent = "";
      document.body.appendChild(inner);
      // The browser loads the courseware itself: a sandboxed frame created inside a
      // srcdoc document can fire its first load while contentDocument is still null
      // (observed in Chromium), so writing into it is not reliable. Handing it over as
      // srcdoc lets the browser own the load. jsdom does not load srcdoc, so there the
      // document is written directly, which is what the unit tests exercise.
      inner.setAttribute("srcdoc", data.html);
      // jsdom creates the document at once and never loads srcdoc; under test the
      // courseware is written into it directly. A browser loads the srcdoc instead.
      var immediate = inner.contentDocument;
      if (ALLOW_NULL_SOURCE && immediate) {
        immediate.open();
        immediate.write(data.html);
        immediate.close();
      }
      return;
    }

    // Anything the inner frame says to its parent (this window) is relayed to the
    // host: the courseware's error bridge and the navigation guard both report here.
    if (event.source !== window && event.source !== parent && (data.type === "log" || data.type === "error" || data.type === "navigated")) {
      post(data);
    }
  });

  // Liveness: the host rebuilds the frame if these stop arriving, which is how an
  // infinite loop in the courseware is terminated.
  setInterval(function () { post({ v: 1, type: "heartbeat" }); }, ${heartbeatMs});

  post({ v: 1, type: "ready" });
})();
`;
}

/** The outer document the host mounts. */
export function buildWrapper(heartbeatMs = 1_000, allowNullSource = false): string {
  return withCsp(`<style>html,body{height:100%;margin:0}iframe{display:block}</style><script>${wrapperScript(heartbeatMs, allowNullSource)}</script>`, WRAPPER_CSP);
}

/**
 * Writes `html` into `frame` as its document. Browsers treat `srcdoc` as a
 * document load; jsdom does not execute scripts placed there, so the host writes
 * the document explicitly instead. Either way the inner document is the same.
 */
export function writeFrameDocument(frame: HTMLIFrameElement, html: string): void {
  const doc = frame.contentDocument;
  if (!doc) return;
  doc.open();
  doc.write(html);
  doc.close();
}

/**
 * The inner document's error bridge. It runs before the courseware so an uncaught
 * error, or a rejected promise the courseware never handled, reaches the host as a
 * `log` line. Under the inner CSP a network call throws rather than resolving, and
 * that throw is exactly what must be reported: "blocked" is the host-visible form
 * of "the sandbox refused this".
 */
const ERROR_BRIDGE = String.raw`
(function () {
  // Navigation guard, first line: a link click or a scripted href assignment inside the
  // courseware is reported to the host before it takes effect. The wrapper's own load
  // counter is the second line and is what jsdom exercises; the href setter below is
  // a browser-side defence that jsdom's unforgeable location bypasses.
  function reportNav(url) {
    try { parent.postMessage({ v: 1, type: "navigated", url: String(url) }, "*"); } catch (_) {}
  }
  try {
    // The window's own location property is non-configurable, but the href property on
    // Location.prototype is, so a direct assignment can be caught there.
    var proto = Object.getPrototypeOf(window.location);
    var href = Object.getOwnPropertyDescriptor(proto, "href");
    Object.defineProperty(proto, "href", {
      configurable: true,
      get: href && href.get ? href.get.bind(window.location) : function () { return "about:blank"; },
      set: reportNav
    });
  } catch (_) { /* some engines refuse; the load counter still covers it */ }
  document.addEventListener("click", function (event) {
    var link = event.target && event.target.closest ? event.target.closest("a[href]") : null;
    if (link) { event.preventDefault(); reportNav(link.href); }
  }, true);
  window.addEventListener("error", function (event) {
    event.preventDefault();
    var name = (event.error && event.error.name) || "Error";
    var detail = (event.error && event.error.message) ? String(event.error.message) : "";
    parent.postMessage({ v: 1, type: "log", line: "blocked:" + name + (detail ? ": " + detail : "") }, "*");
  });
  window.addEventListener("unhandledrejection", function (event) {
    event.preventDefault();
    var reason = event.reason;
    var name = (reason && reason.name) || "Rejection";
    parent.postMessage({ v: 1, type: "log", line: "blocked:" + name }, "*");
  });
})();
`;

/** The inner document: the error bridge, then the courseware HTML, under the strict CSP. */
export function buildInner(html: string): string {
  return withCsp(`<script>${ERROR_BRIDGE}</script>${html}`, INNER_CSP);
}
