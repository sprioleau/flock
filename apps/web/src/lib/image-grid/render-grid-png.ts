import sharp from "sharp";
import { coverCrop, layoutGrid, type GridStyle } from "./grid-geometry";
import type { ImageGrid } from "./grid-model";

/*
  Bake a grid into one PNG on the server: every photo cover-cropped to its
  cell around its focal point, corners rounded with a mask, laid on a
  canvas that is transparent wherever the lines are transparent, so the
  image takes on the color of whatever section it is dropped into.

  Drawn at `scale` times the email width (2 for retina) from the same
  layout the studio canvas shows.
*/

export interface GridPhotoSource {
  trackIndex: number;
  cellIndex: number;
  bytes: Uint8Array;
}

const ORIENTATIONS_THAT_SWAP_SIDES = new Set([5, 6, 7, 8]);

function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (match === null) {
    return null;
  }
  const digits = match[1]!.length === 3 ? match[1]!.split("").map((digit) => digit + digit).join("") : match[1]!;
  return {
    r: Number.parseInt(digits.slice(0, 2), 16),
    g: Number.parseInt(digits.slice(2, 4), 16),
    b: Number.parseInt(digits.slice(4, 6), 16),
  };
}

function roundedMask({ width, height, radius }: { width: number; height: number; radius: number }): Buffer {
  const r = Math.min(radius, width / 2, height / 2);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${r}" ry="${r}" fill="#fff"/></svg>`,
  );
}

async function renderTile({
  bytes,
  width,
  height,
  radius,
  focalPoint,
}: {
  bytes: Uint8Array;
  width: number;
  height: number;
  radius: number;
  focalPoint?: { x: number; y: number };
}): Promise<Buffer> {
  const metadata = await sharp(bytes).metadata();
  if (metadata.width === undefined || metadata.height === undefined) {
    throw new Error("Image has no readable size");
  }
  const isSideSwapped = ORIENTATIONS_THAT_SWAP_SIDES.has(metadata.orientation ?? 1);
  const source = isSideSwapped
    ? { width: metadata.height, height: metadata.width }
    : { width: metadata.width, height: metadata.height };
  const crop = coverCrop({ source, target: { width, height }, focalPoint });
  const left = Math.round(crop.x * source.width);
  const top = Math.round(crop.y * source.height);
  const region = {
    left,
    top,
    width: Math.max(1, Math.min(source.width - left, Math.round(crop.width * source.width))),
    height: Math.max(1, Math.min(source.height - top, Math.round(crop.height * source.height))),
  };
  let pipeline = sharp(bytes).rotate().extract(region).resize(width, height, { fit: "fill" }).ensureAlpha();
  if (radius > 0) {
    const resized = await pipeline.png().toBuffer();
    pipeline = sharp(resized).composite([{ input: roundedMask({ width, height, radius }), blend: "dest-in" }]);
  }
  return pipeline.png().toBuffer();
}

export async function renderGridPng({
  grid,
  style,
  width,
  height,
  photos,
  scale = 2,
}: {
  grid: ImageGrid;
  style: GridStyle;
  width: number;
  height: number;
  photos: readonly GridPhotoSource[];
  scale?: number;
}): Promise<Uint8Array> {
  const scaled = { gap: style.gap * scale, padding: style.padding * scale };
  const canvasWidth = Math.round(width * scale);
  const canvasHeight = Math.round(height * scale);
  const layout = layoutGrid({ grid, style: scaled, width: canvasWidth, height: canvasHeight });
  const lineColor = style.lineColor === null ? null : parseHexColor(style.lineColor);
  const background = lineColor === null ? { r: 0, g: 0, b: 0, alpha: 0 } : { ...lineColor, alpha: 1 };

  const tiles = await Promise.all(
    layout.cells.map(async (cell) => {
      const photo = photos.find((source) => source.trackIndex === cell.trackIndex && source.cellIndex === cell.cellIndex);
      const image = grid.tracks[cell.trackIndex]?.cells[cell.cellIndex]?.image;
      if (photo === undefined || image === null || image === undefined) {
        return null;
      }
      /*
        Snap each tile to whole pixels from its edges, so neighbours never
        overlap or leave a hairline.
      */
      const left = Math.round(cell.rect.x);
      const top = Math.round(cell.rect.y);
      const tileWidth = Math.max(1, Math.round(cell.rect.x + cell.rect.width) - left);
      const tileHeight = Math.max(1, Math.round(cell.rect.y + cell.rect.height) - top);
      const input = await renderTile({
        bytes: photo.bytes,
        width: tileWidth,
        height: tileHeight,
        radius: style.radius * scale,
        focalPoint: image.focalPoint,
      });
      return { input, left, top };
    }),
  );

  let output = sharp({
    create: { width: canvasWidth, height: canvasHeight, channels: 4, background },
  }).composite(tiles.filter((tile): tile is NonNullable<typeof tile> => tile !== null));

  /*
    A colored frame with rounded tiles reads best with its own corners
    rounded to match: the photo radius plus the padding.
  */
  if (lineColor !== null && style.padding > 0 && style.radius > 0) {
    const flat = await output.png().toBuffer();
    output = sharp(flat).composite([
      {
        input: roundedMask({ width: canvasWidth, height: canvasHeight, radius: (style.radius + style.padding) * scale }),
        blend: "dest-in",
      },
    ]);
  }
  const buffer = await output.png({ compressionLevel: 9 }).toBuffer();
  return new Uint8Array(buffer);
}
