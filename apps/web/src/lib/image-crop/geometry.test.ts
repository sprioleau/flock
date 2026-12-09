import { describe, expect, it } from "vitest";
import {
  findMatchingCropPreset,
  fitRatioAround,
  fitRatioWithin,
  getActiveImageCrop,
  getFullCropRect,
  isFullCrop,
  moveCropRect,
  resizeCropRect,
  toCropFractions,
  toPixelRegion,
  type ResizeCropRectArgs,
} from "./geometry";

const image = { width: 1000, height: 500 };
const start = { x: 100, y: 100, width: 400, height: 200 };

function resize(overrides: Partial<ResizeCropRectArgs>) {
  return resizeCropRect({
    start,
    handle: "se",
    deltaX: 0,
    deltaY: 0,
    image,
    aspectRatio: null,
    isFromCenter: false,
    isSingleSide: false,
    minSize: 10,
    ...overrides,
  });
}

describe("resizeCropRect", () => {
  it("moves only the dragged corner's two edges when free", () => {
    expect(resize({ handle: "se", deltaX: 50, deltaY: 30 })).toEqual({ x: 100, y: 100, width: 450, height: 230 });
    expect(resize({ handle: "nw", deltaX: 50, deltaY: 30 })).toEqual({ x: 150, y: 130, width: 350, height: 170 });
  });

  it("never lets an edge leave the image", () => {
    expect(resize({ handle: "se", deltaX: 5000, deltaY: 5000 })).toEqual({ x: 100, y: 100, width: 900, height: 400 });
    expect(resize({ handle: "nw", deltaX: -5000, deltaY: -5000 })).toEqual({ x: 0, y: 0, width: 500, height: 300 });
  });

  it("stops at the minimum size instead of flipping inside out", () => {
    expect(resize({ handle: "e", deltaX: -1000, minSize: 20 })).toEqual({ x: 100, y: 100, width: 20, height: 200 });
  });

  it("grows both sides around the center with Option/Alt", () => {
    expect(resize({ handle: "e", deltaX: 50, isFromCenter: true })).toEqual({ x: 50, y: 100, width: 500, height: 200 });
  });

  it("holds the ratio from a corner, following the axis the pointer moved more", () => {
    const rect = resize({ handle: "se", deltaX: 200, deltaY: 10, aspectRatio: 2 });
    expect(rect).toEqual({ x: 100, y: 100, width: 600, height: 300 });
  });

  it("holds the ratio from a top-left corner, anchoring the bottom-right", () => {
    const rect = resize({ handle: "nw", deltaX: 100, deltaY: 0, aspectRatio: 2 });
    expect(rect.x + rect.width).toBe(500);
    expect(rect.y + rect.height).toBe(300);
    expect(rect.width / rect.height).toBeCloseTo(2);
    expect(rect.width).toBe(300);
  });

  it("caps a ratio-locked resize at the image edge without breaking the ratio", () => {
    const rect = resize({ handle: "se", deltaX: 5000, deltaY: 5000, aspectRatio: 2 });
    expect(rect.width / rect.height).toBeCloseTo(2);
    expect(rect.y + rect.height).toBeLessThanOrEqual(500);
    expect(rect.x + rect.width).toBeLessThanOrEqual(1000);
  });

  it("centers the other axis when an edge handle holds the ratio", () => {
    const rect = resize({ handle: "e", deltaX: 100, aspectRatio: 2 });
    expect(rect).toEqual({ x: 100, y: 75, width: 500, height: 250 });
  });

  it("moves only one side from a corner with Cmd/Ctrl, even with a ratio", () => {
    expect(resize({ handle: "se", deltaX: 80, deltaY: 20, isSingleSide: true, aspectRatio: 1 })).toEqual({
      x: 100,
      y: 100,
      width: 480,
      height: 200,
    });
    expect(resize({ handle: "se", deltaX: 5, deltaY: 40, isSingleSide: true })).toEqual({
      x: 100,
      y: 100,
      width: 400,
      height: 240,
    });
  });
});

describe("moveCropRect", () => {
  it("slides the crop but keeps it inside the image", () => {
    expect(moveCropRect({ start, deltaX: 9000, deltaY: -9000, image, isAxisLocked: false })).toEqual({
      x: 600,
      y: 0,
      width: 400,
      height: 200,
    });
  });

  it("keeps the move on the dominant axis with Shift", () => {
    expect(moveCropRect({ start, deltaX: 50, deltaY: 20, image, isAxisLocked: true })).toEqual({
      ...start,
      x: 150,
    });
  });
});

describe("ratio presets", () => {
  it("picks the largest rectangle the image can hold, centered on the current crop", () => {
    const square = fitRatioAround({ current: { x: 800, y: 0, width: 200, height: 500 }, image, ratio: 1 });
    expect(square).toEqual({ x: 500, y: 0, width: 500, height: 500 });
  });

  it("squares up inside an existing crop for the circle shape", () => {
    expect(fitRatioWithin({ within: { x: 0, y: 0, width: 1000, height: 500 }, ratio: 1 })).toEqual({
      x: 250,
      y: 0,
      width: 500,
      height: 500,
    });
  });
});

describe("saved crop records", () => {
  it("turns a pixel crop into fractions and back into a whole-pixel region", () => {
    const fractions = toCropFractions({ rect: { x: 250, y: 0, width: 500, height: 500 }, image });
    expect(fractions).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
    expect(toPixelRegion({ fractions, image: { width: 2000, height: 1000 } })).toEqual({
      left: 500,
      top: 0,
      width: 1000,
      height: 1000,
    });
  });

  it("keeps a pixel region inside the image even when rounding overshoots", () => {
    expect(toPixelRegion({ fractions: { x: 0.9999, y: 0, width: 0.5, height: 1 }, image })).toEqual({
      left: 999,
      top: 0,
      width: 1,
      height: 500,
    });
  });

  it("recognises a crop that keeps the whole image", () => {
    expect(isFullCrop({ x: 0, y: 0, width: 1, height: 1 })).toBe(true);
    expect(isFullCrop({ x: 0.1, y: 0, width: 0.9, height: 1 })).toBe(false);
  });

  it("ignores a crop record once something else has replaced the image", () => {
    const crop = { originalSrc: "https://a/full.png", croppedSrc: "https://a/cut.png", x: 0, y: 0, width: 0.5, height: 1 };
    expect(getActiveImageCrop({ src: "https://a/cut.png", crop })).toBe(crop);
    expect(getActiveImageCrop({ src: "https://a/new.png", crop })).toBeNull();
  });
});

describe("findMatchingCropPreset", () => {
  const image = { width: 1600, height: 900 };

  it("names the preset when the crop is that ratio's largest centered region", () => {
    const square = toCropFractions({ rect: fitRatioWithin({ within: getFullCropRect(image), ratio: 1 }), image });
    expect(findMatchingCropPreset({ fractions: square, image })).toBe("1:1");
  });

  it("stops being a preset once the box is moved by hand", () => {
    const square = fitRatioWithin({ within: getFullCropRect(image), ratio: 1 });
    const moved = toCropFractions({ rect: { ...square, x: square.x - 100 }, image });
    expect(findMatchingCropPreset({ fractions: moved, image })).toBeNull();
  });
});
