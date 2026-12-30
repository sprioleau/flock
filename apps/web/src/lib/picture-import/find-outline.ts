import { EMAIL_WIDTH_PX } from "./email-width";
import { getColorDistance, readPixel, toHexColor, type Rgb } from "./ink";
import type { PictureItem } from "./reading";
import type { BandPixels } from "./tidy";
import { toPixelRect } from "./tilted-panels";

/*
  A label can be words inside a thin line with no fill of its own. The line
  is found on all four sides, or not at all.
*/

const REACH_PX = 12;
const MAX_LINE_PX = 4;
const MIN_LINE_GAP = 40;
const MAX_SIDE_GAP = 60;
const MIN_DRAWN = 0.85;

type Side = "left" | "right" | "top" | "bottom";

export function findOutline({ item, pixels }: { item: PictureItem; pixels: BandPixels }): PictureItem {
  if (item.kind !== "label" || item.panel !== undefined || item.tilt !== undefined) {
    return item;
  }
  const scale = pixels.width / EMAIL_WIDTH_PX;
  const rect = toPixelRect({ box: item.box, pixels });
  const reach = Math.round(REACH_PX * scale);
  const thick = Math.ceil(MAX_LINE_PX * scale);
  const [width, height] = [rect.right - rect.left, rect.bottom - rect.top];

  const findLine = (side: Side): { from: number; to: number; color: Rgb } | null => {
    const isAcross = side === "top" || side === "bottom";
    const limit = isAcross ? pixels.height : pixels.width;
    /*
      Only the middle of a side is straight: the corners can be round.
    */
    const [start, end] = isAcross ? [rect.left + width * 0.15, rect.right - width * 0.15] : [rect.top + height * 0.35, rect.bottom - height * 0.35];
    const steps = Array.from({ length: Math.max(0, Math.round(end) - Math.round(start)) }, (_, step) => Math.round(start) + step);
    const readAt = (at: number) => steps.map((step) => readPixel({ pixels, x: isAcross ? step : at, y: isAcross ? at : step }));
    const getIsLine = (at: number) => {
      if (at - thick < 0 || at + thick >= limit) return false;
      const [line, before, after] = [readAt(at), readAt(at - thick), readAt(at + thick)];
      const color = getMiddle(line);
      const drawn = line.filter((one, step) => getColorDistance(one, color) < MAX_SIDE_GAP && getColorDistance(one, before[step]!) > MIN_LINE_GAP && getColorDistance(one, after[step]!) > MIN_LINE_GAP);
      return drawn.length >= line.length * MIN_DRAWN;
    };
    if (steps.length === 0) {
      return null;
    }
    const outward = side === "left" || side === "top" ? 1 : -1;
    const first = Math.round(rect[side]) - outward * reach;
    /*
      From the outside in, so letters inside the line are never reached first.
    */
    const found = Array.from({ length: reach * 2 + 1 }, (_, step) => first + outward * step).find((at) => getIsLine(at));
    if (found === undefined) {
      return null;
    }
    let last = found;
    while (Math.abs(last + outward - found) < thick && getIsLine(last + outward)) last += outward;
    const middle = Math.round((found + last) / 2);
    return { from: Math.min(found, last), to: Math.max(found, last), color: getMiddle(readAt(middle)) };
  };

  const [left, right, top, bottom] = (["left", "right", "top", "bottom"] as const).map(findLine);
  if (!left || !right || !top || !bottom) {
    return item;
  }
  const sides = [left, right, top, bottom];
  if (sides.some((side) => getColorDistance(side.color, top.color) > MAX_SIDE_GAP)) {
    return item;
  }
  const size = Math.max(1, Math.round(Math.min(...sides.map((side) => side.to - side.from + 1)) / scale));
  return {
    ...item,
    box: { x: left.from / pixels.width, y: top.from / pixels.height, width: (right.to + 1 - left.from) / pixels.width, height: (bottom.to + 1 - top.from) / pixels.height },
    outline: { size, color: toHexColor(top.color) },
  };
}

function getMiddle(colors: readonly Rgb[]): Rgb {
  return ([0, 1, 2] as const).map((channel) => colors.map((color) => color[channel]).sort((a, b) => a - b)[Math.floor(colors.length / 2)]!) as Rgb;
}
