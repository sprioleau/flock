import "server-only";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { makeGif, type GifEffect } from "@/lib/animate/make-gif";
import { matchBackground } from "@/lib/animate/match-background";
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
  const url = await storeImage({ caller, bytes: gif.bytes, contentType: "image/gif", name, alt });
  return { url, ...gif, sizeBytes: gif.bytes.byteLength };
}

async function storeImage({ caller, bytes, contentType, name, alt }: { caller: McpCaller; bytes: Uint8Array; contentType: string; name: string; alt: string }): Promise<string> {
  const postUrl = await caller.convex.mutation(api.files.generateUploadUrl, {});
  const upload = await fetch(postUrl, { method: "POST", headers: { "Content-Type": contentType }, body: new Blob([bytes.buffer as ArrayBuffer], { type: contentType }) });
  if (!upload.ok) {
    throw new McpToolError("Could not store the image.", { code: "UPSTREAM_FAILED", next: "Try again in a moment." });
  }
  const { storageId } = (await upload.json()) as { storageId: Id<"_storage"> };
  const registered = await caller.convex.mutation(api.assets.register, { sessionId: caller.sessionId, storageId, kind: "uploaded", name: name.slice(0, 60), alt });
  return registered.url;
}

export async function matchImageBackground({ caller, imageUrl, color, name, alt }: { caller: McpCaller; imageUrl: string; color: string; name: string; alt: string }) {
  const fetched = await fetchRemoteImage(imageUrl);
  if (!fetched.isOk) {
    throw new McpToolError(`Could not read ${imageUrl}: ${fetched.message}`, { code: "UPSTREAM_FAILED", next: "Use an image URL from list_images." });
  }
  const matched = await matchBackground({ bytes: fetched.bytes, color });
  if (matched.replacedShare < 0.05) {
    throw new McpToolError(`Found no plain background to recolor (the edges are ${matched.edgeColor} and busy).`, {
      code: "INVALID_INPUT",
      next: "Use it for art or lettering on a plain background, not a photo.",
    });
  }
  const url = await storeImage({ caller, bytes: matched.bytes, contentType: "image/png", name, alt });
  return { url, width: matched.width, height: matched.height, replacedShare: matched.replacedShare, edgeColor: matched.edgeColor };
}

export const registerAnimateTools: RegisterTools = ({ server, caller }) => {
  server.registerTool(
    "match_image_background",
    {
      title: "Match an image's background to a color",
      description:
        "Recolor the plain background of lettering, a drawing or a product cut-out to an exact color, so it sits in an email band instead of on a box of a slightly different shade (generated lettering usually comes back on its own warmer panel with a vignette). Only the background touching the edges changes; the letters or subject keep their colors. Saves a new PNG to the content studio and returns its URL.",
      inputSchema: z.object({
        imageUrl: z.string().url().startsWith("https://").describe("The image (list_images or a generated image's saved URL)."),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).describe("The band's color, e.g. #ffd60a."),
        name: z.string().min(1).max(60),
        alt: z.string().min(1).max(300),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ imageUrl, color, name, alt }) => {
      try {
        const matched = await matchImageBackground({ caller, imageUrl, color, name, alt });
        const text = `Saved "${name}" on ${color.toLowerCase()} (${Math.round(matched.replacedShare * 100)}% of it was background, ${matched.edgeColor} before). URL: ${matched.url}`;
        return { content: [{ type: "text", text }], structuredContent: matched };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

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
