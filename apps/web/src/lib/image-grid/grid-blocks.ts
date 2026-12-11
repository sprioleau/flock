import {
  generateBlockId,
  ROOT_BLOCK_ID,
  type AddSectionOperation,
  type Block,
  type BlockId,
  type ColumnBlock,
  type EmailDocument,
  type ImageBlock,
  type RowBlock,
  type SectionBlock,
} from "@flock/email-sdk";
import { layoutGrid, type GridStyle } from "./grid-geometry";
import type { ImageGrid } from "./grid-model";

/*
  GRID → LIVE EMAIL BLOCKS.

  A grid becomes one section of plain rows, columns and image blocks, so it
  edits like any other layout once it is in the email and renders as tables
  in every client:

    columns grid   one row; a column per track; the track's photos stacked
                   inside it, each spaced from the next by the line width.
    rows grid      a row per track; a column per photo.

  The lines are padding: column padding splits each gap between neighbours
  (the renderer's own even split, so equal photos stay equal), image bottom
  padding spaces stacked photos, and the row's padding is the grid's outer
  padding. A line color is the row's background; transparent lines leave
  it unset, so the section shows through.

  Every photo arrives already cropped to its cell's exact proportion
  (`cells[i].src`), which is what makes the columns end level: email
  clients cannot crop, so the proportion has to be in the file.
*/

export interface GridBlockCell {
  trackIndex: number;
  cellIndex: number;
  src: string;
  alt: string;
  /*
    The crop record, so the crop tool can reopen on the original.
  */
  crop?: ImageBlock["properties"]["crop"];
}

type IdType = "section" | "row" | "column" | "image";

function createAllocator(doc: EmailDocument, random: () => number) {
  const taken = new Set<string>(Object.keys(doc));
  return (type: IdType): string => {
    for (let attempt = 0; attempt < 64; attempt += 1) {
      const id = generateBlockId(type, random);
      if (!taken.has(id)) {
        taken.add(id);
        return id;
      }
    }
    throw new Error(`Could not allocate a fresh ${type} id.`);
  };
}

/*
  The renderer's gutter split (render/styles.ts gutterPadding): column i
  takes i/count of a gap on its left and the rest of the gap on its right,
  so every column gives up the same width to the gaps.
*/
export function splitGutter({
  gap,
  index,
  count,
}: {
  gap: number;
  index: number;
  count: number;
}): { paddingLeft: number; paddingRight: number } {
  return {
    paddingLeft: Math.round((index * gap) / count),
    paddingRight: index === count - 1 ? 0 : gap - Math.round(((index + 1) * gap) / count),
  };
}

/*
  Column widths as percentages of the row (two decimals, summing to 100)
  such that, after each column gives up its even share of the gaps, the
  photo inside is `shares[i]` of the space the photos share.
*/
export function columnWidthPercents({
  shares,
  gap,
  innerWidth,
}: {
  shares: readonly number[];
  gap: number;
  innerWidth: number;
}): number[] {
  const count = shares.length;
  const photoSpan = innerWidth - gap * (count - 1);
  const lossPerColumn = (gap * (count - 1)) / count;
  const raw = shares.map((share) => ((photoSpan * share + lossPerColumn) / innerWidth) * 100);
  const rounded = raw.map((value) => Math.floor(value * 100) / 100);
  const remainder = Math.round((100 - rounded.reduce((sum, value) => sum + value, 0)) * 100) / 100;
  rounded[0] = Math.round((rounded[0]! + remainder) * 100) / 100;
  return rounded;
}

