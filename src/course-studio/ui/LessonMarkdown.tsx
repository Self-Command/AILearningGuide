import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkFrontmatter from "remark-frontmatter";
import type { Components } from "react-markdown";

/** Mirrors `GuideMarkdown`'s link rule: only http(s) and mailto may become clickable. */
const SAFE_HREF = /^(https?:|mailto:)/i;

/**
 * The same heading markers the Learn panel reads, so a previewed lesson's sections are
 * addressable the same way an installed course's are.
 */
function heading(level: 2 | 3) {
  return function Heading({ children }: { children?: React.ReactNode }) {
    const Tag = level === 2 ? "h2" : "h3";
    return <Tag data-learn-section={typeof children === "string" ? children : undefined}>{children}</Tag>;
  };
}

const components: Components = {
  h2: heading(2),
  h3: heading(3),
  a({ href, children }) {
    const safe = href && SAFE_HREF.test(href) ? href : undefined;
    if (!safe) return <span>{children}</span>;
    return (
      <a href={safe} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  },
  img({ alt }) {
    return alt ? <span className="lesson-md__alt">{alt}</span> : null;
  },
  table({ children }) {
    return (
      <div className="lesson-md__table">
        <table>{children}</table>
      </div>
    );
  },
};

/**
 * Renders a generated lesson's markdown with its frontmatter stripped. `remark-frontmatter`
 * is required: without it react-markdown renders the `---` block as a horizontal rule followed
 * by raw YAML text. No raw HTML is rendered — the model's output is treated as markdown only.
 */
export function LessonMarkdown({ markdown }: { markdown: string }) {
  return (
    <div className="lesson-md">
      <Markdown remarkPlugins={[remarkGfm, remarkFrontmatter]} components={components}>
        {markdown}
      </Markdown>
    </div>
  );
}
