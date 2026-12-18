import sharp from "sharp";
import type { SliceBox } from "./build-module";

/*
  Pixel work on one image slice: the color of the band it sits on, a
  preview with a measuring grid for the agent's eyes and the cut-outs.
*/

const EDGE_PX = 3;
const QUANTUM = 16;

function toHex(channels: readonly number[]): string {
  return `#${channels.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

/*
  The band color: the most common color around the slice's edge, where a
  designed slice shows its background. Colors are grouped in steps of 16 per
  channel so JPEG noise lands in one bucket, then averaged inside it.
*/
export async function sampleEdgeColor(bytes: Uint8Array): Promise<string | null> {
  const { data, info } = await sharp(bytes).rotate().flatten({ background: "#ffffff" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  if (width < EDGE_PX * 2 || height < EDGE_PX * 2) {
    return null;
  }
  const buckets = new Map<string, { count: number; sum: [number, number, number] }>();
  const add = (x: number, y: number) => {
    const offset = (y * width + x) * channels;
    const rgb: [number, number, number] = [data[offset]!, data[offset + 1]!, data[offset + 2]!];
    const key = rgb.map((value) => Math.floor(value / QUANTUM)).join(",");
    const bucket = buckets.get(key) ?? { count: 0, sum: [0, 0, 0] };
    bucket.count += 1;
    bucket.sum = [bucket.sum[0] + rgb[0], bucket.sum[1] + rgb[1], bucket.sum[2] + rgb[2]];
    buckets.set(key, bucket);
  };
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < EDGE_PX; y += 1) {
      add(x, y);
      add(x, height - 1 - y);
    }
  }
  for (let y = EDGE_PX; y < height - EDGE_PX; y += 1) {
    for (let x = 0; x < EDGE_PX; x += 1) {
      add(x, y);
      add(width - 1 - x, y);
    }
  }
  const best = [...buckets.values()].sort((a, b) => b.count - a.count)[0];
  if (best === undefined) {
    return null;
  }
  return toHex(best.sum.map((value) => value / best.count));
}

export interface SlicePreview {
  base64: string;
  mimeType: "image/jpeg";
  widthPx: number;
  heightPx: number;
}

const PREVIEW_WIDTH_PX = 600;

/*
  The slice at 600px wide with a line every tenth of its width and height,
  each labeled, so the agent can read a rectangle's fractions off it.
*/
export async function renderGridPreview(bytes: Uint8Array): Promise<SlicePreview & { naturalWidth: number; naturalHeight: number }> {
  const base = sharp(bytes).rotate().flatten({ background: "#ffffff" });
  const metadata = await base.clone().metadata();
  const naturalWidth = metadata.autoOrient?.width ?? metadata.width ?? PREVIEW_WIDTH_PX;
  const naturalHeight = metadata.autoOrient?.height ?? metadata.height ?? PREVIEW_WIDTH_PX;
  const width = PREVIEW_WIDTH_PX;
  const height = Math.max(1, Math.round((naturalHeight / naturalWidth) * width));
  const lines: string[] = [];
  for (let step = 1; step < 10; step += 1) {
    const x = (width * step) / 10;
    const y = (height * step) / 10;
    lines.push(
      `<line x1="${x}" y1="0" x2="${x}" y2="${height}" stroke="#ff00aa" stroke-opacity="0.55" stroke-width="1"/>`,
      `<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="#ff00aa" stroke-opacity="0.55" stroke-width="1"/>`,
      `<text x="${x + 2}" y="11" font-size="10" font-family="sans-serif" fill="#ff00aa">.${step}</text>`,
      `<text x="2" y="${y - 2}" font-size="10" font-family="sans-serif" fill="#ff00aa">.${step}</text>`,
    );
  }
  const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${lines.join("")}</svg>`);
  const output = await base.resize({ width, height }).composite([{ input: overlay }]).jpeg({ quality: 78 }).toBuffer();
  return { base64: output.toString("base64"), mimeType: "image/jpeg", widthPx: width, heightPx: height, naturalWidth, naturalHeight };
}

/*
  One rectangle cut out of the slice, as PNG so lettering keeps crisp
  edges, or JPEG for a photo.
*/
export async function cutSlice({ bytes, box, format }: { bytes: Uint8Array; box: SliceBox; format: "png" | "jpeg" }): Promise<{ bytes: Uint8Array; contentType: string; width: number; height: number }> {
  const oriented = await sharp(bytes).rotate().toBuffer({ resolveWithObject: true });
  const { width, height } = oriented.info;
  const left = Math.max(0, Math.min(width - 1, Math.round(box.x * width)));
  const top = Math.max(0, Math.min(height - 1, Math.round(box.y * height)));
  const cutWidth = Math.max(1, Math.min(width - left, Math.round(box.width * width)));
  const cutHeight = Math.max(1, Math.min(height - top, Math.round(box.height * height)));
  const cut = sharp(oriented.data).extract({ left, top, width: cutWidth, height: cutHeight });
  const output = format === "png" ? await cut.png().toBuffer() : await cut.flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
  return { bytes: new Uint8Array(output), contentType: format === "png" ? "image/png" : "image/jpeg", width: cutWidth, height: cutHeight };
}
