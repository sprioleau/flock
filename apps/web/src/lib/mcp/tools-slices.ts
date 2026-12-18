import "server-only";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { ROOT_BLOCK_ID, type Block, type EmailDocument, type Operation } from "@flock/email-sdk";
import sharp from "sharp";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { fetchRemoteImage } from "@/lib/remote-image-fetch";
import {
  buildModule,
  cutKey,
  listCuts,
  ModuleBuildError,
  moduleSpecSchema,
  type CutImage,
  type ModuleSpec,
} from "@/lib/slice-rebuild/build-module";
import { cutSlice, renderGridPreview, sampleEdgeColor } from "@/lib/slice-rebuild/slice-image";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { errorResult, screenshotBlocks, type RegisterTools } from "./tool-kit";
import { buildEditorUrl, loadOwnedDraft, previewDoc } from "./tools";

/*
  Image-sliced emails (the whole design baked into full-width JPGs) import
  as pictures Flock cannot restyle or refill. inspect_slices shows the agent
  each slice with a measuring grid and its band color; rebuild_slices turns
  the slices of one module into one live section: band color, photos cut
  out of the slice, live copy and a real button. Run on the imported
  references, it gives save_brand_component live modules to lift.
*/

const MAX_SLICES = 8;

interface SliceSource {
  sectionId: string;
  src: string;
  alt: string;
}

function rootOrder(doc: EmailDocument): string[] {
  const root = doc[ROOT_BLOCK_ID];
  return root?.type === "root" ? [...root.childrenIds] : [];
}

