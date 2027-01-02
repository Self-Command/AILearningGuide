import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/newsreader";
import "@fontsource-variable/newsreader/wght-italic.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MDXProvider } from "@mdx-js/react";
import App from "./App";
import { bootstrapApp } from "./bootstrap";
import { hydrateUserCourses } from "@app/user-courses/registry-merge";
import { connectStudioDrafts, useCourseStudioStore } from "@app/store/course-studio-store";
import "./styles.css";

const mdxComponents = {
  code: (props: React.ComponentProps<"code">) => <code {...props} />,
};

// Installed user courses join the registry before the first render (see `bootstrap.ts`).
void bootstrapApp(
  () =>
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <MDXProvider components={mdxComponents}>
          <App />
        </MDXProvider>
      </StrictMode>,
    ),
  async () => {
    await Promise.all([
      hydrateUserCourses(),
      connectStudioDrafts().catch(() => {
        useCourseStudioStore.setState({ error: "Draft storage is unavailable. Keep this window open to retain your progress." });
      }),
    ]);
  },
);
