import { describe, expect, it } from "vitest";
import { moveFrame } from "./AnimateImagesField";

describe("moveFrame", () => {
  it("swaps a frame with its neighbor", () => {
    expect(moveFrame(["a", "b", "c"], { index: 1, offset: -1 })).toEqual(["b", "a", "c"]);
    expect(moveFrame(["a", "b", "c"], { index: 1, offset: 1 })).toEqual(["a", "c", "b"]);
  });

  it("leaves the order alone at either end", () => {
    expect(moveFrame(["a", "b"], { index: 0, offset: -1 })).toEqual(["a", "b"]);
    expect(moveFrame(["a", "b"], { index: 1, offset: 1 })).toEqual(["a", "b"]);
  });
});
