import type { ImageFocalPoint } from "../schema/blocks";

/*
  Where an automatic crop sits inside its image.

  Every automatic crop (a shape's proportion, an image's aspect, a fill-row
  crop) is the largest window of the target proportion that fits in the
  image, centred on the focal point and then slid back inside the image's
  edges. The same math runs in three places so they agree: the image
  proxy cuts the file with getFocalCropRect, and the canvas places the
  CSS crop with getFocalObjectPosition, which turns the same window into
  object-position percentages.

  DEFAULT BIAS. Without a focal point of its own, a crop centres across
  (x 0.5) and sits on the upper third down (y 0.3). Only the axis being
  cropped matters, so a landscape cut at its sides stays centred, while a
  portrait cut into a wider tile keeps its top, where people's heads are,
  instead of the dead-centre crop that cut them off.
*/

export const DEFAULT_FOCAL_POINT: ImageFocalPoint = { x: 0.5, y: 0.3 };

export interface FocalCropRect {
  /*
    Fractions (0 to 1) of the whole image.
  */
  x: number;
  y: number;
  width: number;
  height: number;
}

function clamp(value: number, [min, max]: readonly [number, number]): number {
  return Math.min(Math.max(value, min), max);
}

export function resolveFocalPoint(properties: { focalPoint?: ImageFocalPoint }): ImageFocalPoint {
  return properties.focalPoint ?? DEFAULT_FOCAL_POINT;
}

/*
  The crop window, in fractions of the image, for an image of `imageRatio`
  (width over height) cut to `cropRatio`.
*/
export function getFocalCropRect({
  imageRatio,
  cropRatio,
  focalPoint,
}: {
  imageRatio: number;
  cropRatio: number;
  focalPoint: ImageFocalPoint;
}): FocalCropRect {
  if (imageRatio > cropRatio) {
    const width = cropRatio / imageRatio;
    return { x: clamp(focalPoint.x - width / 2, [0, 1 - width]), y: 0, width, height: 1 };
  }
  if (imageRatio < cropRatio) {
    const height = imageRatio / cropRatio;
    return { x: 0, y: clamp(focalPoint.y - height / 2, [0, 1 - height]), width: 1, height };
  }
  return { x: 0, y: 0, width: 1, height: 1 };
}

function formatPercent(fraction: number): string {
  return `${Math.round(fraction * 10_000) / 100}%`;
}

/*
  The CSS object-position that shows the same window as getFocalCropRect
  under object-fit: cover. A percentage there aligns that fraction of the
  image with the same fraction of the frame, so a window starting at `x`
  of an overflow `1 - width` is at x / (1 - width).

  The image's own proportion is only known once it has loaded; until then
  (and in a renderer that never loads it) the focal point stands in, which
  is close and exact at the edges and the centre.
*/
export function getFocalObjectPosition({
  imageRatio,
  cropRatio,
  focalPoint,
}: {
  imageRatio: number | undefined;
  cropRatio: number;
  focalPoint: ImageFocalPoint;
}): string {
  if (imageRatio === undefined) {
    return `${formatPercent(clamp(focalPoint.x, [0, 1]))} ${formatPercent(clamp(focalPoint.y, [0, 1]))}`;
  }
  const rect = getFocalCropRect({ imageRatio, cropRatio, focalPoint });
  const x = rect.width < 1 ? rect.x / (1 - rect.width) : 0.5;
  const y = rect.height < 1 ? rect.y / (1 - rect.height) : 0.5;
  return `${formatPercent(x)} ${formatPercent(y)}`;
}
