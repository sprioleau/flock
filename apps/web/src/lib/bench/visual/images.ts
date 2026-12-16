import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { planTiles, type TileOptions } from "./tiling";
import type { ImageTile } from "./types";

/*
  Reads an image file and slices it into JPEG tiles following planTiles. The
  hash is of the source bytes, so the response cache survives tiling changes
  only when the tile options are part of the cache key too (they are).
*/
export async function loadTiles(
  path: string,
  options: TileOptions,
): Promise<{ hash: string; tiles: ImageTile[] }> {
  const bytes = readFileSync(path);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const metadata = await sharp(bytes).metadata();
  if (metadata.width === undefined || metadata.height === undefined) {
    throw new Error(`Cannot read the size of ${path}`);
  }
  const plan = planTiles(
    { width: metadata.width, height: metadata.height },
    options,
  );
  const resized = await sharp(bytes)
    .resize({ width: plan.width, height: plan.height, fit: "fill" })
    .toBuffer();
  const tiles = await Promise.all(
    plan.tiles.map(async (tile) => {
      const data = await sharp(resized)
        .extract({ left: 0, top: tile.top, width: plan.width, height: tile.height })
        .jpeg({ quality: 82 })
        .toBuffer();
      return {
        base64: data.toString("base64"),
        width: plan.width,
        height: tile.height,
      };
    }),
  );
  return { hash, tiles };
}
