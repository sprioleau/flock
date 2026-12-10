import {
  MAX_FILL_ROW_RATIO,
  MIN_FILL_ROW_RATIO,
  type BlockId,
  type EmailDocument,
} from "@flock/email-sdk";

/*
  Fill column height ("fill row" in the document): an image in one column of a multi-column row crops to
  the height of the tallest neighbouring column (its sides are cropped,
  around the focal point), so a text + photo row has no dead space above
  and below the photo.

  Only the canvas can measure the row (text heights depend on fonts and
  wrapping), so it writes the result to the block as `fillRow.ratio`, the
  image's width over the height it must reach. Export and send crop the
  file to that ratio through the image proxy. The canvas re-measures
  whenever the row's content changes size and rewrites the ratio when it
  has really moved.
*/

/*
  A column that holds content, not just a spacer gutter between columns.
*/
function getIsContentColumn(document: EmailDocument, columnId: BlockId): boolean {
  const column = document[columnId];
  if (column?.type !== "column") {
    return false;
  }
  const isPainted = column.properties.backgroundColor !== undefined || column.properties.backgroundImageUrl !== undefined;
  return isPainted || column.childrenIds.some((childId) => document[childId]?.type !== "spacer");
}

/*
  Can this image fill its row? Only when it sits in a column of a row that
  has at least one other content column to match.
*/
export function getCanFillRow(document: EmailDocument, imageId: BlockId): boolean {
  const image = document[imageId];
  const column = image === undefined || image.parentId === null ? undefined : document[image.parentId];
  if (column?.type !== "column" || column.parentId === null) {
    return false;
  }
  const row = document[column.parentId];
  if (row?.type !== "row") {
    return false;
  }
  return row.childrenIds.some((siblingId) => siblingId !== column.id && getIsContentColumn(document, siblingId));
}

/*
  The ratio that makes the image's column as tall as the tallest
  neighbour. Everything else in the image's column (padding, other blocks)
  keeps its height, so the image takes up the whole difference. Measured
  sizes may be zoomed; only their proportions matter. Null while the image
  has no size yet.
*/
export function resolveFillRowRatio({
  imageWidth,
  imageHeight,
  ownColumnHeight,
  tallestSiblingHeight,
}: {
  imageWidth: number;
  imageHeight: number;
  ownColumnHeight: number;
  tallestSiblingHeight: number;
}): number | null {
  if (imageWidth <= 0 || imageHeight <= 0) {
    return null;
  }
  const targetHeight = imageHeight + (tallestSiblingHeight - ownColumnHeight);
  if (targetHeight <= 0) {
    return MAX_FILL_ROW_RATIO;
  }
  return Math.min(Math.max(imageWidth / targetHeight, MIN_FILL_ROW_RATIO), MAX_FILL_ROW_RATIO);
}

/*
  A new measurement replaces the stored ratio only when it moves by more
  than 1%: layout jitter of a pixel must not write to the document (each
  write is an edit every collaborator receives).
*/
const STALE_TOLERANCE = 0.01;

export function getIsFillRatioStale(storedRatio: number | undefined, measuredRatio: number): boolean {
  if (storedRatio === undefined) {
    return true;
  }
  return Math.abs(measuredRatio - storedRatio) / storedRatio > STALE_TOLERANCE;
}
