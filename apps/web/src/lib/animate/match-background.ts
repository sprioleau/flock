import sharp from "sharp";
import { colorDistance, hexToRgb, toLab } from "@/lib/image-regions/image-palette";

/*
  Make a picture's own background the band's exact color, so generated
  lettering or a product shot sits IN the band instead of on a box of a
  slightly different yellow. The background is what touches the edges:
  grown inward from every edge pixel through pixels close to the edge
  color, or close to their neighbour (a soft vignette), never across the
  subject's outline. The edge of the region is feathered by one pixel.
*/

const SEED_TOLERANCE = 18;
const GROW_TOLERANCE = 32;
const STEP_TOLERANCE = 3.5;

function toHex([r, g, b]: readonly number[]): string {
  return `#${[r!, g!, b!].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

export interface MatchedBackground {
  bytes: Uint8Array;
  width: number;
  height: number;
  /*
    Share of the picture recolored, 0 to 1.
  */
  replacedShare: number;
  edgeColor: string;
}

export async function matchBackground({ bytes, color }: { bytes: Uint8Array; color: string }): Promise<MatchedBackground> {
  const target = hexToRgb(color);
  if (target === null) {
    throw new Error("Use a 6-digit hex color.");
  }
  const { data, info } = await sharp(bytes, { failOn: "none" }).rotate().flatten({ background: color }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const hexAt = (index: number) => toHex([data[index * channels]!, data[index * channels + 1]!, data[index * channels + 2]!]);
  const lab = new Float32Array(width * height * 3);
  for (let index = 0; index < width * height; index += 1) {
    const [l, a, b] = toLab([data[index * channels]!, data[index * channels + 1]!, data[index * channels + 2]!]);
    lab[index * 3] = l;
    lab[index * 3 + 1] = a;
    lab[index * 3 + 2] = b;
  }
  const distance = (left: number, right: number) =>
    Math.hypot(lab[left * 3]! - lab[right * 3]!, lab[left * 3 + 1]! - lab[right * 3 + 1]!, lab[left * 3 + 2]! - lab[right * 3 + 2]!);

  const edgeCounts = new Map<string, number>();
  const edgeIndexes: number[] = [];
  for (let x = 0; x < width; x += 1) {
    edgeIndexes.push(x, (height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    edgeIndexes.push(y * width, y * width + width - 1);
  }
  for (const index of edgeIndexes) {
    const [r, g, b] = [data[index * channels]!, data[index * channels + 1]!, data[index * channels + 2]!];
    const key = toHex([r & 0xf0, g & 0xf0, b & 0xf0]);
    edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
  }
  const bucket = [...edgeCounts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const bucketMembers = edgeIndexes.filter((index) => colorDistance(hexAt(index), bucket) < 20);
  const mean = [0, 1, 2].map((channel) => Math.round(bucketMembers.reduce((sum, index) => sum + data[index * channels + channel]!, 0) / Math.max(1, bucketMembers.length)));
  const edgeColor = toHex(mean);

  const [edgeL, edgeA, edgeB] = toLab([mean[0]!, mean[1]!, mean[2]!]);
  const toEdgeColor = (index: number) => Math.hypot(lab[index * 3]! - edgeL, lab[index * 3 + 1]! - edgeA, lab[index * 3 + 2]! - edgeB);
  const isBackground = new Uint8Array(width * height);
  const queue: number[] = [];
  for (const index of edgeIndexes) {
    if (isBackground[index] === 0 && toEdgeColor(index) < SEED_TOLERANCE) {
      isBackground[index] = 1;
      queue.push(index);
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const index = queue[head]!;
    const x = index % width;
    const y = Math.floor(index / width);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const next = ny * width + nx;
      if (isBackground[next] === 1) continue;
      const toEdge = toEdgeColor(next);
      if (toEdge < SEED_TOLERANCE || (toEdge < GROW_TOLERANCE && distance(next, index) < STEP_TOLERANCE)) {
        isBackground[next] = 1;
        queue.push(next);
      }
    }
  }

  const out = Buffer.from(data);
  let replaced = 0;
  for (let index = 0; index < width * height; index += 1) {
    if (isBackground[index] === 1) {
      replaced += 1;
      out[index * channels] = target[0];
      out[index * channels + 1] = target[1];
      out[index * channels + 2] = target[2];
      continue;
    }
    const x = index % width;
    const y = Math.floor(index / width);
    const touching = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => {
      const nx = x + dx!;
      const ny = y + dy!;
      return nx >= 0 && ny >= 0 && nx < width && ny < height && isBackground[ny * width + nx] === 1;
    }).length;
    if (touching > 0) {
      const weight = touching / 8;
      for (let channel = 0; channel < 3; channel += 1) {
        out[index * channels + channel] = Math.round(data[index * channels + channel]! * (1 - weight) + target[channel]! * weight);
      }
    }
  }
  const png = await sharp(out, { raw: { width, height, channels } }).png().toBuffer();
  return { bytes: new Uint8Array(png), width, height, replacedShare: replaced / (width * height), edgeColor };
}
