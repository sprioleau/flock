import "server-only";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { makeGif, type GifEffect } from "@/lib/animate/make-gif";
import { fetchRemoteImage } from "@/lib/remote-image-fetch";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { errorResult, type RegisterTools } from "./tool-kit";

/*
  animate_images: an animated GIF from the person's own photos, saved to
  their content studio, for a brand whose emails animate (analyze_campaigns
  counts GIFs; image-style.md says what moves).
*/

const RATIOS = { "1:1": 1, "4:5": 4 / 5, "4:3": 4 / 3, "3:2": 3 / 2, "16:9": 16 / 9 } as const;

export async function animateImages({
  caller,
  imageUrls,
  effect,
  width,
  aspect,
  holdMs,
  name,
  alt,
}: {
  caller: McpCaller;
  imageUrls: string[];
  effect: GifEffect;
  width: number;
  aspect: keyof typeof RATIOS | undefined;
  holdMs: number | undefined;
  name: string;
  alt: string;
}) {
  const sources = await Promise.all(
    imageUrls.map(async (url) => {
      const fetched = await fetchRemoteImage(url);
      if (!fetched.isOk) {
        throw new McpToolError(`Could not read ${url}: ${fetched.message}`, { code: "UPSTREAM_FAILED", next: "Use image URLs from list_images." });
      }
      return fetched.bytes;
    }),
  );
  let gif;
  try {
    gif = await makeGif({ sources, effect, width, ...(aspect === undefined ? {} : { ratio: RATIOS[aspect] }), ...(holdMs === undefined ? {} : { holdMs }) });
  } catch (error) {
    throw new McpToolError(error instanceof Error ? error.message : String(error), { code: "INVALID_INPUT", next: "Use two to four photos for a slideshow, or one for zoom, at a smaller width." });
  }
  const postUrl = await caller.convex.mutation(api.files.generateUploadUrl, {});
  const upload = await fetch(postUrl, { method: "POST", headers: { "Content-Type": "image/gif" }, body: new Blob([gif.bytes.buffer as ArrayBuffer], { type: "image/gif" }) });
  if (!upload.ok) {
    throw new McpToolError("Could not store the GIF.", { code: "UPSTREAM_FAILED", next: "Try again in a moment." });
  }
  const { storageId } = (await upload.json()) as { storageId: Id<"_storage"> };
  const registered = await caller.convex.mutation(api.assets.register, {
    sessionId: caller.sessionId,
    storageId,
    kind: "uploaded",
    name: name.slice(0, 60),
    alt,
  });
  return { url: registered.url, ...gif, sizeBytes: gif.bytes.byteLength };
}

export const registerAnimateTools: RegisterTools = ({ server, caller }) => {
  server.registerTool(
    "animate_images",
    {
      title: "Make an animated GIF",
      description:
        "Make an animated GIF from the person's own photos and save it to their content studio: a slideshow that crossfades between 2 to 4 photos (products in a range, steps of a recipe) or a slow push-in on one photo. It loops, opens on a full photo (Outlook shows only the first frame) and stays under 2.5 MB. Use it when the brand's emails animate (analyze_campaigns counts GIFs) or a moment would read better moving; then put the returned URL in an image slot. Returns the URL, size and length.",
      inputSchema: z.object({
        imageUrls: z.array(z.string().url().startsWith("https://")).min(1).max(4).describe("The photos, in order (list_images)."),
        effect: z.enum(["slideshow", "zoom"]).describe("slideshow: 2 to 4 photos crossfading. zoom: one photo, slow push-in."),
        width: z.number().int().min(200).max(600).optional().describe("Width in px, default 560. Half-width slots want about 280."),
        aspect: z.enum(["1:1", "4:5", "4:3", "3:2", "16:9"]).optional().describe("Frame proportion. Default: the first photo's own."),
        holdMs: z.number().int().min(600).max(4000).optional().describe("How long each photo holds, or the push-in lasts. Default 1600."),
        name: z.string().min(1).max(60).describe("A name for the content studio."),
        alt: z.string().min(1).max(300).describe("Alt text for the GIF: what it shows."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ imageUrls, effect, width, aspect, holdMs, name, alt }) => {
      try {
        const made = await animateImages({ caller, imageUrls, effect, width: width ?? 560, aspect, holdMs, name, alt });
        const text = `Saved "${name}": ${made.width}x${made.height}px, ${made.frameCount} frames, ${(made.durationMs / 1000).toFixed(1)}s loop, ${Math.round(made.sizeBytes / 1000)} KB. URL: ${made.url}`;
        const content: CallToolResult["content"] = [{ type: "text", text }];
        return {
          content,
          structuredContent: { url: made.url, width: made.width, height: made.height, frameCount: made.frameCount, durationMs: made.durationMs, sizeBytes: made.sizeBytes },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
