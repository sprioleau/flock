import { getColorDistance, getInkShare, insetRect, readPixel, findInk, toHexColor, toRgb, type Rgb } from "./ink";
import type { PictureItem } from "./reading";
import type { BandPixels } from "./tidy";
import { findShape, toPixelRect } from "./tilted-panels";
import { EMAIL_WIDTH_PX } from "./email-width";

/*
  Boxes around buttons and labels are loose. The fill itself says how large
  they are and how round, so two buttons of one size stay one size.
*/

const MAX_CHANGE = 0.45;
const MAX_TALLER = 0.35;
const MAX_OUTWARD = 0.014;

export function fitShape({ item, pixels }: { item: PictureItem; pixels: BandPixels }): PictureItem {
  if ((item.kind !== "button" && item.kind !== "label") || item.fill === null) {
    return item;
  }
  const rect = toPixelRect({ box: item.box, pixels });
  const center = { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
  const shape = findShape({ item, frame: { degrees: 0, center }, pixels });
  if (shape === null) {
    return item;
  }
  /*
    Something of the same color right beside the shape would stretch it, so a
    side only moves out a little.
  */
  const reach = pixels.width * MAX_OUTWARD;
  /*
    Boxes are looser up and down. Sides that fit say it is the same shape.
  */
  const isSameWidth = Math.abs(shape.rect.width - (rect.right - rect.left)) < reach * 2;
  const tall = isSameWidth ? Math.max(reach, (rect.bottom - rect.top) * MAX_TALLER) : reach;
  const found = { left: center.x + shape.rect.u, top: center.y + shape.rect.v, right: center.x + shape.rect.u + shape.rect.width, bottom: center.y + shape.rect.v + shape.rect.height };
  const sides = {
    left: found.left < rect.left - reach ? rect.left : found.left,
    top: found.top < rect.top - tall ? rect.top : found.top,
    right: found.right > rect.right + reach ? rect.right : found.right,
    bottom: found.bottom > rect.bottom + tall ? rect.bottom : found.bottom,
  };
  const box = { x: sides.left / pixels.width, y: sides.top / pixels.height, width: (sides.right - sides.left) / pixels.width, height: (sides.bottom - sides.top) / pixels.height };
  const isClose = box.width > item.box.width * (1 - MAX_CHANGE) && box.height > item.box.height * (1 - MAX_CHANGE);
  const isPill = item.radius * 2 >= (shape.rect.height * EMAIL_WIDTH_PX) / pixels.width;
  return isClose ? { ...item, box, radius: isPill ? item.radius : Math.min(item.radius, Math.round((shape.radius * EMAIL_WIDTH_PX) / pixels.width) + 3) } : item;
}

/*
  A photo that fades into the section it stands in: the section takes the
  color the photo has where the two meet, so the seam doesn't show.
*/
export function findMeetingColor({ items, pixels }: { items: readonly PictureItem[]; pixels: BandPixels }): string | null {
  const photo = items.find((item) => item.kind === "photo" && item.box.width === 1 && item.box.y > 0 && items.some((other) => other.box.y + other.box.height <= item.box.y + 0.01));
  if (photo === undefined) {
    return null;
  }
  const y = Math.min(pixels.height - 1, Math.round(photo.box.y * pixels.height));
  const side = Math.round(pixels.width * 0.2);
  const [left, right] = [0, pixels.width - side].map((from) => getAverageColor(Array.from({ length: side }, (_, step) => readPixel({ pixels, x: from + step, y })))) as [Rgb, Rgb];
  return getColorDistance(left, right) > MEETING_NOISE ? null : toHexColor(getAverageColor([left, right]));
}

function getAverageColor(colors: readonly Rgb[]): Rgb {
  return [0, 1, 2].map((channel) => colors.reduce((sum, color) => sum + color[channel]!, 0) / colors.length) as Rgb;
}

const MEETING_NOISE = 48;
const MIN_LOGO_SHARE = 0.9;

/*
  A one-color logo on a ground that isn't plain, as see-through pixels of
  that color, so no box shows around it. Null when it has other colors.
*/
export function liftLogo({ item, pixels, behind }: { item: PictureItem; pixels: BandPixels; behind: string }): { data: Buffer; width: number; height: number } | null {
  if (item.kind !== "art" || item.panel !== undefined || item.words === "") {
    return null;
  }
  const rect = toPixelRect({ box: item.box, pixels });
  const found = findInk({ pixels, rect: insetRect(rect) });
  if (found === null) {
    return null;
  }
  /*
    Heavy letters can fill most of the box, so what is behind it settles
    which of the two colors is the logo.
  */
  const isSwapped = getColorDistance(found.color, toRgb(behind)) < getColorDistance(found.ground, toRgb(behind));
  const ink = isSwapped ? { ground: found.color, color: found.ground } : found;
  const [left, top] = [Math.round(rect.left), Math.round(rect.top)];
  const [width, height] = [Math.min(pixels.width, Math.round(rect.right)) - left, Math.min(pixels.height, Math.round(rect.bottom)) - top];
  const data = Buffer.alloc(width * height * 4);
  let explained = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = readPixel({ pixels, x: x + left, y: y + top });
      const along = getInkShare({ color, ground: ink.ground, ink: ink.color });
      const expected = ink.ground.map((value, channel) => value + (ink.color[channel]! - value) * along) as Rgb;
      explained += getColorDistance(color, expected) < 40 ? 1 : 0;
      /*
        Grain in the ground is not part of the logo.
      */
      const alpha = Math.min(1, Math.max(0, (along - 0.18) / 0.64));
      data.set([...ink.color.map(Math.round), Math.round(alpha * 255)], (y * width + x) * 4);
    }
  }
  return explained < width * height * MIN_LOGO_SHARE ? null : { data, width, height };
}
