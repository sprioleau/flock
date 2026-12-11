import { ConvexError } from "convex/values";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { fetchAuthMutation } from "@/lib/auth/auth-server";
import { fetchRemoteImage } from "@/lib/remote-image-fetch";
import { GRID_IMAGE_ASSET_PREFIX } from "@/lib/image-grid/grid-model";
import { gridStyleSchema, imageGridSchema, normalizeGrid } from "@/lib/image-grid/grid-schema";
import { renderGridPng, type GridPhotoSource } from "@/lib/image-grid/render-grid-png";

/*
  POST /api/library/image-grid: the image grid studio's "Save as image".
  Draws the grid exactly as the studio shows it (renderGridPng) and stores
  the PNG in the session's library, transparent wherever the lines are
  transparent, so it can go into any image block and take on the section's
  color.

    request:  { sessionId, grid, style, width, height }
    response: { isOk: true, url } | { isOk: false, message }
*/

const requestBodySchema = z.object({
  sessionId: z.string().min(1),
  grid: imageGridSchema,
  style: gridStyleSchema,
  width: z.number().int().min(100).max(1200),
  height: z.number().int().min(60).max(1600),
});

function failureResponse({ message, status }: { message: string; status: number }): Response {
  return Response.json({ isOk: false, message }, { status });
}

export async function POST(request: Request) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return failureResponse({ status: 400, message: "That request wasn't valid JSON." });
  }
  const parsedBody = requestBodySchema.safeParse(json);
  if (!parsedBody.success) {
    return failureResponse({ status: 400, message: "That grid's settings aren't valid." });
  }
  const { sessionId, style, width, height } = parsedBody.data;
  const grid = normalizeGrid(parsedBody.data.grid);

  const wanted = grid.tracks.flatMap((track, trackIndex) =>
    track.cells.flatMap((cell, cellIndex) => (cell.image === null ? [] : [{ trackIndex, cellIndex, url: cell.image.url }])),
  );
  if (wanted.length === 0) {
    return failureResponse({ status: 400, message: "Add at least one photo to the grid first." });
  }

  const fetched = await Promise.all(wanted.map(async (photo) => ({ ...photo, result: await fetchRemoteImage(photo.url) })));
  const failed = fetched.find((photo) => !photo.result.isOk);
  if (failed !== undefined && !failed.result.isOk) {
    return failureResponse({ status: 422, message: failed.result.message });
  }
  const photos: GridPhotoSource[] = fetched.flatMap((photo) =>
    photo.result.isOk ? [{ trackIndex: photo.trackIndex, cellIndex: photo.cellIndex, bytes: photo.result.bytes }] : [],
  );

  let bytes: Uint8Array;
  try {
    bytes = await renderGridPng({ grid, style, width, height, photos });
  } catch (error) {
    console.error("[image-grid] render failed:", error);
    return failureResponse({ status: 422, message: "We couldn't read one of those photos to build the grid." });
  }

  try {
    const postUrl = await fetchAuthMutation(api.files.generateUploadUrl, {});
    const uploadResponse = await fetch(postUrl, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: new Blob([bytes.buffer as ArrayBuffer], { type: "image/png" }),
    });
    if (!uploadResponse.ok) {
      throw new Error(`Storage upload failed with status ${uploadResponse.status}`);
    }
    const { storageId } = (await uploadResponse.json()) as { storageId: Id<"_storage"> };
    const photoCount = photos.length;
    const alts = grid.tracks.flatMap((track) => track.cells.flatMap((cell) => (cell.image?.alt ? [cell.image.alt] : [])));
    const { url } = await fetchAuthMutation(api.assets.register, {
      sessionId,
      storageId,
      kind: "generated",
      name: `${GRID_IMAGE_ASSET_PREFIX}, ${photoCount} ${photoCount === 1 ? "photo" : "photos"}`,
      prompt: `Image grid of ${photoCount} photos`,
      alt: alts.join("; ").slice(0, 500),
    });
    return Response.json({ isOk: true, url });
  } catch (error) {
    if (error instanceof ConvexError) {
      return failureResponse({ status: 409, message: String(error.data) });
    }
    console.error("[image-grid] save failed:", error);
    return failureResponse({ status: 502, message: "We couldn't save that grid right now. Please try again." });
  }
}
