import sharp, { type OverlayOptions } from "sharp";
import {
  composeMargin,
  placeComposeLogo,
  RESIZE_PRESETS,
  trimComposeText,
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
  Placement, sizing and colors live in @flock/flows (compose-layout.ts) so
  the browser preview uses the same math. Re-exported under the names the
  server code and tests already use.
*/
export {
  composeMargin,
  isLightColor,
  MAX_COMPOSE_TEXT_LENGTH,
  placeComposeLogo as placeLogo,
  resolveComposeTextColor as resolveTextColor,
  trimComposeText,
} from "@flock/flows";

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
      const place = placeComposeLogo({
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
