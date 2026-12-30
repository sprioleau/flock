import { findInk, getColorDistance, insetRect, toHexColor, toRgb, type Rgb } from "./ink";
import type { BandReading, PictureItem } from "./reading";
import { toPixelRect } from "./tilted-panels";
import type { BandPixels } from "./tidy";

/*
  The model names colors by eye. The letters and fills themselves say
  exactly what they are, so those win.
*/

/*
  Thin letters blend with what is around them, so small type takes the color
  of nearby large type or fills when it is this close to one.
*/
const SNAP_DISTANCE = 62;
const LARGE_SIZE = 30;
const LARGE_BOLD_SIZE = 26;
const MAX_NEARER = 25;
/*
  A color further off than this was not read from the same thing.
*/
const MAX_CORRECTION = 190;

interface Measured {
  item: PictureItem;
  color: Rgb | null;
  fill: Rgb | null;
  ground: Rgb | null;
}

export function measureColors(bands: readonly { reading: BandReading; pixels: BandPixels }[]): BandReading[] {
  const flat = bands.map(({ reading, pixels }) => ({ pixels, items: reading.items.flatMap((item) => (item.panel?.items ?? [item]).map((one) => ({ item: one, behind: item.panel === undefined && one.fill === null ? reading.background : null }))) }));
  const measured = flat.map(({ items, pixels }) =>
    items.map(({ item, behind }): Measured => {
      const hasWords = item.kind === "heading" || item.kind === "text" || item.kind === "label" || item.kind === "button";
      const rect = toPixelRect({ box: item.box, pixels });
      const ink = hasWords ? findInk({ pixels, rect: item.fill === null ? rect : insetRect(rect), behind }) : null;
      if (ink === null) {
        return { item, color: null, fill: null, ground: null };
      }
      const fill = item.fill !== null && getColorDistance(ink.ground, toRgb(item.fill)) < MAX_CORRECTION / 2 ? ink.ground : null;
      const isTrusted = item.fill === null ? item.color === null || getColorDistance(ink.color, toRgb(item.color)) < MAX_CORRECTION : fill !== null;
      return { item, color: isTrusted ? ink.color : null, fill, ground: ink.ground };
    }),
  );
  const palette: Rgb[] = [[255, 255, 255], [0, 0, 0], ...measured.flat().flatMap(({ item, color, fill }) => [...(color !== null && (item.size ?? 0) >= LARGE_SIZE ? [color] : []), ...(fill === null ? [] : [fill])])];
  const snap = ({ item, color, ground }: { item: PictureItem; color: Rgb; ground: Rgb | null }): Rgb => {
    if ((item.size ?? 0) >= (item.isBold ? LARGE_BOLD_SIZE : LARGE_SIZE)) {
      return color;
    }
    /*
      Blending only ever pulls letters toward what they sit on.
    */
    const [near] = palette.filter((one) => ground === null || getColorDistance(one, ground) >= getColorDistance(color, ground) - MAX_NEARER).sort((a, b) => getColorDistance(a, color) - getColorDistance(b, color));
    return near !== undefined && getColorDistance(near, color) < SNAP_DISTANCE ? near : color;
  };
  const corrected = new Map(
    measured.flat().map(({ item, color, fill, ground }) => [
      item,
      {
        ...item,
        ...(color === null ? {} : { color: toHexColor(snap({ item, color, ground })) }),
        ...(fill === null ? {} : { fill: toHexColor(fill) }),
      },
    ]),
  );
  const correct = (item: PictureItem): PictureItem => (item.panel === undefined ? (corrected.get(item) ?? item) : { ...item, panel: { ...item.panel, items: item.panel.items.map((one) => corrected.get(one) ?? one) } });
  return bands.map(({ reading }) => ({ ...reading, items: reading.items.map(correct) }));
}
