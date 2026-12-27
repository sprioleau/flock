import "server-only";
import { api } from "@convex/_generated/api";
import { graphicPatchSchema, type GraphicPatch } from "@flock/email-sdk";
import { z } from "zod";
import { startAgentGraphic } from "@/lib/graphics/agent-graphic";
import { createGraphic } from "@/lib/graphics/create-graphic";
import { buildGraphicBrandFromKit, type GraphicBrandKit } from "@/lib/graphics/resolve-brand";
import { GRAPHIC_SIZES } from "@/lib/graphics/recipe";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { loadImageBlock, setBlockImage, storeInContentStudio } from "./images";
import { createProgress, errorResult, screenshotBlocks, type RegisterTools } from "./tool-kit";
import { silentProgress, type ToolProgress } from "./progress";
import type { DraftPreview } from "./tools";

/*
  Graphics over MCP: the same recipe a person edits in the Content Studio
  and Flock's own agent edits in chat.
*/

async function readKit({ caller, canvasId }: { caller: McpCaller; canvasId: Parameters<typeof setBlockImage>[0]["target"]["canvasId"] | null }) {
  const bound = canvasId === null ? null : await caller.convex.query(api.brandKits.getBrandKitForCanvas, { canvasId });
  const kit = bound === null ? await caller.convex.query(api.brandKits.getActiveBrandKit, { sessionId: caller.sessionId }) : bound.kit;
  if (kit === null) {
    throw new McpToolError("There is no brand kit to make a graphic with.", { code: "NOT_FOUND", next: "Call scrape_brand with the company's site first." });
  }
  return kit as unknown as GraphicBrandKit;
}

export interface MadeGraphic {
  url: string;
  alt: string;
  width: number;
  height: number;
  /*
    What the checks still see after the automatic corrections.
  */
  notes: string[];
  preview: DraftPreview | null;
}

export async function makeGraphic({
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
  patch: GraphicPatch;
  alt: string | null;
  progress?: ToolProgress;
}): Promise<MadeGraphic> {
  const target = block === null ? null : await loadImageBlock({ caller, ...block });
  const currentSrc = editImageUrl ?? target?.currentSrc ?? null;
  const savedRecipe =
    currentSrc === null ? null : await caller.convex.query(api.assets.getGraphicRecipeByUrl, { sessionId: caller.sessionId, url: currentSrc });
  if (editImageUrl !== null && savedRecipe === null) {
    throw new McpToolError("That image is not a graphic, so it can't be edited as one.", {
      code: "INVALID_INPUT",
      next: "Leave editImageUrl out and pass the image as productUrl to make a new graphic with it.",
    });
  }
  const start = await startAgentGraphic({
    patch,
    currentSrc,
    savedRecipe,
    loadBrand: async () => buildGraphicBrandFromKit(await readKit({ caller, canvasId: target?.canvasId ?? null })),
  });
  if (!start.isOk) {
    throw new McpToolError(start.message, { code: "INVALID_INPUT", next: "Add the missing field and call make_graphic again." });
  }
  const made = await progress.during("graphic.making", () =>
    createGraphic({
      sessionId: caller.sessionId,
      recipe: start.recipe,
      patch,
      shouldFix: true,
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
    throw new McpToolError(made.message, { code: "UPSTREAM_FAILED", next: "Check that productUrl is an image from list_images, then call make_graphic again." });
  }
  const preview = target === null ? null : await setBlockImage({ caller, origin, target, src: made.src, alt: made.alt, progress });
  const size = GRAPHIC_SIZES[made.recipe.size];
  return { url: made.src, alt: made.alt, width: size.width, height: size.height, notes: made.findings.map((finding) => finding.message), preview };
}

export const registerGraphicTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "make_graphic",
    {
      title: "Make or change a graphic",
      description: [
        "Make a designed picture from a short headline, the brand's logo, font and colors and a real product image, with the product running off the edge and the words and logo on one line. Free: nothing is drawn by a model and the product's pixels are kept.",
        "Use it for an announcement hero, a feature banner or a social image. Pass documentId and blockId to put it in an email (the block's own image becomes the product when productUrl is left out), or neither to save it to the content studio only.",
        "To change a graphic, call it again on the same block (or with editImageUrl) and pass only what changes: the words, layout and product it has are kept. Logo contrast, headline size and the product's edge are corrected for you. Look at the picture before you show it.",
      ].join(" "),
      inputSchema: z.object({
        documentId: z.string().min(1).optional(),
        blockId: z.string().min(1).optional().describe("An image block id from get_email_outline. Needs documentId."),
        editImageUrl: z.string().url().optional().describe("The URL of a graphic made earlier, to change it outside an email."),
        alt: z.string().max(300).optional().describe("Alt text. Defaults to the words in the picture."),
        ...graphicPatchSchema.shape,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ documentId, blockId, editImageUrl, alt, ...patch }, ctx) => {
      try {
        if ((documentId === undefined) !== (blockId === undefined)) {
          throw new McpToolError("Pass documentId and blockId together.", { code: "INVALID_INPUT", next: "Call get_email_outline for an image block id, or leave both out." });
        }
        const made = await makeGraphic({
          caller,
          origin,
          block: documentId === undefined || blockId === undefined ? null : { documentId, blockId },
          editImageUrl: editImageUrl ?? null,
          patch,
          alt: alt ?? null,
          progress: createProgress(ctx),
        });
        const text = [
          `Made the graphic (${made.width}x${made.height})${made.preview === null ? "" : ` and set it on ${blockId}`}: ${made.url}`,
          made.notes.length === 0 ? "It passed every check." : `Still worth a look: ${made.notes.join(". ")}.`,
        ].join(" ");
        return {
          content: [{ type: "text", text }, ...(made.preview === null ? [] : screenshotBlocks(made.preview))],
          structuredContent: { summary: text, url: made.url, alt: made.alt, notes: made.notes, ...(made.preview === null ? {} : { editorUrl: made.preview.editorUrl }) },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
