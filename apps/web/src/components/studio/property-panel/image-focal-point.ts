import type { ImageFocalPoint } from "@flock/email-sdk";

/*
  The crop position picker's nine cells: an alignment grid over the image.
  Each cell stores an exact focal point at the image's edges or centre
  (0, 0.5, 1), and the crop window centres on it then stops at the image's
  edges, so "top left" keeps the top-left corner in view. The stored value
  stays a free {x, y}, so an agent can still place it anywhere; the grid
  shows such a value on its nearest cell.
*/

const ROWS = [
  { y: 0, name: "top" },
  { y: 0.5, name: "middle" },
  { y: 1, name: "bottom" },
] as const;

const COLUMNS = [
  { x: 0, name: "left" },
  { x: 0.5, name: "centre" },
  { x: 1, name: "right" },
] as const;

function cellLabel(row: (typeof ROWS)[number]["name"], column: (typeof COLUMNS)[number]["name"]): string {
  if (row === "middle" && column === "centre") {
    return "Crop from centre";
  }
  return `Crop from ${row} ${column}`;
}

export interface FocalPointCell {
  point: ImageFocalPoint;
  label: string;
}

export const FOCAL_POINT_CELLS: ReadonlyArray<FocalPointCell> = ROWS.flatMap((row) =>
  COLUMNS.map((column) => ({ point: { x: column.x, y: row.y }, label: cellLabel(row.name, column.name) })),
);

const GRID_SIZE = 3;

/*
  The cell keyboard focus lands on while the picker is on Auto.
*/
export const CENTRE_CELL_INDEX = 4;

/*
  The cell closest to `point`, or null for an unset point (Auto).
*/
export function getNearestFocalCellIndex(point: ImageFocalPoint | undefined): number | null {
  if (point === undefined) {
    return null;
  }
  let nearestIndex = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  FOCAL_POINT_CELLS.forEach((cell, index) => {
    const distance = (cell.point.x - point.x) ** 2 + (cell.point.y - point.y) ** 2;
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = index;
    }
  });
  return nearestIndex;
}

/*
  The cell an arrow key moves to from `index` (stopping at the grid's
  edges), or null for any other key.
*/
export function moveFocalCell(index: number, key: string): number | null {
  const row = Math.floor(index / GRID_SIZE);
  const column = index % GRID_SIZE;
  switch (key) {
    case "ArrowUp":
      return Math.max(row - 1, 0) * GRID_SIZE + column;
    case "ArrowDown":
      return Math.min(row + 1, GRID_SIZE - 1) * GRID_SIZE + column;
    case "ArrowLeft":
      return row * GRID_SIZE + Math.max(column - 1, 0);
    case "ArrowRight":
      return row * GRID_SIZE + Math.min(column + 1, GRID_SIZE - 1);
    default:
      return null;
  }
}
