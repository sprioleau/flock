import { describe, expect, it } from "vitest";
import { coverCrop, layoutGrid, minShareForSpan } from "./grid-geometry";
import { buildGridFromPreset, findPresetById, rotateGridClockwise } from "./grid-model";

describe("layoutGrid", () => {
  it("lays a lead + 2 grid out with lines and padding taken off", () => {
    const grid = buildGridFromPreset(findPresetById("lead-two")!);
    const layout = layoutGrid({ grid, style: { gap: 10, padding: 5 }, width: 600, height: 400 });
    expect(layout.trackSpan).toBe(600 - 10 - 10);
    const [lead, top, bottom] = layout.cells;
    expect(lead!.rect).toEqual({ x: 5, y: 5, width: 348, height: 390 });
    expect(top!.rect.x).toBeCloseTo(363);
    expect(top!.rect.width).toBeCloseTo(232);
    expect(top!.rect.height).toBeCloseTo(190);
    expect(bottom!.rect.y).toBeCloseTo(205);
    expect(bottom!.rect.y + bottom!.rect.height).toBeCloseTo(395);
  });

  it("names the dragging axis of every line and puts a junction where lines meet", () => {
    const grid = buildGridFromPreset(findPresetById("lead-two")!);
    const layout = layoutGrid({ grid, style: { gap: 10, padding: 0 }, width: 600, height: 400 });
    expect(layout.trackLines).toHaveLength(1);
    expect(layout.trackLines[0]!.axis).toBe("x");
    expect(layout.cellLines).toHaveLength(1);
    expect(layout.cellLines[0]!.axis).toBe("y");
    expect(layout.junctions).toEqual([
      { trackBoundaryIndex: 0, trackIndex: 1, cellBoundaryIndex: 0, x: 359, y: 200 },
    ]);
  });

  it("swaps axes for a rows grid", () => {
    const rows = rotateGridClockwise(buildGridFromPreset(findPresetById("lead-two")!));
    const layout = layoutGrid({ grid: rows, style: { gap: 0, padding: 0 }, width: 600, height: 400 });
    expect(layout.trackLines[0]!.axis).toBe("y");
    expect(layout.cellLines[0]!.axis).toBe("x");
    expect(layout.cells[0]!.rect).toEqual({ x: 0, y: 0, width: 600, height: 240 });
  });
});

describe("minShareForSpan", () => {
  it("caps at half the line", () => {
    expect(minShareForSpan(500, 50)).toBeCloseTo(0.1);
    expect(minShareForSpan(60, 50)).toBe(0.5);
  });
});

describe("coverCrop", () => {
  it("crops the sides of a wide photo into a square, centred on the focal point", () => {
    expect(coverCrop({ source: { width: 2000, height: 1000 }, target: { width: 100, height: 100 } })).toEqual({
      x: 0.25,
      y: 0,
      width: 0.5,
      height: 1,
    });
    expect(coverCrop({ source: { width: 2000, height: 1000 }, target: { width: 100, height: 100 }, focalPoint: { x: 0.95, y: 0.5 } }).x).toBe(0.5);
  });

  it("crops the top and bottom of a tall photo into a wide tile", () => {
    const crop = coverCrop({ source: { width: 1000, height: 2000 }, target: { width: 200, height: 100 }, focalPoint: { x: 0.5, y: 0 } });
    expect(crop).toEqual({ x: 0, y: 0, width: 1, height: 0.25 });
  });
});
