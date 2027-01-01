import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { CourseCheckpoint } from "@app/lib/course-validator/types";
import { CheckpointPreview } from "./CheckpointPreview";

afterEach(cleanup);

const checkpoint: CourseCheckpoint[] = [
  { prompt: "What happens when the slider rises?", options: ["The line rises", "The line falls", "Nothing changes"], answer: 0, explanation: "The readout tracks the control.", objective: 0 },
  { prompt: "Where does the lab stop matching a real model?", options: ["It never does", "It uses a fixed toy dataset", "It runs too fast"], answer: 1, explanation: "A fixed dataset cannot show what larger data does.", objective: 1 },
];

describe("CheckpointPreview", () => {
  it("hides every answer until that question is revealed", () => {
    render(<CheckpointPreview checkpoint={checkpoint} objectives={["Read the pattern", "Name the limits"]} />);
    expect(screen.getByText("What happens when the slider rises?")).toBeTruthy();
    expect(screen.getByText("Objective 1 · Read the pattern")).toBeTruthy();
    expect(screen.queryByText(/Correct:/)).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /reveal/i })[0]);
    expect(screen.getByText(/Correct: The line rises/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /reveal/i })).toHaveLength(1);
  });

  it("shows the explanation once revealed", () => {
    render(<CheckpointPreview checkpoint={checkpoint} objectives={["Read the pattern", "Name the limits"]} />);
    fireEvent.click(screen.getAllByRole("button", { name: /reveal/i })[1]);
    expect(screen.getByText("A fixed dataset cannot show what larger data does.")).toBeTruthy();
  });
});
