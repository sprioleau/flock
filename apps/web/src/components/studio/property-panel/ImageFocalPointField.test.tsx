import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ImageFocalPointField } from "./ImageFocalPointField";
import { FOCAL_POINT_CELLS, getNearestFocalCellIndex, moveFocalCell } from "./image-focal-point";

function renderField(value: { x: number; y: number } | undefined) {
  return renderToStaticMarkup(
    <ImageFocalPointField src="https://cdn.test/portrait.jpg" value={value} onCommit={() => {}} />,
  );
}

function buttonFor(markup: string, label: string): string {
  const match = new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`).exec(markup);
  return match?.[0] ?? "";
}

const CELL_LABELS = [
  "Crop from top left",
  "Crop from top centre",
  "Crop from top right",
  "Crop from middle left",
  "Crop from centre",
  "Crop from middle right",
  "Crop from bottom left",
  "Crop from bottom centre",
  "Crop from bottom right",
];

describe("ImageFocalPointField", () => {
  it("offers all nine crop positions as labelled buttons over the image, plus Auto", () => {
    const markup = renderField(undefined);
    for (const label of CELL_LABELS) {
      expect(buttonFor(markup, label), label).not.toBe("");
    }
    expect(markup).toContain('src="https://cdn.test/portrait.jpg"');
    expect(markup).toMatch(/<button[^>]*>Auto<\/button>/);
  });

  it("shows Auto chosen, and no cell, when the image has no focal point", () => {
    const markup = renderField(undefined);
    expect(markup).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Auto<\/button>/);
    for (const label of CELL_LABELS) {
      expect(buttonFor(markup, label)).toContain('aria-checked="false"');
    }
  });

  it("highlights the cell nearest an off-grid focal point", () => {
    const markup = renderField({ x: 0.1, y: 0.2 });
    expect(buttonFor(markup, "Crop from top left")).toContain('aria-checked="true"');
    expect(buttonFor(markup, "Crop from centre")).toContain('aria-checked="false"');
    expect(markup).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Auto<\/button>/);
  });

  it("keeps a single tab stop on the grid, on the chosen cell", () => {
    const markup = renderField({ x: 1, y: 1 });
    expect(buttonFor(markup, "Crop from bottom right")).toContain('tabindex="0"');
    expect(markup.match(/tabindex="0"/g)).toHaveLength(1);
  });
});

describe("focal grid cells", () => {
  it("map to the image's edges and centre, so a cell is an exact focal point", () => {
    expect(FOCAL_POINT_CELLS.map((cell) => cell.point)).toEqual([
      { x: 0, y: 0 },
      { x: 0.5, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 0.5 },
      { x: 0.5, y: 0.5 },
      { x: 1, y: 0.5 },
      { x: 0, y: 1 },
      { x: 0.5, y: 1 },
      { x: 1, y: 1 },
    ]);
  });

  it("find no cell for an unset focal point", () => {
    expect(getNearestFocalCellIndex(undefined)).toBeNull();
    expect(getNearestFocalCellIndex({ x: 0.7, y: 0.9 })).toBe(7);
  });

  it("move with the arrow keys and stop at the grid's edges", () => {
    expect(moveFocalCell(4, "ArrowUp")).toBe(1);
    expect(moveFocalCell(4, "ArrowRight")).toBe(5);
    expect(moveFocalCell(4, "ArrowDown")).toBe(7);
    expect(moveFocalCell(4, "ArrowLeft")).toBe(3);
    expect(moveFocalCell(0, "ArrowUp")).toBe(0);
    expect(moveFocalCell(2, "ArrowRight")).toBe(2);
    expect(moveFocalCell(6, "ArrowDown")).toBe(6);
    expect(moveFocalCell(3, "ArrowLeft")).toBe(3);
    expect(moveFocalCell(4, "Enter")).toBeNull();
  });
});
