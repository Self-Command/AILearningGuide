import { useEffect, useState } from "react";
import type { ModuleContext } from "@app/module-sdk";
import { bundleJsx, initBundler } from "@app/sandbox/bundler";
import { CoursewareFrame } from "@app/sandbox/CoursewareFrame";

/**
 * The `Explore` of an installed user course.
 *
 * A built-in lab is a React component compiled at build time; a user course's lab is TSX source
 * text that the studio generated. It is bundled here, in the browser, and runs only inside the
 * stage-0 sandbox (`CoursewareFrame`: a double `srcdoc` iframe under `sandbox="allow-scripts"`
 * with the inner CSP). Nothing the model wrote ever executes in the host document, and the host
 * learns nothing from the frame except what the lab chooses to post over the RPC channel.
 *
 * The lab's `state` is JSON-safe by contract (`ModuleState`); this component only passes it
 * through, exactly as the shell does for a built-in lab.
 */

type BundledLab = { status: "loading" } | { status: "ready"; document: string } | { status: "error"; message: string };

/**
 * The stage-0 document shape: a root div plus the compiled script. `CoursewareFrame` prepends the
 * CSP and creates the sandboxed frame; the inner document has no module loader, which is why the
 * bundler inlines React and the module-sdk shim into one script.
 */
function labDocument(code: string) {
  return `<div id="lab-root"></div><script>${code}</script>`;
}

export function UserExplore({ source }: { source: string } & ModuleContext) {
  const [lab, setLab] = useState<BundledLab>({ status: "loading" });

  useEffect(() => {
    let disposed = false;
    setLab({ status: "loading" });
    if (!source.trim()) {
      setLab({ status: "error", message: "This course has no lab source." });
      return;
    }
    void (async () => {
      try {
        await initBundler();
        const bundled = await bundleJsx(source);
        if (disposed) return;
        setLab("code" in bundled ? { status: "ready", document: labDocument(bundled.code) } : { status: "error", message: bundled.error });
      } catch (error) {
        if (disposed) return;
        setLab({ status: "error", message: error instanceof Error ? error.message : String(error) });
      }
    })();
    return () => {
      disposed = true;
    };
  }, [source]);

  return (
    <div className="user-lab" data-user-lab-status={lab.status}>
      {lab.status === "loading" && <p className="user-lab__status">Preparing the lab…</p>}
      {lab.status === "error" && (
        <div className="user-lab__error" role="alert">
          <strong>The lab did not compile</strong>
          <pre>{lab.message}</pre>
        </div>
      )}
      {lab.status === "ready" && <CoursewareFrame source={lab.document} />}
    </div>
  );
}

/**
 * Binds a lab source to a component so the registry can hold one `Explore` per course, the way
 * it holds one compiled component per built-in.
 */
export function bindUserExplore(source: string) {
  return function Explore(props: ModuleContext) {
    return <UserExplore source={source} {...props} />;
  };
}
