import type { ImageCrop } from "@flock/email-sdk";

/*
  Pure crop geometry for the canvas crop tool. Every rectangle here is in the
  ORIGINAL image's pixel space (its natural size), so aspect-ratio math is
  plain arithmetic; the canvas converts pointer deltas into this space and
  the saved record converts to fractions at the very end.
*/

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageSize {
  width: number;
  height: number;
}

export const CROP_HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;

export type CropHandle = (typeof CROP_HANDLES)[number];

export interface CropRatioPreset {
  id: string;
  label: string;
  /*
    Width over height. Null is free-form; "original" is resolved against the
    image at hand.
  */
  ratio: number | "original" | null;
}

export const CROP_RATIO_PRESETS: ReadonlyArray<CropRatioPreset> = [
  { id: "free", label: "Free", ratio: null },
  { id: "original", label: "Original", ratio: "original" },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
];

export type CropRatioId = (typeof CROP_RATIO_PRESETS)[number]["id"];

export function resolveCropRatio({ ratioId, image }: { ratioId: CropRatioId; image: ImageSize }): number | null {
  const preset = CROP_RATIO_PRESETS.find((candidate) => candidate.id === ratioId);
  if (preset === undefined || preset.ratio === null) {
    return null;
  }
  return preset.ratio === "original" ? image.width / image.height : preset.ratio;
}

export function getFullCropRect(image: ImageSize): CropRect {
  return { x: 0, y: 0, width: image.width, height: image.height };
}

function clamp(value: number, [min, max]: readonly [number, number]): number {
  return Math.min(Math.max(value, min), max);
}

/*
  The largest rectangle of `ratio` that fits inside `within`, centered in it.
  Circle uses this to square up whatever crop the image already has.
*/
export function fitRatioWithin({ within, ratio }: { within: CropRect; ratio: number }): CropRect {
  const width = Math.min(within.width, within.height * ratio);
  const height = width / ratio;
  return {
    x: within.x + (within.width - width) / 2,
    y: within.y + (within.height - height) / 2,
    width,
    height,
  };
}

/*
  Picking a ratio preset: the largest rectangle of that ratio the IMAGE can
  hold, centered where the current crop is centered and nudged back inside
  the image. Sizing from the image (not the current crop) means flipping
  between presets never keeps shrinking the crop.
*/
export function fitRatioAround({
  current,
  image,
  ratio,
}: {
  current: CropRect;
  image: ImageSize;
  ratio: number;
}): CropRect {
  const width = Math.min(image.width, image.height * ratio);
  const height = width / ratio;
  const centerX = current.x + current.width / 2;
  const centerY = current.y + current.height / 2;
  return {
    x: clamp(centerX - width / 2, [0, image.width - width]),
    y: clamp(centerY - height / 2, [0, image.height - height]),
    width,
    height,
  };
}

/*
  Dragging the crop body. Shift keeps the move on whichever axis the pointer
  has travelled further along, like moving a layer in any design tool.
*/
export function moveCropRect({
  start,
  deltaX,
  deltaY,
  image,
  isAxisLocked,
}: {
  start: CropRect;
  deltaX: number;
  deltaY: number;
  image: ImageSize;
  isAxisLocked: boolean;
}): CropRect {
  const isHorizontal = Math.abs(deltaX) >= Math.abs(deltaY);
  const effectiveX = isAxisLocked && !isHorizontal ? 0 : deltaX;
  const effectiveY = isAxisLocked && isHorizontal ? 0 : deltaY;
  return {
    ...start,
    x: clamp(start.x + effectiveX, [0, image.width - start.width]),
    y: clamp(start.y + effectiveY, [0, image.height - start.height]),
  };
}

export interface ResizeCropRectArgs {
  start: CropRect;
  handle: CropHandle;
  deltaX: number;
  deltaY: number;
  image: ImageSize;
  /*
    Width over height to hold, or null for free-form. The canvas passes the
    preset's ratio, or the crop's own ratio while Shift is held.
  */
  aspectRatio: number | null;
  /*
    Option/Alt: the opposite side mirrors the dragged one, so the crop grows
    or shrinks around its center.
  */
  isFromCenter: boolean;
  /*
    Cmd/Ctrl: only one side moves. A corner follows whichever axis the
    pointer has travelled further along, and no ratio is held.
  */
  isSingleSide: boolean;
  /*
    Smallest crop side in image pixels.
  */
  minSize: number;
}

