// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LessonMarkdown } from "./LessonMarkdown";

const lesson = `---
objectives: ["Explain the mechanism", "Name one limit"]
terms: ["Query", "Key"]
---

## The big picture

Every word here counts.

## What it is

A *small* model with [a link](https://example.com/a) and [an unsafe one](javascript:alert(1)).
`;

describe("LessonMarkdown", () => {
  afterEach(cleanup);

  it("strips the frontmatter instead of rendering it as a rule plus YAML", () => {
    const { container } = render(<LessonMarkdown markdown={lesson} />);
    expect(container.textContent).not.toContain("objectives:");
    expect(container.textContent).not.toContain("---");
    expect(container.querySelectorAll("hr")).toHaveLength(0);
  });

  it("renders headings and emphasised text as markdown", () => {
    const { container } = render(<LessonMarkdown markdown={lesson} />);
    expect(screen.getByRole("heading", { level: 2, name: "The big picture" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "What it is" })).toBeTruthy();
    expect(container.querySelector("em")?.textContent).toBe("small");
  });

  it("keeps safe links and refuses unsafe protocols", () => {
    render(<LessonMarkdown markdown={lesson} />);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("https://example.com/a");
    expect(screen.getByText("an unsafe one").closest("a")).toBeNull();
  });
});
