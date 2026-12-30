import "server-only";
import { api } from "@convex/_generated/api";
import { layeredArtPatchSchema, type LayeredArtPatch } from "@flock/email-sdk";
import { z } from "zod";
import { createLayeredPicture, FALLBACK_LAYER_FONT, startAgentLayers } from "@/lib/graphics/layers/create-layered-art";
import type { LayeredArt } from "@/lib/graphics/layers/recipe";
import { buildGraphicBrandFromKit, type GraphicBrandKit } from "@/lib/graphics/resolve-brand";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { loadImageBlock, setBlockImage, storeInContentStudio } from "./images";
import { createProgress, errorResult, screenshotBlocks, type RegisterTools } from "./tool-kit";
import { silentProgress, type ToolProgress } from "./progress";
import type { DraftPreview } from "./tools";

/*
  Layered art over MCP: the same layers a person drags in the studio's layer
  editor and Flock's own agent sends in chat.
*/

export interface MadeLayers {
  url: string;
  alt: string;
  art: LayeredArt;
  notes: string[];
  preview: DraftPreview | null;
}

async function readBrandFont({ caller, canvasId }: { caller: McpCaller; canvasId: Parameters<typeof setBlockImage>[0]["target"]["canvasId"] | null }) {
  const bound = canvasId === null ? null : await caller.convex.query(api.brandKits.getBrandKitForCanvas, { canvasId });
  const kit = bound === null ? await caller.convex.query(api.brandKits.getActiveBrandKit, { sessionId: caller.sessionId }) : bound.kit;
  return kit === null ? FALLBACK_LAYER_FONT : (await buildGraphicBrandFromKit(kit as unknown as GraphicBrandKit)).font;
}

export async function makeLayers({
  caller,
  origin,
  block,
  editImageUrl,
  patch,
  alt,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  block: { documentId: string; blockId: string } | null;
  editImageUrl: string | null;
  patch: LayeredArtPatch;
  alt: string | null;
  progress?: ToolProgress;
}): Promise<MadeLayers> {
  const target = block === null ? null : await loadImageBlock({ caller, ...block });
  const currentSrc = editImageUrl ?? target?.currentSrc ?? null;
  const savedRecipe =
    currentSrc === null ? null : await caller.convex.query(api.assets.getGraphicRecipeByUrl, { sessionId: caller.sessionId, url: currentSrc });
  const start = await startAgentLayers({ patch, savedRecipe, loadFont: () => readBrandFont({ caller, canvasId: target?.canvasId ?? null }) });
  if (!start.isOk) {
    throw new McpToolError(start.message, { code: "INVALID_INPUT", next: "Fix that field and call layer_picture again." });
  }
  const made = await progress.during("graphic.making", () =>
    createLayeredPicture({
      sessionId: caller.sessionId,
      art: start.art,
      ...(alt === null ? {} : { alt }),
      storeImage: async ({ base64, mimeType, registration }) => ({
        isStored: true,
        src: await storeInContentStudio({
          caller,
          bytes: new Uint8Array(Buffer.from(base64, "base64")),
          mimeType,
          kind: "generated",
          name: registration?.name ?? null,
          alt: registration?.alt ?? null,
          prompt: null,
          sourceUrl: null,
          ...(registration?.graphicRecipe === undefined ? {} : { graphicRecipe: registration.graphicRecipe }),
          progress,
        }),
      }),
    }),
  );
  if (!made.isOk) {
    throw new McpToolError(made.message, { code: made.status === 422 ? "INVALID_INPUT" : "UPSTREAM_FAILED", next: "Check the image links and fonts, then call layer_picture again." });
  }
  const preview = target === null ? null : await setBlockImage({ caller, origin, target, src: made.src, alt: made.alt, progress });
  return { url: made.src, alt: made.alt, art: made.art, notes: made.findings.map((finding) => finding.message), preview };
}

/*
  What an agent needs to change one layer later, without the rest.
*/
function summarizeLayers(art: LayeredArt) {
  return art.layers.map((layer) => ({
    id: layer.id,
    type: layer.type,
    ...(layer.type === "text" ? { text: layer.text, size: layer.size } : {}),
    x: Math.round(layer.x),
    y: Math.round(layer.y),
    width: Math.round(layer.width),
    height: Math.round(layer.height),
    rotation: layer.rotation,
    ...(layer.group === null ? {} : { group: layer.group }),
  }));
}

export const registerLayerTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "layer_picture",
    {
      title: "Tilt and layer words, shapes and photos",
      description: [
        "Stack shapes, photos and words at any angle and bake them into one picture. Free: nothing is drawn by a model, and every word stays editable afterwards by you or the person.",
        "Reach for it whenever a design has words that tilt, or words or stickers that overlap a photo: a tilted sale sign, a price sticker, a label at an angle, a taped note. Email HTML can't tilt or overlap live text. Keep level words out of it, as live text blocks, so they can be read and edited in the email.",
        "A tilted sign is a box and its words with the same group, placed level, plus tilts: [{ group, degrees }]. Leave room around tilted layers so no corner is cut. Match the block's width in the email.",
        "Pass documentId and blockId to put it in an image block, or neither to save it to the content studio. To change one, call it again on the same block (or with editImageUrl) and send only what changes, by layer id: { layers: [{ id, text }] }. Look at the picture before you show it.",
      ].join(" "),
      inputSchema: z.object({
        documentId: z.string().min(1).optional(),
        blockId: z.string().min(1).optional().describe("An image block id from get_email_outline. Needs documentId."),
        editImageUrl: z.string().url().optional().describe("The URL of a layered picture made earlier, to change it outside an email."),
        alt: z.string().max(300).optional().describe("Alt text. Defaults to the words in the picture. Pass it when there are none."),
        ...layeredArtPatchSchema.shape,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ documentId, blockId, editImageUrl, alt, ...patch }, ctx) => {
      try {
        if ((documentId === undefined) !== (blockId === undefined)) {
          throw new McpToolError("Pass documentId and blockId together.", { code: "INVALID_INPUT", next: "Call get_email_outline for an image block id, or leave both out." });
        }
        const made = await makeLayers({
          caller,
          origin,
          block: documentId === undefined || blockId === undefined ? null : { documentId, blockId },
          editImageUrl: editImageUrl ?? null,
          patch,
          alt: alt ?? null,
          progress: createProgress(ctx),
        });
        const text = [
          `Made the picture (${made.art.width}x${made.art.height})${made.preview === null ? "" : ` and set it on ${blockId}`}: ${made.url}`,
          made.notes.length === 0 ? "" : `Still worth a look: ${made.notes.join(". ")}.`,
          made.alt === "" ? "It has no words, so pass alt to say what it shows." : "",
        ]
          .filter((part) => part !== "")
          .join(" ");
        return {
          content: [{ type: "text", text }, ...(made.preview === null ? [] : screenshotBlocks(made.preview))],
          structuredContent: {
            summary: text,
            url: made.url,
            alt: made.alt,
            notes: made.notes,
            layers: summarizeLayers(made.art),
            ...(made.preview === null ? {} : { editorUrl: made.preview.editorUrl }),
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