function firstImage(doc: EmailDocument, blockId: string): Block | null {
  const block = doc[blockId];
  if (block === undefined) {
    return null;
  }
  if (block.type === "image") {
    return block;
  }
  for (const childId of block.childrenIds) {
    const found = firstImage(doc, childId);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

function resolveSlices({ doc, sectionIds }: { doc: EmailDocument; sectionIds: string[] }): SliceSource[] {
  const order = rootOrder(doc);
  const positions = sectionIds.map((id) => order.indexOf(id));
  const unknown = sectionIds.filter((_, index) => positions[index]! < 0);
  if (unknown.length > 0) {
    throw new McpToolError(`Not sections of that draft: ${unknown.join(", ")}.`, { code: "INVALID_INPUT", next: "Call get_email_outline for its section ids." });
  }
  if (positions.some((position, index) => index > 0 && position !== positions[index - 1]! + 1)) {
    throw new McpToolError("The sections must be consecutive and in reading order.", { code: "INVALID_INPUT", next: "Pass the module's slices top to bottom." });
  }
  return sectionIds.map((sectionId) => {
    const image = firstImage(doc, sectionId);
    if (image === null || image.type !== "image") {
      throw new McpToolError(`Section ${sectionId} holds no image, so it is not a slice.`, { code: "INVALID_INPUT", next: "Pass only sections that are image slices." });
    }
    return { sectionId, src: image.properties.src, alt: image.properties.alt };
  });
}

async function fetchSlice(slice: SliceSource): Promise<Uint8Array> {
  const fetched = await fetchRemoteImage(slice.src);
  if (!fetched.isOk) {
    throw new McpToolError(`Could not read the slice image of ${slice.sectionId}: ${fetched.message}`, { code: "UPSTREAM_FAILED", next: "Check the image loads in the draft, then try again." });
  }
  return fetched.bytes;
}

/*
  ---------------------------------------------------------------------------
  inspect_slices
  ---------------------------------------------------------------------------
*/

export async function inspectSlices({ caller, documentId, sectionIds }: { caller: McpCaller; documentId: string; sectionIds: string[] }) {
  const draft = await loadOwnedDraft(caller, documentId);
  const slices = resolveSlices({ doc: draft.storedDoc, sectionIds });
  return Promise.all(
    slices.map(async (slice) => {
      const bytes = await fetchSlice(slice);
      const [preview, edgeColor] = await Promise.all([renderGridPreview(bytes), sampleEdgeColor(bytes)]);
      return { ...slice, preview, edgeColor };
    }),
  );
}

/*
  ---------------------------------------------------------------------------
  rebuild_slices
  ---------------------------------------------------------------------------
*/

async function uploadCut({ caller, bytes, contentType, name, sourceUrl, alt }: { caller: McpCaller; bytes: Uint8Array; contentType: string; name: string; sourceUrl: string; alt: string }): Promise<string> {
  const postUrl = await caller.convex.mutation(api.files.generateUploadUrl, {});
  const upload = await fetch(postUrl, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: new Blob([bytes.buffer as ArrayBuffer], { type: contentType }),
  });
  if (!upload.ok) {
    throw new McpToolError("Could not store a cut-out image.", { code: "UPSTREAM_FAILED", next: "Try again in a moment." });
  }
  const { storageId } = (await upload.json()) as { storageId: Id<"_storage"> };
  const registered = await caller.convex.mutation(api.assets.register, {
    sessionId: caller.sessionId,
    storageId,
    kind: "scraped",
    name: name.slice(0, 60),
    alt,
    sourceUrl,
  });
  return registered.url;
}

export async function rebuildSlices({
  caller,
  origin,
  documentId,
  sectionIds,
  spec,
}: {
  caller: McpCaller;
  origin: string;
  documentId: string;
  sectionIds: string[];
  spec: ModuleSpec;
}) {
  const draft = await loadOwnedDraft(caller, documentId);
  const slices = resolveSlices({ doc: draft.storedDoc, sectionIds });
  const byId = new Map(slices.map((slice) => [slice.sectionId, slice]));
  const cuts = listCuts(spec);
  const outside = cuts.filter((cut) => !byId.has(cut.sectionId)).map((cut) => cut.sectionId);
  if (outside.length > 0) {
    throw new McpToolError(`Cuts name sections that are not being rebuilt: ${[...new Set(outside)].join(", ")}.`, {
      code: "INVALID_INPUT",
      next: "Cut photos and art only from the slices passed in sectionIds.",
    });
  }

  const bytesById = new Map<string, Uint8Array>();
  const widthById = new Map<string, number>();
  await Promise.all(
    slices.map(async (slice) => {
      const bytes = await fetchSlice(slice);
      bytesById.set(slice.sectionId, bytes);
      widthById.set(slice.sectionId, await sliceNaturalWidth(bytes));
    }),
  );
  const background = spec.background ?? (await sampleEdgeColor(bytesById.get(slices[0]!.sectionId)!));

  const altByKey = new Map<string, { alt: string; isPhoto: boolean }>();
  for (const item of spec.items) {
    if ("photos" in item) {
      item.photos.forEach((piece) => altByKey.set(cutKey(piece), { alt: piece.alt, isPhoto: true }));
    } else if ("art" in item) {
      altByKey.set(cutKey(item.art), { alt: item.art.alt, isPhoto: false });
    }
  }
  const images = new Map<string, CutImage>();
  await Promise.all(
    cuts.map(async (cut) => {
      const key = cutKey(cut);
      const meta = altByKey.get(key)!;
      const piece = await cutSlice({ bytes: bytesById.get(cut.sectionId)!, box: cut.box, format: meta.isPhoto ? "jpeg" : "png" });
      const url = await uploadCut({ caller, bytes: piece.bytes, contentType: piece.contentType, name: meta.alt, sourceUrl: byId.get(cut.sectionId)!.src, alt: meta.alt });
      /*
        Slices are usually exported at 2x, so a cut shows at half its pixels.
      */
      const sliceWidth = widthById.get(cut.sectionId)!;
      const scale = sliceWidth > 600 ? 600 / sliceWidth : 1;
      images.set(key, { url, widthPx: Math.max(1, Math.round(piece.width * scale)), heightPx: Math.max(1, Math.round(piece.height * scale)) });
    }),
  );

  let built;
  try {
    built = buildModule({ spec, background, cuts: images });
  } catch (error) {
    if (error instanceof ModuleBuildError) {
      throw new McpToolError(error.message, { code: "INVALID_INPUT", next: "Check every photo and art cut names a slice and a box." });
    }
    throw error;
  }

  const index = rootOrder(draft.storedDoc).indexOf(sectionIds[0]!);
  const ops: Operation[] = [
    ...sectionIds.map((blockId) => ({ name: "removeBlock", blockId }) as Operation),
    { name: "addSection", section: built.section, index, children: built.children } as Operation,
  ];
  const result = await caller.convex.mutation(api.documents.applyOperations, {
    documentId: draft.documentId,
    ops,
    context: { authorId: caller.userId, undoOwnerId: caller.sessionId, author: "agent", caller: "mcp", batchId: crypto.randomUUID() },
  });
  if (!result.isOk) {
    const reason = result.errors.map((error: { message: string }) => error.message).join(" ");
    throw new McpToolError(`The editor refused the rebuilt section on "${draft.name}": ${reason}`, { code: "CONFLICT", next: "Call get_email_outline on the draft and try again." });
  }
  const after = await loadOwnedDraft(caller, documentId);
  return {
    documentId: draft.documentId as string,
    name: draft.name,
    sectionId: built.section.id,
    background,
    editorUrl: buildEditorUrl({ origin, documentId: draft.documentId }),
    screenshot: await previewDoc({ doc: after.doc, width: "desktop" }),
  };
}

async function sliceNaturalWidth(bytes: Uint8Array): Promise<number> {
  const metadata = await sharp(bytes).metadata();
  return metadata.autoOrient?.width ?? metadata.width ?? 600;
}

/*
  ---------------------------------------------------------------------------
  Registration
  ---------------------------------------------------------------------------
*/

const sectionIdsSchema = z
  .array(z.string().min(1))
  .min(1)
  .max(MAX_SLICES)
  .describe("The module's image-slice sections, consecutive and top to bottom (get_email_outline or analyze_campaigns).");

export const registerSliceTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "inspect_slices",
    {
      title: "Inspect image slices",
      description:
        "Show each image slice of an imported email (a section that is one full-width picture with the design baked in) at 600px with a measuring grid every 0.1 of its width and height, plus the band color sampled from its edges. Read it before rebuild_slices to find each photo, piece of lettering and button, and the colors and type to match.",
      inputSchema: z.object({
        documentId: z.string().min(1).describe("The imported draft."),
        sectionIds: sectionIdsSchema,
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ documentId, sectionIds }) => {
      try {
        const slices = await inspectSlices({ caller, documentId, sectionIds });
        const content: CallToolResult["content"] = slices.flatMap((slice) => [
          {
            type: "text" as const,
            text: `Slice ${slice.sectionId}: ${slice.preview.naturalWidth}x${slice.preview.naturalHeight}px, band color ${slice.edgeColor ?? "unknown"}${slice.alt.length > 0 ? `, alt "${slice.alt}"` : ""}.`,
          },
          { type: "image" as const, data: slice.preview.base64, mimeType: slice.preview.mimeType },
        ]);
        return {
          content,
          structuredContent: {
            slices: slices.map((slice) => ({ sectionId: slice.sectionId, src: slice.src, widthPx: slice.preview.naturalWidth, heightPx: slice.preview.naturalHeight, edgeColor: slice.edgeColor })),
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "rebuild_slices",
    {
      title: "Rebuild image slices as a live section",
      description: [
        "Turn the image slices of one module into one live section that looks the same but can be rewritten: the band color, the photos cut out of the slices (with their rounding and frame), lettering or doodles kept as cut-out art, the copy as live text in matching type and the button as a real button. Replaces those slices in the draft in one undoable step.",
        "Call inspect_slices first and read the boxes off its grid. Cut photos tight to the photo (no band around it) and set the band color as background (or leave it out to use the sampled edge color). Retype every word the slice shows except hand-lettering, which stays art. Read type sizes off the 600px preview and pass them as fontSize (slices are usually 2x exports, so do not halve them again); body copy in a designed band is usually 16 to 20px. Then save the rebuilt section with save_brand_component: its slots are now live.",
      ].join("\n"),
      inputSchema: z.object({
        documentId: z.string().min(1).describe("The imported draft that holds the slices."),
        sectionIds: sectionIdsSchema,
        module: moduleSpecSchema,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ documentId, sectionIds, module: spec }) => {
      try {
        const rebuilt = await rebuildSlices({ caller, origin, documentId, sectionIds, spec });
        const content: CallToolResult["content"] = [
          { type: "text", text: `Rebuilt ${sectionIds.length} slice${sectionIds.length === 1 ? "" : "s"} as live section ${rebuilt.sectionId} on ${rebuilt.background ?? "no band color"}.` },
          ...screenshotBlocks(rebuilt),
        ];
        return {
          content,
          structuredContent: { documentId: rebuilt.documentId, sectionId: rebuilt.sectionId, background: rebuilt.background, editorUrl: rebuilt.editorUrl },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
