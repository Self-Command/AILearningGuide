import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "@app/store/app-store";
import { useChatStore } from "@app/store/chat-store";
import { Sidebar } from "./Sidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  useAppStore.setState({ sidebarCollapsed: false, view: "home", progress: {} });
  useChatStore.setState({ panelTab: "chat" });
  useAppStore.setState({ chatOpen: false });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(Sidebar));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const button = (label: string) =>
  Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((item) => item.getAttribute("aria-label") === label);

describe("Sidebar", () => {
  it("offers New course on the My courses group and not on the built-in groups", () => {
    const newCourse = button("New course");
    expect(newCourse).toBeTruthy();
    const group = newCourse!.closest(".module-group");
    expect(group?.textContent).toContain("My courses");
    // Only one such affordance exists, and it belongs to the "mine" group.
    const all = Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-label="New course"]'));
    expect(all).toHaveLength(1);
  });

  it("opens the chat panel on the studio tab when New course is clicked", () => {
    const newCourse = button("New course")!;
    act(() => {
      newCourse.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(useAppStore.getState().chatOpen).toBe(true);
    expect(useChatStore.getState().panelTab).toBe("studio");
  });
});
