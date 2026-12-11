import { describe, expect, it } from "vitest";
import {
  applyOperation,
  checkDocumentIntegrity,
  createDemoDocument,
  ROOT_BLOCK_ID,
  type BlockId,
  type ColumnBlock,
  type ImageBlock,
  type RowBlock,
} from "@flock/email-sdk";
import { buildGridSectionOp, columnWidthPercents, measureGridCells, resolveGridInsertIndex, splitGutter } from "./grid-blocks";
import { buildGridFromPreset, findPresetById, rotateGridClockwise, type ImageGrid } from "./grid-model";

function filledGrid(presetId: string): ImageGrid {
  const preset = findPresetById(presetId)!;
  const count = preset.tracks.reduce((sum, track) => sum + track.cells.length, 0);
  return buildGridFromPreset(
    preset,
    Array.from({ length: count }, (_, index) => ({ url: `https://example.com/${index}.jpg`, alt: `Photo ${index}` })),
  );
}

function cellsFor(grid: ImageGrid) {
  return grid.tracks.flatMap((track, trackIndex) =>
    track.cells.map((cell, cellIndex) => ({ trackIndex, cellIndex, src: cell.image!.url, alt: cell.image!.alt })),
  );
}

const style = { gap: 8, padding: 12, radius: 6, lineColor: "#ffffff" };

describe("columnWidthPercents", () => {
  it("sums to exactly 100", () => {
    for (const shares of [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.4], [0.25, 0.25, 0.25, 0.25], [0.375, 0.375, 0.25]]) {
      const widths = columnWidthPercents({ shares, gap: 8, innerWidth: 576 });
      expect(Math.round(widths.reduce((sum, width) => sum + width, 0) * 100) / 100).toBe(100);
    }
  });

  it("leaves each photo its share once the gutters are taken off", () => {
    const innerWidth = 576;
    const gap = 8;
    const shares = [0.6, 0.4];
    const widths = columnWidthPercents({ shares, gap, innerWidth });
    const photoSpan = innerWidth - gap;
    widths.forEach((percent, index) => {
      const gutter = splitGutter({ gap, index, count: shares.length });
      const photo = (innerWidth * percent) / 100 - gutter.paddingLeft - gutter.paddingRight;
      expect(photo).toBeCloseTo(photoSpan * shares[index]!, 0);
    });
  });
});

describe("buildGridSectionOp", () => {
  it("inserts a columns grid as one row of columns with stacked photos", () => {
    const doc = createDemoDocument();
    const grid = filledGrid("lead-two");
    const op = buildGridSectionOp({ doc, grid, style, cells: cellsFor(grid), index: 1 });
    const result = applyOperation(doc, op);
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    expect(checkDocumentIntegrity(result.doc).errors).toEqual([]);
    const section = result.doc[op.section.id as BlockId]!;
    expect(result.doc[ROOT_BLOCK_ID]!.childrenIds[1]).toBe(section.id);
    expect(section.childrenIds).toHaveLength(1);
    const row = result.doc[section.childrenIds[0] as BlockId] as RowBlock;
    expect(row.properties).toMatchObject({ backgroundColor: "#ffffff", paddingTop: 12, paddingLeft: 12 });
    const columns = row.childrenIds.map((id) => result.doc[id as BlockId] as ColumnBlock);
    expect(columns.map((column) => column.childrenIds.length)).toEqual([1, 2]);
    const stacked = columns[1]!.childrenIds.map((id) => result.doc[id as BlockId] as ImageBlock);
    expect(stacked.map((image) => image.properties.paddingBottom)).toEqual([8, 0]);
    expect(stacked[0]!.properties.borderRadius).toBe(6);
  });

  it("inserts a rows grid as a row per track, spaced by the line width", () => {
    const doc = createDemoDocument();
    const grid = rotateGridClockwise(filledGrid("lead-two"));
    const op = buildGridSectionOp({ doc, grid, style: { ...style, lineColor: null }, cells: cellsFor(grid), index: 0 });
    const result = applyOperation(doc, op);
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    expect(checkDocumentIntegrity(result.doc).errors).toEqual([]);
    const rows = op.section.childrenIds.map((id) => result.doc[id as BlockId] as RowBlock);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.properties).toMatchObject({ paddingTop: 12, paddingBottom: 8 });
    expect(rows[1]!.properties).toMatchObject({ paddingTop: 0, paddingBottom: 12 });
    expect(rows[0]!.properties.backgroundColor).toBeUndefined();
  });
});

describe("measureGridCells", () => {
  it("gives every cell its pixel size", () => {
    const sizes = measureGridCells({ grid: filledGrid("pair"), style: { gap: 10, padding: 0 }, width: 600, height: 400 });
    expect(sizes).toEqual([
      { trackIndex: 0, cellIndex: 0, width: 295, height: 400 },
      { trackIndex: 1, cellIndex: 0, width: 295, height: 400 },
    ]);
  });
});

describe("resolveGridInsertIndex", () => {
  it("goes after the selected block's section, else at the end", () => {
    const doc = createDemoDocument();
    const sections = doc[ROOT_BLOCK_ID]!.childrenIds as BlockId[];
    const firstSection = doc[sections[0]!]!;
    const leaf = (firstSection.childrenIds[0] as BlockId | undefined) ?? firstSection.id;
    expect(resolveGridInsertIndex(doc, leaf)).toBe(1);
    expect(resolveGridInsertIndex(doc, null)).toBe(sections.length);
  });
});
