import { describe, expect, it } from "vitest";
import { frameTileWidth, moveFrame } from "./AnimateImagesField";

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

describe("frameTileWidth", () => {
  it("gives every tile frame 1's shape at one height", () => {
    expect(frameTileWidth(16 / 10)).toBe(77);
    expect(frameTileWidth(1)).toBe(48);
    expect(frameTileWidth(5 / 6)).toBe(40);
  });

  it("stays square until frame 1 has loaded, and clamps extreme shapes", () => {
    expect(frameTileWidth(null)).toBe(48);
    expect(frameTileWidth(Number.NaN)).toBe(48);
    expect(frameTileWidth(4)).toBe(86);
    expect(frameTileWidth(0.2)).toBe(29);
  });
});
