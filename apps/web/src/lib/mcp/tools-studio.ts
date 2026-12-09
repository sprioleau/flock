import "server-only";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { CallToolResult } from "@modelcontextprotocol/server";
import sharp from "sharp";
import { z } from "zod";
import type { McpCaller } from "./caller";
import { createProgress, decodeCursor, errorResult, pageRows, requireConfirmation, type RegisterTools } from "./tool-kit";
import { McpToolError } from "./errors";

/*
  The content studio over MCP: the person's saved images, so an agent can
  find one and reuse it (apply_image takes its URL as imageUrl).
*/

const IMAGE_KINDS = ["uploaded", "generated", "logo", "social-card", "scraped"] as const;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_THUMBNAILS = 4;
const THUMBNAIL_WIDTH = 256;

export interface StudioImage {
  id: string;
  name: string;
  kind: (typeof IMAGE_KINDS)[number];
  url: string;
  alt: string | null;
  prompt: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: string;
}

interface AssetRow {
  _id: Id<"assets">;
  url: string;
  kind: (typeof IMAGE_KINDS)[number];
  name: string;
  alt?: string | undefined;
  prompt?: string | undefined;
  mimeType?: string | undefined;
  sizeBytes?: number | undefined;
  createdAtMs: number;
}

export function toStudioImage(row: AssetRow): StudioImage {
  return {
    id: row._id,
    name: row.name,
    kind: row.kind,
    url: row.url,
    alt: row.alt ?? null,
    prompt: row.prompt ?? null,
    mimeType: row.mimeType ?? null,
    sizeBytes: row.sizeBytes ?? null,
    createdAt: new Date(row.createdAtMs).toISOString(),
  };
}

export function matchAssets(
  rows: AssetRow[],
  { kind, search }: { kind: string | null; search: string | null },
): AssetRow[] {
  const needle = search?.trim().toLowerCase() ?? "";
  return rows
    .filter((row) => kind === null || row.kind === kind)
    .filter(
      (row) =>
        needle.length === 0 ||
        [row.name, row.alt, row.prompt].some((field) => field?.toLowerCase().includes(needle)),
    );
}

export function filterAssets(
  rows: AssetRow[],
  { kind, search, limit }: { kind: string | null; search: string | null; limit: number },
): AssetRow[] {
  return matchAssets(rows, { kind, search }).slice(0, limit);
}

const studioImageSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(IMAGE_KINDS),
  url: z.string(),
  alt: z.string().nullable(),
  prompt: z.string().nullable(),
  mimeType: z.string().nullable(),
  sizeBytes: z.number().nullable(),
  createdAt: z.string(),
});

export const listImagesOutputSchema = z.object({
  summary: z.string(),
  nextCursor: z.string().nullable(),
  images: z.array(studioImageSchema),
});

async function loadLibrary(caller: McpCaller): Promise<AssetRow[]> {
  return (await caller.convex.query(api.assets.listForSession, { sessionId: caller.sessionId })) as AssetRow[];
}

/*
  The caller's own image or "not found": the library list only holds their
  rows, so someone else's id looks the same as a missing one.
*/
async function loadOwnedImage(caller: McpCaller, imageId: string): Promise<AssetRow> {
  const row = (await loadLibrary(caller)).find((asset) => asset._id === imageId);
  if (row === undefined) {
    throw new McpToolError("No image with that id in your content studio. Call list_images for ids.", { code: "NOT_FOUND", next: "Call list_images for your image ids." });
  }
  return row;
}

async function makeThumbnail(url: string): Promise<{ data: string; mimeType: string } | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
      return null;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const resized = await sharp(bytes)
      .resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true })
      .jpeg({ quality: 70 })
      .toBuffer();
    return { data: resized.toString("base64"), mimeType: "image/jpeg" };
  } catch {
    return null;
  }
}

