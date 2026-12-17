import { ImageResponse } from "next/og";
import sharp from "sharp";
import type { HeadlineFont } from "./headline-font";

/*
  A HEADLINE SET INTO HERO ART, the way brands bake a hero's headline into
  its picture.

  The image model never draws lettering, so the art is made with one half
  left clean and the type is set into that half here: real glyphs from the
  brand's font (or the renderer's bundled sans when it cannot be read),
  sized to fit the half, in a color read from the art behind it.
*/

export type HeadlineSide = "left" | "right";

export interface HeadlineLayout {
  headline: string;
  eyebrow?: string;
  subline?: string;
  side: HeadlineSide;
  textColor?: string;
}

const MARGIN_SHARE = 0.065;
const TEXT_WIDTH_SHARE = 0.4;
const MAX_HEADLINE_SHARE = 0.2;
const MAX_LINES = 3;
const LINE_HEIGHT = 1.04;
/*
  An average glyph is about half an em wide; enough to choose a size that
  wraps to at most three lines.
*/
const AVERAGE_GLYPH_EM = 0.52;

function wrappedLines({ text, size, width }: { text: string; size: number; width: number }): number {
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const wordWidth = word.length * AVERAGE_GLYPH_EM * size;
    const spaced = used === 0 ? wordWidth : used + AVERAGE_GLYPH_EM * size * 0.5 + wordWidth;
    if (used > 0 && spaced > width) {
      lines += 1;
      used = wordWidth;
    } else {
      used = spaced;
    }
  }
  return lines;
}

/*
  The largest headline size that fits the text half in three lines or
  fewer and leaves room for the eyebrow and subline.
*/
export function fitHeadlineSize({ layout, width, height }: { layout: HeadlineLayout; width: number; height: number }): number {
  const textWidth = width * TEXT_WIDTH_SHARE;
  const extras = (layout.eyebrow === undefined ? 0 : 1) + (layout.subline === undefined ? 0 : 1);
  for (let size = Math.round(height * MAX_HEADLINE_SHARE); size > 12; size -= 2) {
    const lines = wrappedLines({ text: layout.headline, size, width: textWidth });
    const used = lines * size * LINE_HEIGHT + extras * size * 0.5;
    if (lines <= MAX_LINES && used <= height * 0.72) return size;
  }
  return 12;
}

/*
  Dark type on light art, light type on dark art, read from the half the
  type sits in.
*/
async function readableColor({ art, side }: { art: Buffer; side: HeadlineSide }): Promise<string> {
  const { width = 1, height = 1 } = await sharp(art).metadata();
  const half = Math.max(1, Math.floor(width / 2));
  const region = await sharp(art)
    .extract({ left: side === "left" ? 0 : width - half, top: 0, width: half, height })
    .removeAlpha()
    .stats();
  const [r, g, b] = region.channels.map((channel) => channel.mean);
  const luminance = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return luminance > 140 ? "#1c1c1c" : "#ffffff";
}

export async function setHeadlineIntoArt({
  art,
  layout,
  font,
}: {
  art: Buffer;
  layout: HeadlineLayout;
  font: HeadlineFont | null;
}): Promise<{ bytes: Buffer; mimeType: "image/png"; width: number; height: number }> {
  const { width = 0, height = 0 } = await sharp(art).metadata();
  if (width === 0 || height === 0) throw new Error("The art could not be read.");
  const size = fitHeadlineSize({ layout, width, height });
  const color = layout.textColor ?? (await readableColor({ art, side: layout.side }));
  const margin = Math.round(width * MARGIN_SHARE);
  const fontFamily = font?.family ?? "sans-serif";
  const overlay = new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          justifyContent: layout.side === "left" ? "flex-start" : "flex-end",
          alignItems: "center",
          padding: `0 ${margin}px`,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", width: Math.round(width * TEXT_WIDTH_SHARE), color, fontFamily }}>
          {layout.eyebrow === undefined ? null : (
            <div style={{ fontSize: Math.round(size * 0.36), lineHeight: 1.2, marginBottom: Math.round(size * 0.12) }}>{layout.eyebrow}</div>
          )}
          <div style={{ fontSize: size, lineHeight: LINE_HEIGHT, letterSpacing: `${-size * 0.03}px` }}>{layout.headline}</div>
          {layout.subline === undefined ? null : (
            <div style={{ fontSize: Math.round(size * 0.34), lineHeight: 1.25, marginTop: Math.round(size * 0.18) }}>{layout.subline}</div>
          )}
        </div>
      </div>
    ),
    {
      width,
      height,
      ...(font === null ? {} : { fonts: [{ name: font.family, data: font.data, weight: font.weight as 400, style: "normal" as const }] }),
    },
  );
  const typeLayer = Buffer.from(await overlay.arrayBuffer());
  const bytes = await sharp(art).composite([{ input: typeLayer, left: 0, top: 0 }]).png().toBuffer();
  return { bytes, mimeType: "image/png", width, height };
}
