/*
  Shift-drag alignment: while Shift is held, a dragged node snaps so one of
  its edges or its center lines up with an edge or center of a nearby node,
  and a guide line shows what it lined up with.
*/

export type AlignmentBox = { x: number; y: number; width: number; height: number };

export type AlignmentGuide =
  | { axis: "x"; at: number; from: number; to: number }
  | { axis: "y"; at: number; from: number; to: number };

export type AlignmentSnap = { dx: number; dy: number; guides: AlignmentGuide[] };

function stops(start: number, size: number): number[] {
  return [start, start + size / 2, start + size];
}

/*
  The closest line-up on each axis within `threshold` (in canvas units),
  as the shift to apply to the moving box plus the guides to draw.
*/
export function computeAlignmentSnap({
  moving,
  others,
  threshold,
}: {
  moving: AlignmentBox;
  others: readonly AlignmentBox[];
  threshold: number;
}): AlignmentSnap {
  let bestX: { delta: number; at: number } | null = null;
  let bestY: { delta: number; at: number } | null = null;
  const movingXs = stops(moving.x, moving.width);
  const movingYs = stops(moving.y, moving.height);
  for (const other of others) {
    for (const target of stops(other.x, other.width)) {
      for (const own of movingXs) {
        const delta = target - own;
        if (Math.abs(delta) <= threshold && (bestX === null || Math.abs(delta) < Math.abs(bestX.delta))) {
          bestX = { delta, at: target };
        }
      }
    }
    for (const target of stops(other.y, other.height)) {
      for (const own of movingYs) {
        const delta = target - own;
        if (Math.abs(delta) <= threshold && (bestY === null || Math.abs(delta) < Math.abs(bestY.delta))) {
          bestY = { delta, at: target };
        }
      }
    }
  }
  const dx = bestX?.delta ?? 0;
  const dy = bestY?.delta ?? 0;
  const snapped = { ...moving, x: moving.x + dx, y: moving.y + dy };
  const guides: AlignmentGuide[] = [];
  /*
    A guide spans the snapped box and every node it lines up with.
  */
  if (bestX !== null) {
    const at = bestX.at;
    const touching = [snapped, ...others].filter((box) => stops(box.x, box.width).some((value) => Math.abs(value - at) < 0.5));
    guides.push({
      axis: "x",
      at,
      from: Math.min(...touching.map((box) => box.y)),
      to: Math.max(...touching.map((box) => box.y + box.height)),
    });
  }
  if (bestY !== null) {
    const at = bestY.at;
    const touching = [snapped, ...others].filter((box) => stops(box.y, box.height).some((value) => Math.abs(value - at) < 0.5));
    guides.push({
      axis: "y",
      at,
      from: Math.min(...touching.map((box) => box.x)),
      to: Math.max(...touching.map((box) => box.x + box.width)),
    });
  }
  return { dx, dy, guides };
}
