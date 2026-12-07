import { FLOW_GRID_SIZE } from "./layout";
import type { FlowPosition, FlowSize } from "./model";

/*
  Where a new node goes. Like duplicating a frame in a design tool: the new
  node lands a fixed gap to the RIGHT of the node you were working on, top
  edges aligned, sliding further right past anything in the way. Only when
  that spot would sit past the right edge of what you can see does it go
  BELOW the node instead. The canvas itself has no edge.
*/

export const NEW_NODE_GAP = 40;

export type FlowBox = FlowPosition & FlowSize;

function overlaps(a: FlowBox, b: FlowBox): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function snap(value: number): number {
  return Math.round(value / FLOW_GRID_SIZE) * FLOW_GRID_SIZE;
}

function slide({ start, boxes, direction }: { start: FlowBox; boxes: FlowBox[]; direction: "right" | "down" }): FlowBox {
  let candidate = start;
  for (let attempt = 0; attempt < boxes.length + 1; attempt += 1) {
    const blocker = boxes.find((box) => overlaps(candidate, box));
    if (blocker === undefined) {
      return candidate;
    }
    candidate =
      direction === "right"
        ? { ...candidate, x: snap(blocker.x + blocker.width + NEW_NODE_GAP) }
        : { ...candidate, y: snap(blocker.y + blocker.height + NEW_NODE_GAP) };
  }
  return candidate;
}

export function placeNewNode({
  boxes,
  size,
  anchor,
  view,
}: {
  boxes: FlowBox[];
  size: FlowSize;
  /*
    The node the person was working on (selected, else the last one added).
  */
  anchor?: FlowBox;
  /*
    The visible part of the canvas, in canvas coordinates.
  */
  view?: FlowBox;
}): FlowPosition {
  if (anchor === undefined) {
    const center = view === undefined ? { x: 0, y: 0 } : { x: view.x + view.width / 2, y: view.y + view.height / 2 };
    const start = { x: snap(center.x - size.width / 2), y: snap(center.y - size.height / 2), ...size };
    const placed = slide({ start, boxes, direction: "right" });
    return { x: placed.x, y: placed.y };
  }
  const right = slide({
    start: { x: snap(anchor.x + anchor.width + NEW_NODE_GAP), y: anchor.y, ...size },
    boxes,
    direction: "right",
  });
  const isPastViewEdge = view !== undefined && right.x + right.width > view.x + view.width;
  if (!isPastViewEdge) {
    return { x: right.x, y: right.y };
  }
  const below = slide({
    start: { x: anchor.x, y: snap(anchor.y + anchor.height + NEW_NODE_GAP), ...size },
    boxes,
    direction: "down",
  });
  return { x: below.x, y: below.y };
}