function resolveSingleSideHandle({ handle, deltaX, deltaY }: { handle: CropHandle; deltaX: number; deltaY: number }): CropHandle {
  if (handle.length === 1) {
    return handle;
  }
  const vertical = handle[0] as "n" | "s";
  const horizontal = handle[1] as "e" | "w";
  return Math.abs(deltaX) >= Math.abs(deltaY) ? horizontal : vertical;
}

export function resizeCropRect(args: ResizeCropRectArgs): CropRect {
  const handle = args.isSingleSide ? resolveSingleSideHandle(args) : args.handle;
  const aspectRatio = args.isSingleSide ? null : args.aspectRatio;
  const minSize = Math.min(args.minSize, args.image.width, args.image.height);
  return aspectRatio === null
    ? resizeFree({ ...args, handle, minSize })
    : resizeWithRatio({ ...args, handle, minSize, aspectRatio });
}

/*
  One axis of a free resize: where the low and high edges land.
*/
function resizeAxis({
  start,
  size,
  delta,
  isLowEdge,
  isHighEdge,
  isFromCenter,
  limit,
  minSize,
}: {
  start: number;
  size: number;
  delta: number;
  isLowEdge: boolean;
  isHighEdge: boolean;
  isFromCenter: boolean;
  limit: number;
  minSize: number;
}): { position: number; size: number } {
  if (!isLowEdge && !isHighEdge) {
    return { position: start, size };
  }
  if (isFromCenter) {
    const center = start + size / 2;
    const growth = isHighEdge ? delta : -delta;
    const maxHalf = Math.min(center, limit - center);
    const half = clamp(size / 2 + growth, [minSize / 2, maxHalf]);
    return { position: center - half, size: half * 2 };
  }
  if (isHighEdge) {
    const end = clamp(start + size + delta, [start + minSize, limit]);
    return { position: start, size: end - start };
  }
  const end = start + size;
  const nextStart = clamp(start + delta, [0, end - minSize]);
  return { position: nextStart, size: end - nextStart };
}

function resizeFree({
  start,
  handle,
  deltaX,
  deltaY,
  image,
  isFromCenter,
  minSize,
}: ResizeCropRectArgs): CropRect {
  const horizontal = resizeAxis({
    start: start.x,
    size: start.width,
    delta: deltaX,
    isLowEdge: handle.includes("w"),
    isHighEdge: handle.includes("e"),
    isFromCenter,
    limit: image.width,
    minSize,
  });
  const vertical = resizeAxis({
    start: start.y,
    size: start.height,
    delta: deltaY,
    isLowEdge: handle.includes("n"),
    isHighEdge: handle.includes("s"),
    isFromCenter,
    limit: image.height,
    minSize,
  });
  return { x: horizontal.position, y: vertical.position, width: horizontal.size, height: vertical.size };
}

function resizeWithRatio({
  start,
  handle,
  deltaX,
  deltaY,
  image,
  isFromCenter,
  minSize,
  aspectRatio,
}: ResizeCropRectArgs & { aspectRatio: number }): CropRect {
  const isWest = handle.includes("w");
  const isEast = handle.includes("e");
  const isNorth = handle.includes("n");
  const isSouth = handle.includes("s");
  const isCorner = handle.length === 2;
  const sideFactor = isFromCenter ? 2 : 1;
  const centerX = start.x + start.width / 2;
  const centerY = start.y + start.height / 2;

  /*
    The width the pointer asks for. A corner follows whichever axis the
    pointer changed more, growing or shrinking, so the crop tracks the
    pointer like any ratio-locked resize.
  */
  const widthFromX = start.width + (isEast ? deltaX : isWest ? -deltaX : 0) * sideFactor;
  const widthFromY = (start.height + (isSouth ? deltaY : isNorth ? -deltaY : 0) * sideFactor) * aspectRatio;
  const requestedWidth = isCorner
    ? Math.abs(widthFromX - start.width) >= Math.abs(widthFromY - start.width)
      ? widthFromX
      : widthFromY
    : isEast || isWest
      ? widthFromX
      : widthFromY;

  /*
    Room available from the fixed point (the opposite side or corner, or the
    center with Option/Alt). An edge handle centers the other axis on the
    crop, sliding it inside the image when it would spill over.
  */
  const anchorX = isFromCenter ? centerX : isEast ? start.x : start.x + start.width;
  const anchorY = isFromCenter ? centerY : isSouth ? start.y : start.y + start.height;
  const roomX = isFromCenter
    ? 2 * Math.min(centerX, image.width - centerX)
    : isEast
      ? image.width - anchorX
      : isWest
        ? anchorX
        : image.width;
  const roomY = isFromCenter
    ? 2 * Math.min(centerY, image.height - centerY)
    : isSouth
      ? image.height - anchorY
      : isNorth
        ? anchorY
        : image.height;

  const minWidth = Math.max(minSize, minSize * aspectRatio);
  const maxWidth = Math.min(roomX, roomY * aspectRatio);
  const width = clamp(requestedWidth, [Math.min(minWidth, maxWidth), maxWidth]);
  const height = width / aspectRatio;

  const x = isFromCenter
    ? centerX - width / 2
    : isEast
      ? anchorX
      : isWest
        ? anchorX - width
        : clamp(centerX - width / 2, [0, image.width - width]);
  const y = isFromCenter
    ? centerY - height / 2
    : isSouth
      ? anchorY
      : isNorth
        ? anchorY - height
        : clamp(centerY - height / 2, [0, image.height - height]);
  return { x, y, width, height };
}

