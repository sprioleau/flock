import type { ImageBlock } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import {
  cornerShapePatch,
  getCanRotateShape,
  presetShapePatch,
  resetShapePatch,
  rotateShapePatch,
} from "./image-shape-editing";

const SIZING = { cornerRadius: 0, displayWidth: 400 };

function props(overrides: Partial<ImageBlock["properties"]> = {}): ImageBlock["properties"] {
  return { src: "https://cdn.test/photo.jpg", alt: "", ...overrides };
}

describe("presetShapePatch", () => {
  it("starts a preset fresh: no turn, no fine-tuned corners", () => {
    expect(presetShapePatch("leaf")).toEqual({ shape: "leaf", shapeRotation: undefined, shapeCorners: undefined });
  });

  it("clears the shape for Rectangle", () => {
    expect(presetShapePatch("rectangle").shape).toBeUndefined();
  });
});

describe("rotateShapePatch", () => {
  it("turns a preset a quarter clockwise, back to unset after a full turn", () => {
    expect(rotateShapePatch(props({ shape: "leaf" })).shapeRotation).toBe(90);
    expect(rotateShapePatch(props({ shape: "leaf", shapeRotation: 180 })).shapeRotation).toBe(270);
    expect(rotateShapePatch(props({ shape: "leaf", shapeRotation: 270 })).shapeRotation).toBeUndefined();
  });

  it("turns fine-tuned corners with the shape, since they are stored as shown", () => {
    const patch = rotateShapePatch(
      props({ shape: "arch-top", shapeCorners: { topLeft: 10, topRight: 20, bottomRight: 30, bottomLeft: 40 } }),
    );
    expect(patch.shapeCorners).toEqual({ topLeft: 40, topRight: 10, bottomRight: 20, bottomLeft: 30 });
    expect(patch.shapeRotation).toBe(90);
    expect(patch.shape).toBe("arch-top");
  });

  it("stores no rotation on a rectangle (there is no proportion to turn)", () => {
    const patch = rotateShapePatch(props({ shapeCorners: { topLeft: 50, topRight: 0, bottomRight: 0, bottomLeft: 0 } }));
    expect(patch.shapeRotation).toBeUndefined();
    expect(patch.shapeCorners).toEqual({ topLeft: 0, topRight: 50, bottomRight: 0, bottomLeft: 0 });
  });
});

describe("getCanRotateShape", () => {
  it("is off where a turn changes nothing", () => {
    expect(getCanRotateShape(props())).toBe(false);
    expect(getCanRotateShape(props({ shape: "circle" }))).toBe(false);
    expect(getCanRotateShape(props({ shape: "pill" }))).toBe(false);
    expect(getCanRotateShape(props({ shape: "soft" }))).toBe(false);
    expect(
      getCanRotateShape(props({ shapeCorners: { topLeft: 30, topRight: 30, bottomRight: 30, bottomLeft: 30 } })),
    ).toBe(false);
  });

  it("is on for every asymmetric shape", () => {
    for (const shape of ["arch-top", "arch-bottom", "leaf", "leaf-mirrored", "tab", "drop"] as const) {
      expect(getCanRotateShape(props({ shape })), shape).toBe(true);
    }
  });
});

describe("cornerShapePatch", () => {
  it("turns the preset into Custom, starting from its corners as shown", () => {
    const patch = cornerShapePatch({
      properties: props({ shape: "leaf", shapeRotation: 90 }),
      corner: "topLeft",
      value: 25,
      sizing: SIZING,
    });
    expect(patch).toEqual({
      shape: "leaf",
      shapeRotation: 90,
      shapeCorners: { topLeft: 25, topRight: 80, bottomRight: 0, bottomLeft: 80 },
    });
  });

  it("reads a px corner radius as a roundness of the image's width", () => {
    const patch = cornerShapePatch({
      properties: props({ shape: "arch-top" }),
      corner: "topLeft",
      value: 60,
      sizing: { cornerRadius: 20, displayWidth: 400 },
    });
    expect(patch.shapeCorners).toEqual({ topLeft: 60, topRight: 100, bottomRight: 10, bottomLeft: 10 });
  });

  it("goes back to the preset when the corners land on its own", () => {
    const patch = cornerShapePatch({
      properties: props({ shape: "leaf", shapeCorners: { topLeft: 80, topRight: 0, bottomRight: 70, bottomLeft: 0 } }),
      corner: "bottomRight",
      value: 80,
      sizing: SIZING,
    });
    expect(patch.shapeCorners).toBeUndefined();
  });

  it("clamps to 0..100", () => {
    const patch = cornerShapePatch({ properties: props({ shape: "leaf" }), corner: "topRight", value: 140, sizing: SIZING });
    expect(patch.shapeCorners?.topRight).toBe(100);
  });
});

describe("resetShapePatch", () => {
  it("drops the fine-tuning and keeps the shape and its turn", () => {
    expect(
      resetShapePatch(
        props({ shape: "tab", shapeRotation: 180, shapeCorners: { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 } }),
      ),
    ).toEqual({ shape: "tab", shapeRotation: 180, shapeCorners: undefined });
  });
});
