import { z } from "zod";
import { MAX_CELLS_PER_TRACK, MAX_TRACKS } from "./grid-model";

/*
  The grid as it crosses the wire to /api/library/image-grid. Sizes are
  re-normalised by the route, so a rounding drift on the client cannot
  push a tile off the canvas.
*/

const shareSchema = z.number().gt(0).max(1);

export const gridImageSchema = z.object({
  url: z.string().url().max(2048),
  alt: z.string().max(500),
  assetId: z.string().max(100).optional(),
  focalPoint: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
});

export const imageGridSchema = z.object({
  orientation: z.enum(["columns", "rows"]),
  tracks: z
    .array(
      z.object({
        id: z.string().max(40),
        size: shareSchema,
        cells: z
          .array(z.object({ id: z.string().max(40), size: shareSchema, image: gridImageSchema.nullable() }))
          .min(1)
          .max(MAX_CELLS_PER_TRACK),
      }),
    )
    .min(1)
    .max(MAX_TRACKS),
});

export const gridStyleSchema = z.object({
  gap: z.number().min(0).max(48),
  padding: z.number().min(0).max(64),
  radius: z.number().min(0).max(64),
  lineColor: z
    .string()
    .regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i)
    .nullable(),
});

export type ImageGridInput = z.infer<typeof imageGridSchema>;

/*
  Shares that add up to exactly 1, whatever the client sent.
*/
export function normalizeGrid(grid: ImageGridInput): ImageGridInput {
  const total = grid.tracks.reduce((sum, track) => sum + track.size, 0);
  return {
    ...grid,
    tracks: grid.tracks.map((track) => {
      const cellTotal = track.cells.reduce((sum, cell) => sum + cell.size, 0);
      return {
        ...track,
        size: track.size / total,
        cells: track.cells.map((cell) => ({ ...cell, size: cell.size / cellTotal })),
      };
    }),
  };
}