/*
  ---------------------------------------------------------------------------
  Saved record <-> pixels
  ---------------------------------------------------------------------------
*/

export type CropFractions = Pick<ImageCrop, "x" | "y" | "width" | "height">;

function roundFraction(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function toCropFractions({ rect, image }: { rect: CropRect; image: ImageSize }): CropFractions {
  const x = clamp(roundFraction(rect.x / image.width), [0, 1]);
  const y = clamp(roundFraction(rect.y / image.height), [0, 1]);
  return {
    x,
    y,
    width: clamp(roundFraction(rect.width / image.width), [0.000001, 1 - x]),
    height: clamp(roundFraction(rect.height / image.height), [0.000001, 1 - y]),
  };
}

export function fromCropFractions({ fractions, image }: { fractions: CropFractions; image: ImageSize }): CropRect {
  return {
    x: fractions.x * image.width,
    y: fractions.y * image.height,
    width: fractions.width * image.width,
    height: fractions.height * image.height,
  };
}

/*
  Whole-pixel region for the image processor, always inside the image and
  at least one pixel on each side.
*/
export function toPixelRegion({ fractions, image }: { fractions: CropFractions; image: ImageSize }): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  const left = clamp(Math.round(fractions.x * image.width), [0, image.width - 1]);
  const top = clamp(Math.round(fractions.y * image.height), [0, image.height - 1]);
  return {
    left,
    top,
    width: clamp(Math.round(fractions.width * image.width), [1, image.width - left]),
    height: clamp(Math.round(fractions.height * image.height), [1, image.height - top]),
  };
}

/*
  True when a crop leaves the whole image: nothing to cut.
*/
export function isFullCrop(fractions: CropFractions): boolean {
  const tolerance = 0.001;
  return (
    fractions.x <= tolerance &&
    fractions.y <= tolerance &&
    fractions.width >= 1 - tolerance &&
    fractions.height >= 1 - tolerance
  );
}

/*
  The crop record that still applies to an image block, or null. A record
  whose cropped file is no longer the block's image is stale (something
  swapped the image) and is ignored.
*/
export function getActiveImageCrop(properties: { src: string; crop?: ImageCrop }): ImageCrop | null {
  const { crop } = properties;
  return crop !== undefined && crop.croppedSrc === properties.src ? crop : null;
}

/*
  The ratio preset a crop exactly matches, or null. A preset is the largest
  centered region of its ratio; a crop adjusted by hand stops being one.
  The image proxy URL then says "1:1" instead of a rectangle.
*/
export const PROXY_CROP_PRESETS = ["1:1", "4:5", "4:3", "3:2", "16:9"] as const;

export type ProxyCropPreset = (typeof PROXY_CROP_PRESETS)[number];

export function findMatchingCropPreset({
  fractions,
  image,
}: {
  fractions: CropFractions;
  image: ImageSize;
}): ProxyCropPreset | null {
  const tolerance = 0.0005;
  for (const presetId of PROXY_CROP_PRESETS) {
    const ratio = resolveCropRatio({ ratioId: presetId, image });
    if (ratio === null) {
      continue;
    }
    const presetFractions = toCropFractions({ rect: fitRatioWithin({ within: getFullCropRect(image), ratio }), image });
    const isMatch =
      Math.abs(presetFractions.x - fractions.x) < tolerance &&
      Math.abs(presetFractions.y - fractions.y) < tolerance &&
      Math.abs(presetFractions.width - fractions.width) < tolerance &&
      Math.abs(presetFractions.height - fractions.height) < tolerance;
    if (isMatch) {
      return presetId;
    }
  }
  return null;
}
