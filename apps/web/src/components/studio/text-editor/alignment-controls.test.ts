import { describe, expect, it } from "vitest";
import { getNextAlignmentIndex } from "./alignment-controls";

describe("alignment segmented control keyboard", () => {
  it("moves right and left through left, center and right, wrapping at the ends", () => {
    expect(getNextAlignmentIndex({ index: 0, key: "ArrowRight", count: 3 })).toBe(1);
    expect(getNextAlignmentIndex({ index: 2, key: "ArrowRight", count: 3 })).toBe(0);
    expect(getNextAlignmentIndex({ index: 0, key: "ArrowLeft", count: 3 })).toBe(2);
  });

  it("jumps to the ends with Home and End", () => {
    expect(getNextAlignmentIndex({ index: 1, key: "Home", count: 3 })).toBe(0);
    expect(getNextAlignmentIndex({ index: 1, key: "End", count: 3 })).toBe(2);
  });

  it("leaves Enter, Space and Escape to the buttons and the popover", () => {
    for (const key of ["Enter", " ", "Escape", "a"]) {
      expect(getNextAlignmentIndex({ index: 1, key, count: 3 })).toBeNull();
    }
  });
});
