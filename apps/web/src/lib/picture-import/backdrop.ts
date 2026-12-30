import "server-only";
import { findInk, getColorDistance, readPixel, toRgb, type Rgb } from "./ink";
import { liftLogo } from "./measure-shapes";
import type { PictureItem } from "./reading";
import type { BandPixels } from "./tidy";
import { eraseWords, toPixelRect } from "./tilted-panels";

/*
  Words can sit on a photo's own backdrop, such as a textured wall that runs
  on into the photo below. The section then gets that backdrop as its
  background picture, with every word taken out, so the words stay live.
*/

const PLAIN_DISTANCE = 12;
const MIN_DRAWN_SHARE = 0.08;
const SAMPLE_STEP = 4;
/*
  Room around a shape for its shadow, as a share of the picture's width.
*/
const SHADOW_ROOM = 0.02;

const isPicture = ({ kind }: PictureItem) => kind === "photo" || kind === "art";

const MIN_FADING_SHARE = 0.5;

/*
  Right past its last row the photo is still there, so it fades out behind
  the words below it.
*/
function getIsFading({ photo, pixels, ground }: { photo: PictureItem; pixels: BandPixels; ground: Rgb }): boolean {
  const row = Math.round((photo.box.y + photo.box.height) * pixels.height) + 1;
  if (row >= pixels.height) {
    return false;
  }
  const columns = Array.from({ length: Math.floor(pixels.width / SAMPLE_STEP) }, (_, step) => step * SAMPLE_STEP);
  return columns.filter((x) => getColorDistance(readPixel({ pixels, x, y: row }), ground) > PLAIN_DISTANCE).length > columns.length * MIN_FADING_SHARE;
}

export function makeBackdrop({ items, pixels, background }: { items: readonly PictureItem[]; pixels: BandPixels; background: string }): { data: Buffer; width: number; height: number } | null {
  const photos = items.filter((item) => item.kind === "photo" && item.box.width === 1);
  const rest = items.filter((item) => !photos.includes(item));
  if (photos.length === 0 || rest.length === 0 || items.some((item) => item.isStrip === true)) {
    return null;
  }
  const ground = toRgb(background);
  const room = pixels.width * SHADOW_ROOM;
  const rects = items.map((item) => toPixelRect({ box: item.box, pixels })).map(({ left, top, right, bottom }) => ({ left: left - room, top: top - room, right: right + room, bottom: bottom + room }));
  let [drawn, all] = [0, 0];
  for (let y = 0; y < pixels.height; y += SAMPLE_STEP) {
    for (let x = 0; x < pixels.width; x += SAMPLE_STEP) {
      if (rects.some((rect) => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom)) continue;
      all += 1;
      drawn += getColorDistance(readPixel({ pixels, x, y }), ground) > PLAIN_DISTANCE ? 1 : 0;
    }
  }
  if (all === 0 || (drawn < all * MIN_DRAWN_SHARE && !photos.some((photo) => getIsFading({ photo, pixels, ground })))) {
    return null;
  }
  const erase = rest.map((item) => {
    const rect = toPixelRect({ box: item.box, pixels });
    const center = { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
    /*
      A one-color logo comes out letter by letter, so the grain around it
      stays.
    */
    const isShape = (isPicture(item) && liftLogo({ item, pixels, behind: background }) === null) || item.fill !== null;
    const ink = isShape ? null : findInk({ pixels, rect });
    const out = isShape ? room : room / 2;
    const [width, height] = [rect.right - rect.left + out * 2, rect.bottom - rect.top + out * 2];
    return { frame: { degrees: 0, center }, rect: { u: -width / 2, v: -height / 2, width, height }, ground: ink?.ground ?? null, ink: ink?.color ?? null };
  });
  const { data, width, height } = eraseWords({ plan: { erase }, box: { x: 0, y: 0, width: 1, height: 1 }, pixels });
  /*
    The photo itself is a picture of its own on top. On a phone the section
    changes shape, so nothing of the photo may show behind the words.
  */
  for (const photo of photos) {
    const { top, bottom } = toPixelRect({ box: photo.box, pixels });
    const [first, last] = [Math.max(0, Math.round(top)), Math.min(height, Math.round(bottom))];
    const [above, below] = [first - 1, last < height ? last : -1];
    const ends = [above, below].filter((row) => row >= 0);
    if (ends.length === 0) return null;
    for (let y = first; y < last; y += 1) {
      const share = ends.length === 1 ? 0 : (y - first) / Math.max(1, last - first);
      for (let at = 0; at < width * 3; at += 1) {
        data[y * width * 3 + at] = Math.round(data[ends[0]! * width * 3 + at]! * (1 - share) + data[ends.at(-1)! * width * 3 + at]! * share);
      }
    }
  }
  return { data, width, height };
}
