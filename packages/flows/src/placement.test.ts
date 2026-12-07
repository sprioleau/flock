import { describe, expect, it } from "vitest";
import { NEW_NODE_GAP, placeNewNode } from "./placement";

const size = { width: 300, height: 200 };
const anchor = { x: 0, y: 0, ...size };
const wideView = { x: -100, y: -100, width: 3000, height: 1500 };

describe("placeNewNode", () => {
  it("puts the new node a gap to the right of the node you were on, top edges aligned", () => {
    expect(placeNewNode({ boxes: [anchor], size, anchor, view: wideView })).toEqual({ x: 300 + NEW_NODE_GAP, y: 0 });
  });

  it("slides further right past a node already in that spot instead of stacking on it", () => {
    const neighbor = { x: 340, y: 40, ...size };
    expect(placeNewNode({ boxes: [anchor, neighbor], size, anchor, view: wideView })).toEqual({
      x: 340 + 300 + NEW_NODE_GAP,
      y: 0,
    });
  });

  it("goes below the node when the right side is out of view", () => {
    const narrowView = { x: -100, y: -100, width: 500, height: 1500 };
    expect(placeNewNode({ boxes: [anchor], size, anchor, view: narrowView })).toEqual({ x: 0, y: 200 + NEW_NODE_GAP });
  });

  it("never overlaps an existing node", () => {
    const boxes = [anchor, { x: 340, y: 0, ...size }, { x: 680, y: 0, ...size }, { x: 1020, y: 100, ...size }];
    const placed = placeNewNode({ boxes, size, anchor, view: wideView });
    for (const box of boxes) {
      const isOverlapping =
        placed.x < box.x + box.width && placed.x + size.width > box.x && placed.y < box.y + box.height && placed.y + size.height > box.y;
      expect(isOverlapping).toBe(false);
    }
  });
});
