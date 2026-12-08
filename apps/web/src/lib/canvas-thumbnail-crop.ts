/*
  Pure geometry for the canvas thumbnail picker's "From a draft" crop.

  The model matches how the Your emails card renders a draftCrop
  (components/dashboard/CanvasCard.tsx): the draft is drawn at the full card
  width, and offsetY is the crop's top edge as a fraction (0 to 1) of the
  draft's rendered height at that width. Every draft preview scales linearly
  with its width, so a fraction measured in the picker's smaller columns lands
  on exactly the same pixels in the card.
*/

/*
  One arrow key press moves the crop by this share of the draft's height.
*/
export const CROP_KEYBOARD_STEP = 0.05;

/*
  Height of the crop box for a given width, where aspect is width over height
  (EMAIL_CARD_THUMBNAIL_ASPECT).
*/
export function getCropBoxHeight({ width, aspect }: { width: number; aspect: number }): number {
  if (!(width > 0) || !(aspect > 0)) {
    return 0;
  }
  return width / aspect;
}

/*
  The furthest down the crop can start without running past the draft's
  bottom edge. A draft shorter than the box can only be shown from the top.
*/
export function getMaxCropOffsetY({
  boxHeight,
  draftHeight,
}: {
  boxHeight: number;
  draftHeight: number;
}): number {
  if (!(draftHeight > 0) || boxHeight >= draftHeight) {
    return 0;
  }
  return 1 - boxHeight / draftHeight;
}

/*
  Keep an offset inside 0..maxOffsetY. Anything that is not a finite number
  falls back to the top of the draft.
*/
export function clampCropOffsetY({
  offsetY,
  maxOffsetY,
}: {
  offsetY: number;
  maxOffsetY: number;
}): number {
  if (!Number.isFinite(offsetY)) {
    return 0;
  }
  const ceiling = Math.max(0, Math.min(1, maxOffsetY));
  return Math.min(ceiling, Math.max(0, offsetY));
}

/*
  The offset after dragging the box deltaPx pixels down (negative is up) on a
  draft drawn draftHeight pixels tall.
*/
export function dragCropOffsetY({
  startOffsetY,
  deltaPx,
  draftHeight,
  maxOffsetY,
}: {
  startOffsetY: number;
  deltaPx: number;
  draftHeight: number;
  maxOffsetY: number;
}): number {
  if (!(draftHeight > 0)) {
    return 0;
  }
  return clampCropOffsetY({ offsetY: startOffsetY + deltaPx / draftHeight, maxOffsetY });
}

/*
  The offset that centres the box on a point pointerY pixels down a draft,
  used when someone clicks a spot on a draft instead of dragging the box.
*/
export function centerCropOffsetY({
  pointerY,
  boxHeight,
  draftHeight,
  maxOffsetY,
}: {
  pointerY: number;
  boxHeight: number;
  draftHeight: number;
  maxOffsetY: number;
}): number {
  if (!(draftHeight > 0)) {
    return 0;
  }
  return clampCropOffsetY({ offsetY: (pointerY - boxHeight / 2) / draftHeight, maxOffsetY });
}

/*
  Which draft the box belongs to when its centre sits at x. The space between
  drafts is never a valid crop, so the box always lands on the draft whose
  centre is closest (ties go to the left). Returns -1 when there are no
  drafts.
*/
export function snapToNearestDraft({
  x,
  columns,
}: {
  x: number;
  columns: ReadonlyArray<{ left: number; width: number }>;
}): number {
  let nearestIndex = -1;
  let nearestDistance = Number.POSITIVE_INFINITY;
  columns.forEach((column, index) => {
    const distance = Math.abs(column.left + column.width / 2 - x);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = index;
    }
  });
  return nearestIndex;
}

/*
  Up and Down arrow presses: one step of CROP_KEYBOARD_STEP, kept in range.
*/
export function stepCropOffsetY({
  offsetY,
  direction,
  maxOffsetY,
}: {
  offsetY: number;
  direction: "up" | "down";
  maxOffsetY: number;
}): number {
  const delta = direction === "down" ? CROP_KEYBOARD_STEP : -CROP_KEYBOARD_STEP;
  /*
    Rounded so repeated presses land on clean steps (0.05, 0.1…) instead of
    collecting floating point dust.
  */
  const next = Math.round((offsetY + delta) * 1000) / 1000;
  return clampCropOffsetY({ offsetY: next, maxOffsetY });
}

/*
  Left and Right arrow presses: the neighbouring draft, stopping at the ends.
*/
export function stepCropDraftIndex({
  index,
  direction,
  draftCount,
}: {
  index: number;
  direction: "left" | "right";
  draftCount: number;
}): number {
  if (draftCount <= 0) {
    return -1;
  }
  const next = direction === "right" ? index + 1 : index - 1;
  return Math.min(draftCount - 1, Math.max(0, next));
}
