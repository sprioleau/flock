import sharp, { type OverlayOptions } from "sharp";
import {
  RESIZE_PRESETS,
  type ComposeNodeData,
  type ResizeFocus,
  type ResizePreset,
} from "@flock/flows";
import { toSecureImageUrl } from "./image-url";

/*
  The free image steps of a flow: Resize and crop, and Compose. Both run
  here with sharp, never a model, so they cost nothing and give the same
  picture every time.
*/

const MAX_SOURCE_BYTES = 20 * 1024 * 1024;

export class ImageEditError extends Error {}

/*
  Reads a wired image. Only https links: everything a flow makes is stored
  that way, and it keeps local addresses out of reach.
*/
export async function fetchSourceImage({
  url,
  fetchImpl = fetch,
}: {
  url: string;
  fetchImpl?: typeof fetch;
}): Promise<Buffer> {
  const secureUrl = toSecureImageUrl(url);
  if (!secureUrl.startsWith("https://")) {
    throw new ImageEditError("Images must be https links.");
  }
  const response = await fetchImpl(secureUrl).catch(() => null);
  if (response === null || !response.ok) {
    throw new ImageEditError("One of the wired images couldn't be read. Check its link and try again.");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > MAX_SOURCE_BYTES) {
    throw new ImageEditError("One of the wired images is over 20 MB.");
  }
  return bytes;
}

const SHARP_POSITION: Record<ResizeFocus, string> = {
  center: "centre",
  top: "top",
  bottom: "bottom",
  left: "left",
  right: "right",
};

/*
  Crops to the preset's exact size around the focus. Small pictures are
  enlarged to fill it, since an email slot has a fixed size.
*/
export async function resizeImage({
  image,
  preset = "hero",
  focus = "center",
}: {
  image: Buffer;
  preset?: ResizePreset;
  focus?: ResizeFocus;
}): Promise<Buffer> {
  const { width, height } = RESIZE_PRESETS[preset];
  return await sharp(image)
    .rotate()
    .resize({ width, height, fit: "cover", position: SHARP_POSITION[focus] })
    .png()
    .toBuffer();
}

/*
  Where the logo goes: at most a fifth of the width and an eighth of the
  height, inset by the same margin as the text.
*/
export function placeLogo({
  canvas,
  logo,
  corner,
  size,
  offsetX,
  offsetY,
}: {
  canvas: { width: number; height: number };
  logo: { width: number; height: number };
  corner: Exclude<NonNullable<ComposeNodeData["logoCorner"]>, "none">;
  /*
    Percent of the image's width. Left out, the logo keeps its old fit: at
    most a fifth of the width and an eighth of the height, never enlarged.
  */
  size?: number;
  /*
    Percents of the shorter side, in from the corner. Left out, both are
    the standard margin.
  */
  offsetX?: number;
  offsetY?: number;
}): { left: number; top: number; width: number; height: number } {
  const shorter = Math.min(canvas.width, canvas.height);
  const marginX = offsetX === undefined ? composeMargin(canvas) : Math.round((shorter * offsetX) / 100);
  const marginY = offsetY === undefined ? composeMargin(canvas) : Math.round((shorter * offsetY) / 100);
  const scale =
    size === undefined
      ? Math.min((canvas.width * 0.2) / logo.width, (canvas.height * 0.125) / logo.height, 1)
      : Math.min((canvas.width * size) / 100 / logo.width, (canvas.height * 0.6) / logo.height);
  const width = Math.max(1, Math.min(canvas.width, Math.round(logo.width * scale)));
  const height = Math.max(1, Math.min(canvas.height, Math.round(logo.height * scale)));
  const isRight = corner === "top-right" || corner === "bottom-right";
  const isBottom = corner === "bottom-left" || corner === "bottom-right";
  const left = isRight ? canvas.width - marginX - width : marginX;
  const top = isBottom ? canvas.height - marginY - height : marginY;
  return {
    left: Math.max(0, Math.min(canvas.width - width, left)),
    top: Math.max(0, Math.min(canvas.height - height, top)),
    width,
    height,
  };
}

export function composeMargin(canvas: { width: number; height: number }): number {
  return Math.round(Math.min(canvas.width, canvas.height) * 0.06);
}

/*
  Text color for Compose. "brand" is the kit's primary color, or white
  when the kit has none.
*/
export function resolveTextColor({
  textColor = "white",
  brandColors,
}: {
  textColor?: ComposeNodeData["textColor"];
  brandColors: { hex: string; category: string }[];
}): string {
  if (textColor === "black") {
    return "#111111";
  }
  if (textColor === "brand") {
    const primary = brandColors.find((color) => color.category === "primary") ?? brandColors[0];
    if (primary !== undefined && /^#[0-9a-f]{6}$/i.test(primary.hex)) {
      return primary.hex;
    }
  }
  return "#ffffff";
}

/*
  Light text gets a dark scrim behind it and dark text a light one, so the
  line stays readable on any picture.
*/
export function isLightColor(hex: string): boolean {
  const value = Number.parseInt(hex.slice(1), 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 150;
}

/*
  The line of copy is capped so it fits on two or three lines.
*/
export const MAX_COMPOSE_TEXT_LENGTH = 120;

export function trimComposeText(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= MAX_COMPOSE_TEXT_LENGTH ? flat : `${flat.slice(0, MAX_COMPOSE_TEXT_LENGTH - 1).trimEnd()}…`;
}

export async function composeImage({
  image,
  logo,
  text,
  data,
  textColor,
  renderTextOverlay,
}: {
  image: Buffer;
  logo: Buffer | null;
  text: string | null;
  data: ComposeNodeData;
  textColor: string;
  renderTextOverlay: (args: {
    width: number;
    height: number;
    text: string;
    color: string;
    position: NonNullable<ComposeNodeData["textPosition"]>;
    margin: number;
  }) => Promise<Buffer>;
}): Promise<Buffer> {
  const base = sharp(image).rotate();
  const metadata = await base.metadata();
  const width = metadata.autoOrient?.width ?? metadata.width;
  const height = metadata.autoOrient?.height ?? metadata.height;
  if (width === undefined || height === undefined) {
    throw new ImageEditError("That image couldn't be read.");
  }
  const layers: OverlayOptions[] = [];
  const corner = data.logoCorner ?? "top-left";
  if (text !== null && text.trim().length > 0) {
    layers.push({
      input: await renderTextOverlay({
        width,
        height,
        text: trimComposeText(text),
        color: textColor,
        position: data.textPosition ?? "bottom",
        margin: composeMargin({ width, height }),
      }),
      left: 0,
      top: 0,
    });
  }
  if (logo !== null && corner !== "none") {
    const logoMeta = await sharp(logo).metadata();
    if (logoMeta.width !== undefined && logoMeta.height !== undefined) {
      const place = placeLogo({
        canvas: { width, height },
        logo: { width: logoMeta.width, height: logoMeta.height },
        corner,
        size: data.logoSize,
        offsetX: data.logoOffsetX,
        offsetY: data.logoOffsetY,
      });
      layers.push({
        input: await sharp(logo).rotate().resize({ width: place.width, height: place.height, fit: "inside" }).png().toBuffer(),
        left: place.left,
        top: place.top,
      });
    }
  }
  return await base.composite(layers).png().toBuffer();
}
