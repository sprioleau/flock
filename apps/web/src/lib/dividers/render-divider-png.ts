import { buildDividerSvg, type DividerSpec } from "@flock/email-sdk";
import sharp from "sharp";

/*
  The divider PNG an email shows: the SDK's SVG rasterized by sharp (already
  on the server for crops and image edits, so no new native dependency and
  no FFmpeg). PNG keeps the two flat colors exact, so the picture meets the
  sections above and below without a visible seam; palette quantization
  keeps a typical divider to a few kilobytes.
*/
export async function renderDividerPng(spec: DividerSpec): Promise<Uint8Array> {
  const buffer = await sharp(Buffer.from(buildDividerSvg(spec)))
    .png({ compressionLevel: 9, palette: true, quality: 100, colours: 64 })
    .toBuffer();
  return new Uint8Array(buffer);
}