export function buildGridSectionOp({
  doc,
  grid,
  style,
  cells,
  index,
  width = 600,
  random = Math.random,
}: {
  doc: EmailDocument;
  grid: ImageGrid;
  style: GridStyle;
  cells: readonly GridBlockCell[];
  index: number;
  width?: number;
  random?: () => number;
}): AddSectionOperation {
  const allocate = createAllocator(doc, random);
  const sectionId = allocate("section") as BlockId;
  const children: Block[] = [];
  const rowIds: BlockId[] = [];
  const { gap, padding, radius, lineColor } = style;
  const innerWidth = width - padding * 2;
  const background = lineColor === null ? {} : { backgroundColor: lineColor };
  const cellAt = (trackIndex: number, cellIndex: number) =>
    cells.find((cell) => cell.trackIndex === trackIndex && cell.cellIndex === cellIndex);

  function imageBlock({
    parentId,
    trackIndex,
    cellIndex,
    paddingBottom,
  }: {
    parentId: BlockId;
    trackIndex: number;
    cellIndex: number;
    paddingBottom: number;
  }): ImageBlock | null {
    const cell = cellAt(trackIndex, cellIndex);
    if (cell === undefined) {
      return null;
    }
    return {
      id: allocate("image") as BlockId,
      type: "image",
      parentId,
      childrenIds: [],
      properties: {
        src: cell.src,
        alt: cell.alt,
        paddingTop: 0,
        paddingRight: 0,
        paddingBottom,
        paddingLeft: 0,
        ...(radius > 0 ? { borderRadius: radius } : {}),
        ...(cell.crop !== undefined ? { crop: cell.crop } : {}),
      },
    } as ImageBlock;
  }

  function columnBlock({
    rowId,
    widthPercent,
    gutter,
  }: {
    rowId: BlockId;
    widthPercent: number;
    gutter: { paddingLeft: number; paddingRight: number };
  }): ColumnBlock {
    return {
      id: allocate("column") as BlockId,
      type: "column",
      parentId: rowId,
      childrenIds: [],
      properties: { widthPercent, verticalAlign: "top", paddingTop: 0, paddingBottom: 0, ...gutter },
    } as ColumnBlock;
  }

  function rowBlock(paddingTop: number, paddingBottom: number): RowBlock {
    return {
      id: allocate("row") as BlockId,
      type: "row",
      parentId: sectionId,
      childrenIds: [],
      properties: { ...background, paddingTop, paddingBottom, paddingLeft: padding, paddingRight: padding },
    } as RowBlock;
  }

  if (grid.orientation === "columns") {
    const row = rowBlock(padding, padding);
    const widths = columnWidthPercents({ shares: grid.tracks.map((track) => track.size), gap, innerWidth });
    const rowChildren: Block[] = [];
    grid.tracks.forEach((track, trackIndex) => {
      const column = columnBlock({
        rowId: row.id,
        widthPercent: widths[trackIndex]!,
        gutter: splitGutter({ gap, index: trackIndex, count: grid.tracks.length }),
      });
      const leaves = track.cells.flatMap((_, cellIndex) => {
        const image = imageBlock({
          parentId: column.id,
          trackIndex,
          cellIndex,
          paddingBottom: cellIndex < track.cells.length - 1 ? gap : 0,
        });
        return image === null ? [] : [image];
      });
      column.childrenIds = leaves.map((leaf) => leaf.id);
      row.childrenIds.push(column.id);
      rowChildren.push(column, ...leaves);
    });
    rowIds.push(row.id);
    children.push(row, ...rowChildren);
  } else {
    grid.tracks.forEach((track, trackIndex) => {
      const isFirst = trackIndex === 0;
      const isLast = trackIndex === grid.tracks.length - 1;
      const row = rowBlock(isFirst ? padding : 0, isLast ? padding : gap);
      const widths = columnWidthPercents({ shares: track.cells.map((cell) => cell.size), gap, innerWidth });
      const rowChildren: Block[] = [];
      track.cells.forEach((_, cellIndex) => {
        const column = columnBlock({
          rowId: row.id,
          widthPercent: widths[cellIndex]!,
          gutter: splitGutter({ gap, index: cellIndex, count: track.cells.length }),
        });
        const image = imageBlock({ parentId: column.id, trackIndex, cellIndex, paddingBottom: 0 });
        column.childrenIds = image === null ? [] : [image.id];
        row.childrenIds.push(column.id);
        rowChildren.push(column, ...(image === null ? [] : [image]));
      });
      rowIds.push(row.id);
      children.push(row, ...rowChildren);
    });
  }

  const section: SectionBlock = {
    id: sectionId,
    type: "section",
    parentId: ROOT_BLOCK_ID,
    childrenIds: rowIds,
    properties: {},
  } as SectionBlock;
  return { name: "addSection", section, index, children };
}

/*
  The pixel size each cell's photo must be cropped to, in reading order:
  laid out at the email's width so the proportions match what the email
  will show.
*/
export function measureGridCells({
  grid,
  style,
  width,
  height,
}: {
  grid: ImageGrid;
  style: Pick<GridStyle, "gap" | "padding">;
  width: number;
  height: number;
}): Array<{ trackIndex: number; cellIndex: number; width: number; height: number }> {
  return layoutGrid({ grid, style, width, height }).cells.map((cell) => ({
    trackIndex: cell.trackIndex,
    cellIndex: cell.cellIndex,
    width: cell.rect.width,
    height: cell.rect.height,
  }));
}

/*
  Where a new grid section goes: right after the section holding the
  selected block, else at the end of the email.
*/
export function resolveGridInsertIndex(doc: EmailDocument, selectedBlockId: BlockId | null): number {
  const root = doc[ROOT_BLOCK_ID];
  const sectionIds: readonly string[] = root?.childrenIds ?? [];
  let blockId: BlockId | null = selectedBlockId;
  while (blockId !== null) {
    const block = doc[blockId];
    if (block === undefined) {
      break;
    }
    if (block.type === "section") {
      const position = sectionIds.indexOf(block.id);
      return position === -1 ? sectionIds.length : position + 1;
    }
    blockId = (block.parentId as BlockId | null) ?? null;
  }
  return sectionIds.length;
}