export const registerStudioTools: RegisterTools = ({ server, caller }) => {
  server.registerTool(
    "list_images",
    {
      title: "List content studio images",
      description:
        "List the images saved in the person's content studio, newest first, with id, name, kind, https URL, alt text, size and created time. Pass a URL to apply_image as imageUrl to reuse it. Filter by kind or search names, alt text and prompts. Set shouldIncludeThumbnails to also get small previews of the first few results. When nextCursor is not null there are more: pass it as cursor to get the next page.",
      inputSchema: z.object({
        kind: z.enum(IMAGE_KINDS).optional().describe("Only images of this kind."),
        search: z.string().max(200).optional().describe("Matches name, alt text or generation prompt."),
        limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Default ${DEFAULT_LIMIT}.`),
        shouldIncludeThumbnails: z
          .boolean()
          .optional()
          .describe(`Add small previews of the first ${MAX_THUMBNAILS} results. Off by default.`),
        cursor: z
          .string()
          .max(500)
          .optional()
          .describe("The nextCursor of the previous page, unchanged, with the same kind and search. Leave out for the first page."),
      }),
      outputSchema: listImagesOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args, ctx) => {
      try {
        const filters = { kind: args.kind ?? null, search: args.search?.trim() ?? null };
        const offset = decodeCursor({ tool: "list_images", cursor: args.cursor, filters });
        const library = await loadLibrary(caller);
        const matches = matchAssets(library, { kind: args.kind ?? null, search: args.search ?? null });
        const { page, nextCursor } = pageRows({ rows: matches, offset, limit: args.limit ?? DEFAULT_LIMIT, filters });
        const images = page.map(toStudioImage);
        const thumbnailTargets = args.shouldIncludeThumbnails === true ? images.slice(0, MAX_THUMBNAILS) : [];
        const imageBlocks: CallToolResult["content"] = [];
        if (thumbnailTargets.length > 0) {
          const progress = createProgress(ctx, 1);
          const thumbnails = await progress.during(
            { step: "studio.thumbnails", values: { count: thumbnailTargets.length } },
            () => Promise.all(thumbnailTargets.map((image) => makeThumbnail(image.url))),
          );
          thumbnails.forEach((thumbnail, index) => {
            if (thumbnail !== null) {
              imageBlocks.push({ type: "text", text: `Preview of ${thumbnailTargets[index]?.name} (id ${thumbnailTargets[index]?.id}):` });
              imageBlocks.push({ type: "image", data: thumbnail.data, mimeType: thumbnail.mimeType });
            }
          });
        }
        const summary =
          images.length === 0
            ? "No images in the content studio match."
            : `${images.length} of ${matches.length} image${matches.length === 1 ? "" : "s"} in the content studio${offset > 0 ? ` from number ${offset + 1}` : ""}.`;
        const lines = images.map(
          (image) => `${image.id} | ${image.kind} | ${image.name} | ${image.url}${image.alt === null ? "" : ` | alt: ${image.alt}`}`,
        );
        return {
          content: [
            {
              type: "text",
              text: [
                summary,
                ...lines,
                ...(nextCursor === null ? [] : [`More: pass cursor "${nextCursor}" for the next page.`]),
              ].join("\n"),
            },
            ...imageBlocks,
          ],
          structuredContent: { summary, nextCursor, images },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "rename_image",
    {
      title: "Rename a content studio image",
      description:
        "Rename an image in the person's content studio. Good names help you pick the right image later. The URL and any drafts using it are unchanged. A blank name resets to a default.",
      inputSchema: z.object({
        imageId: z.string().min(1).describe("An id from list_images."),
        name: z.string().min(1).max(80),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      try {
        const row = await loadOwnedImage(caller, args.imageId);
        await caller.convex.mutation(api.assets.rename, {
          sessionId: caller.sessionId,
          assetId: row._id,
          name: args.name,
        });
        const summary = `Renamed "${row.name}" to "${args.name.trim()}".`;
        return {
          content: [{ type: "text", text: summary }],
          structuredContent: { summary, id: row._id, name: args.name.trim() },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "delete_image",
    {
      title: "Delete a content studio image",
      description:
        "Permanently delete an image from the person's content studio, including the stored file. It cannot be undone. Flock refuses while any draft still shows the image and names those drafts, so remove it from them first. Two steps: the first call deletes nothing and returns confirmation_required with the image name, a thumbnail and a confirmationId; show it to the person, then call again with the same arguments and that confirmationId.",
      inputSchema: z.object({
        imageId: z.string().min(1).describe("An id from list_images."),
        confirmationId: z
          .string()
          .min(1)
          .max(100)
          .optional()
          .describe("From the confirmation_required result of the first call. Leave out on the first call."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async (args) => {
      try {
        const pending = await requireConfirmation({
          caller,
          tool: "delete_image",
          args: { imageId: args.imageId },
          confirmationId: args.confirmationId,
          describe: async () => {
            const target = await loadOwnedImage(caller, args.imageId);
            const thumbnail = await makeThumbnail(target.url);
            return {
              description: `Permanently delete the image "${target.name}" (${target.kind}) and its stored file from your content studio. This cannot be undone.`,
              details: { id: target._id, name: target.name, kind: target.kind, url: target.url },
              content:
                thumbnail === null ? [] : [{ type: "image", data: thumbnail.data, mimeType: thumbnail.mimeType }],
            };
          },
        });
        if (pending !== null) {
          return pending;
        }
        const row = await loadOwnedImage(caller, args.imageId);
        const result = await caller.convex.mutation(api.assets.remove, {
          sessionId: caller.sessionId,
          assetId: row._id,
        });
        if (!result.isOk) {
          const isUnknownUsage = result.draftNames.length === 0 && result.otherDraftCount === 0;
          const others =
            result.otherDraftCount > 0
              ? ` and ${result.otherDraftCount} other draft${result.otherDraftCount === 1 ? "" : "s"}`
              : "";
          const names = result.draftNames.map((name) => `"${name}"`).join(", ");
          const summary = isUnknownUsage
            ? `Not deleted: Flock could not confirm "${row.name}" is unused, because there are too many email blocks to check. It was kept to be safe. Delete it in the Flock content studio instead.`
            : `Not deleted: "${row.name}" is still used in ${names}${others}. Remove it from those drafts first.`;
          return {
            content: [{ type: "text", text: summary }],
            structuredContent: {
              summary,
              isDeleted: false,
              reason: "in_use",
              draftNames: result.draftNames,
              otherDraftCount: result.otherDraftCount,
            },
          };
        }
        const summary = `Deleted "${row.name}" from the content studio.`;
        return {
          content: [{ type: "text", text: summary }],
          structuredContent: { summary, isDeleted: true, id: row._id },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
