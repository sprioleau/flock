import { describe, expect, it } from "vitest";
import { computeAlignmentSnap } from "./flow-alignment";

const other = { x: 0, y: 0, width: 100, height: 100 };

describe("computeAlignmentSnap", () => {
  it("snaps a near left edge onto another node's left edge and draws a guide", () => {
    const snap = computeAlignmentSnap({ moving: { x: 5, y: 300, width: 80, height: 50 }, others: [other], threshold: 8 });
    expect(snap.dx).toBe(-5);
    expect(snap.dy).toBe(0);
    expect(snap.guides).toEqual([{ axis: "x", at: 0, from: 0, to: 350 }]);
  });

  it("lines up centers and tops on both axes at once", () => {
    const snap = computeAlignmentSnap({ moving: { x: 213, y: 3, width: 100, height: 40 }, others: [other, { x: 200, y: 400, width: 120, height: 60 }], threshold: 8 });
    expect(snap.dx).toBe(-3);
    expect(snap.dy).toBe(-3);
    expect(snap.guides.map((guide) => guide.axis)).toEqual(["x", "y"]);
  });

  it("leaves a node alone when nothing is close", () => {
    expect(computeAlignmentSnap({ moving: { x: 500, y: 500, width: 10, height: 10 }, others: [other], threshold: 8 })).toEqual({
      dx: 0,
      dy: 0,
      guides: [],
    });
  });
});
