import { describe, expect, it } from "vitest";
import { EMAIL_CARD_THUMBNAIL_ASPECT } from "./email-card-thumbnail";
import {
  centerCropOffsetY,
  clampCropOffsetY,
  dragCropOffsetY,
  getCropBoxHeight,
  getMaxCropOffsetY,
  snapToNearestDraft,
  stepCropDraftIndex,
  stepCropOffsetY,
} from "./canvas-thumbnail-crop";

describe("getCropBoxHeight", () => {
  it("frames the box at the card's shape, taller than wide", () => {
    expect(getCropBoxHeight({ width: 240, aspect: EMAIL_CARD_THUMBNAIL_ASPECT })).toBe(300);
  });

  it("has no height before the column is measured", () => {
    expect(getCropBoxHeight({ width: 0, aspect: EMAIL_CARD_THUMBNAIL_ASPECT })).toBe(0);
  });
});

describe("getMaxCropOffsetY", () => {
  it("stops the box at the draft's bottom edge", () => {
    expect(getMaxCropOffsetY({ boxHeight: 300, draftHeight: 1200 })).toBe(0.75);
  });

  it("pins a draft shorter than the box to the top", () => {
    expect(getMaxCropOffsetY({ boxHeight: 300, draftHeight: 200 })).toBe(0);
  });
});

describe("clampCropOffsetY", () => {
  it("keeps the offset between the top and the furthest valid start", () => {
    expect(clampCropOffsetY({ offsetY: -0.2, maxOffsetY: 0.75 })).toBe(0);
    expect(clampCropOffsetY({ offsetY: 0.9, maxOffsetY: 0.75 })).toBe(0.75);
    expect(clampCropOffsetY({ offsetY: 0.4, maxOffsetY: 0.75 })).toBe(0.4);
  });

  it("falls back to the top for a value that is not a number", () => {
    expect(clampCropOffsetY({ offsetY: Number.NaN, maxOffsetY: 0.75 })).toBe(0);
  });
});

describe("dragCropOffsetY", () => {
  it("turns a drag in pixels into a share of the draft's height", () => {
    expect(
      dragCropOffsetY({ startOffsetY: 0.1, deltaPx: 120, draftHeight: 1200, maxOffsetY: 0.75 }),
    ).toBeCloseTo(0.2);
  });

  it("never drags past either end", () => {
    expect(
      dragCropOffsetY({ startOffsetY: 0.5, deltaPx: 2000, draftHeight: 1200, maxOffsetY: 0.75 }),
    ).toBe(0.75);
    expect(
      dragCropOffsetY({ startOffsetY: 0.1, deltaPx: -500, draftHeight: 1200, maxOffsetY: 0.75 }),
    ).toBe(0);
  });
});

describe("centerCropOffsetY", () => {
  it("centres the box on the clicked spot", () => {
    expect(
      centerCropOffsetY({ pointerY: 600, boxHeight: 300, draftHeight: 1200, maxOffsetY: 0.75 }),
    ).toBe(0.375);
  });
});

describe("snapToNearestDraft", () => {
  const columns = [
    { left: 0, width: 200 },
    { left: 240, width: 200 },
    { left: 480, width: 200 },
  ];

  it("picks the draft under the box", () => {
    expect(snapToNearestDraft({ x: 330, columns })).toBe(1);
  });

  it("never rests in the gap between drafts", () => {
    expect(snapToNearestDraft({ x: 225, columns })).toBe(1);
    expect(snapToNearestDraft({ x: 215, columns })).toBe(0);
  });

  it("clamps to the first or last draft when dragged past the ends", () => {
    expect(snapToNearestDraft({ x: -400, columns })).toBe(0);
    expect(snapToNearestDraft({ x: 5000, columns })).toBe(2);
  });

  it("has nowhere to snap with no drafts", () => {
    expect(snapToNearestDraft({ x: 100, columns: [] })).toBe(-1);
  });
});

describe("keyboard steps", () => {
  it("moves the box 5% of the draft per arrow press", () => {
    expect(stepCropOffsetY({ offsetY: 0.1, direction: "down", maxOffsetY: 0.75 })).toBe(0.15);
    expect(stepCropOffsetY({ offsetY: 0.1, direction: "up", maxOffsetY: 0.75 })).toBe(0.05);
  });

  it("stops at the ends instead of wrapping", () => {
    expect(stepCropOffsetY({ offsetY: 0.74, direction: "down", maxOffsetY: 0.75 })).toBe(0.75);
    expect(stepCropOffsetY({ offsetY: 0.02, direction: "up", maxOffsetY: 0.75 })).toBe(0);
  });

  it("switches drafts with left and right, stopping at the first and last", () => {
    expect(stepCropDraftIndex({ index: 0, direction: "right", draftCount: 3 })).toBe(1);
    expect(stepCropDraftIndex({ index: 2, direction: "right", draftCount: 3 })).toBe(2);
    expect(stepCropDraftIndex({ index: 0, direction: "left", draftCount: 3 })).toBe(0);
  });
});
