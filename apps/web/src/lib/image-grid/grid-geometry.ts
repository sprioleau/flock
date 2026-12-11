import type { GridCellAddress, ImageGrid } from "./grid-model";

/*
  IMAGE GRID GEOMETRY — fractions to pixels.

  One function lays a grid out in a box: where each cell sits, and where
  every line between cells runs, so the studio's canvas, the baked PNG and
  the live email blocks all agree to the pixel.

  `gap` is the width of the lines between cells and `padding` the band
  around the outside; both show the line color (or the section behind,
  when the lines are transparent).
*/

export interface GridStyle {
  gap: number;
  padding: number;
  radius: number;
  /*
    null is transparent: the lines take on whatever is behind the grid.
  */
  lineColor: string | null;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CellLayout extends GridCellAddress {
  rect: Rect;
}

/*
  A line between two tracks (a "track" line) or between two cells of one
  track (a "cell" line). `axis` says which way it is dragged: "x" lines run
  top to bottom and move left and right; "y" lines run across and move up
  and down. `rect` is the gap itself.
*/
export interface TrackLineLayout {
  kind: "track";
  boundaryIndex: number;
  axis: "x" | "y";
  rect: Rect;
}

export interface CellLineLayout {
  kind: "cell";
  trackIndex: number;
  boundaryIndex: number;
  axis: "x" | "y";
  rect: Rect;
}

/*
  Where a cell line meets a track line: dragging it moves both at once.
*/
export interface JunctionLayout {
  trackBoundaryIndex: number;
  trackIndex: number;
  cellBoundaryIndex: number;
  x: number;
  y: number;
}

export interface GridLayout {
  width: number;
  height: number;
  /*
    The length tracks share along the grid's main axis, and the length a
    track's cells share across it, both with lines and padding taken off:
    the denominators that turn a drag in pixels into a change of size.
  */
  trackSpan: number;
  cellSpans: number[];
  cells: CellLayout[];
  trackLines: TrackLineLayout[];
  cellLines: CellLineLayout[];
  junctions: JunctionLayout[];
}

export function layoutGrid({
  grid,
  style,
  width,
  height,
}: {
  grid: ImageGrid;
  style: Pick<GridStyle, "gap" | "padding">;
  width: number;
  height: number;
}): GridLayout {
  const { gap, padding } = style;
  const isColumns = grid.orientation === "columns";
  /*
    Work in (main, cross) coordinates — main runs across the tracks, cross
    along them — then map back to x and y once.
  */
  const mainLength = isColumns ? width : height;
  const crossLength = isColumns ? height : width;
  const trackCount = grid.tracks.length;
  const trackSpan = Math.max(0, mainLength - padding * 2 - gap * (trackCount - 1));
  const toRect = ({ main, cross, mainSize, crossSize }: { main: number; cross: number; mainSize: number; crossSize: number }): Rect =>
    isColumns
      ? { x: main, y: cross, width: mainSize, height: crossSize }
      : { x: cross, y: main, width: crossSize, height: mainSize };

  const cells: CellLayout[] = [];
  const trackLines: TrackLineLayout[] = [];
  const cellLines: CellLineLayout[] = [];
  const junctions: JunctionLayout[] = [];
  const cellSpans: number[] = [];
  const trackStarts: number[] = [];
  const trackSizes: number[] = [];
  const cellLineCentres: Array<Array<number>> = [];

  let main = padding;
  grid.tracks.forEach((track, trackIndex) => {
    const trackSize = trackSpan * track.size;
    trackStarts.push(main);
    trackSizes.push(trackSize);
    const cellSpan = Math.max(0, crossLength - padding * 2 - gap * (track.cells.length - 1));
    cellSpans.push(cellSpan);
    const centres: number[] = [];
    let cross = padding;
    track.cells.forEach((cell, cellIndex) => {
      const cellSize = cellSpan * cell.size;
      cells.push({ trackIndex, cellIndex, rect: toRect({ main, cross, mainSize: trackSize, crossSize: cellSize }) });
      cross += cellSize;
      if (cellIndex < track.cells.length - 1) {
        cellLines.push({
          kind: "cell",
          trackIndex,
          boundaryIndex: cellIndex,
          axis: isColumns ? "y" : "x",
          rect: toRect({ main, cross, mainSize: trackSize, crossSize: gap }),
        });
        centres.push(cross + gap / 2);
        cross += gap;
      }
    });
    cellLineCentres.push(centres);
    main += trackSize;
    if (trackIndex < trackCount - 1) {
      trackLines.push({
        kind: "track",
        boundaryIndex: trackIndex,
        axis: isColumns ? "x" : "y",
        rect: toRect({ main, cross: padding, mainSize: gap, crossSize: crossLength - padding * 2 }),
      });
      main += gap;
    }
  });

  /*
    A junction sits where a cell line touches a track line: on either side
    of the track line, every cell line of the neighbouring track ends on it.
  */
  trackLines.forEach((line) => {
    const lineCentre = trackStarts[line.boundaryIndex]! + trackSizes[line.boundaryIndex]! + gap / 2;
    [line.boundaryIndex, line.boundaryIndex + 1].forEach((trackIndex) => {
      cellLineCentres[trackIndex]!.forEach((cellCentre, cellBoundaryIndex) => {
        junctions.push({
          trackBoundaryIndex: line.boundaryIndex,
          trackIndex,
          cellBoundaryIndex,
          x: isColumns ? lineCentre : cellCentre,
          y: isColumns ? cellCentre : lineCentre,
        });
      });
    });
  });

  return { width, height, trackSpan, cellSpans, cells, trackLines, cellLines, junctions };
}

/*
  The smallest share a drag may leave a piece of a line, so no cell gets
  thinner than `minPixels` (or half the line, when the line is short).
*/
export function minShareForSpan(span: number, minPixels: number): number {
  if (span <= 0) {
    return 0.5;
  }
  return Math.min(0.5, minPixels / span);
}

/*
  Grid proportions offered in the studio, width over height.
*/
export const GRID_ASPECTS = [
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
] as const;

export type GridAspectId = (typeof GRID_ASPECTS)[number]["id"];

export function getGridAspectRatio(id: GridAspectId): number {
  return GRID_ASPECTS.find((aspect) => aspect.id === id)?.ratio ?? 3 / 2;
}

/*
  The cover crop for an image of natural size `source` shown in `target`,
  centred on the focal point and slid back inside the image. Fractions of
  the source, the same convention as the crop tool.
*/
export function coverCrop({
  source,
  target,
  focalPoint = { x: 0.5, y: 0.5 },
}: {
  source: { width: number; height: number };
  target: { width: number; height: number };
  focalPoint?: { x: number; y: number };
}): { x: number; y: number; width: number; height: number } {
  const sourceRatio = source.width / source.height;
  const targetRatio = target.width / target.height;
  let width = 1;
  let height = 1;
  if (sourceRatio > targetRatio) {
    width = targetRatio / sourceRatio;
  } else {
    height = sourceRatio / targetRatio;
  }
  const x = Math.min(1 - width, Math.max(0, focalPoint.x - width / 2));
  const y = Math.min(1 - height, Math.max(0, focalPoint.y - height / 2));
  return { x, y, width, height };
}
