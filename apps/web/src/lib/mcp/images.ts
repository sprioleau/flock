import "server-only";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { EmailDocument } from "@flock/email-sdk";
import { toBrandGenerationContext, type BrandKitContextInput } from "@/app/api/chat/brand-context";
import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  IMAGE_GENERATION_CREDIT_COST,
  MAX_IMAGES_PER_GENERATION,
  type ImageAspectRatio,
} from "@/app/api/generate-image/constants";
import {
  generateEmailImage,
  isImageGenerationMocked,
  prepareReferenceImages,
} from "@/app/api/generate-image/generation";
import { guardUrl } from "@/lib/brand-kit-extraction/url-guard";
import { derivationSource, withNewPicture } from "@/lib/image-derivation/derived-image-properties";
import { loadHeadlineFont, type WebFontSource } from "@/lib/hero-type/headline-font";
import { setHeadlineIntoArt } from "@/lib/hero-type/set-headline-into-art";
import { fetchGuardedImageBytes } from "@/lib/image-traits/read-campaign-image-traits";
import type { McpCaller } from "./caller";
import type { EmailScreenshot } from "./email-screenshot";
import { McpToolError } from "./errors";
import { createImageCandidateStore, type ImageCandidate } from "./image-candidates";
import { silentProgress, type ToolProgress } from "./progress";
import {
  createConvexBackend,
  loadOwnedDraft,
  previewDoc,
  previewDraft,
  type DraftPreview,
} from "./tools";
import { runStoredContentAction } from "@/lib/headless-content-action";

/*
  IMAGES OVER MCP, with one rule from the person who owns Flock: only an
  image someone KEEPS is stored. Generating makes candidates; nothing goes
  to Convex storage or the content studio until a candidate is applied.

    generate_images  Flock's own model (FLUX.2 klein on Cloudflare, the
                     one the image panel uses). Charges credits, returns
                     previews and candidate ids. Stores nothing.
    apply_image      Stores ONE candidate in the content studio and sets it
                     on an image block. Unapplied candidates expire.
    upload_image     The person's own agent made the image elsewhere. An
                     upload is an explicit "keep", so it is stored, and can
                     be set on a block in the same call.

  A data: URL never enters a document. Candidate previews are rendered from
  an in-memory copy of the draft; the stored draft only ever gets the https
  URL that storage hands back.
*/

const candidateStore = createImageCandidateStore();

const MAX_UPLOAD_BYTES = 8_000_000;
const ALLOWED_UPLOAD_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export interface ImageBlockTarget {
  documentId: Id<"documents">;
  canvasId: Id<"canvases">;
  name: string;
  doc: EmailDocument;
  blockId: string;
  currentSrc: string | null;
}

/*
  Placeholder art is not a subject worth keeping: using it as a reference
  would ask the model to redraw a grey box.
*/
function isRealImageUrl(src: unknown): src is string {
  return typeof src === "string" && src.startsWith("https://") && !src.includes("placehold.co");
}

export async function loadImageBlock({
  caller,
  documentId,
  blockId,
}: {
  caller: McpCaller;
  documentId: string;
  blockId: string;
}): Promise<ImageBlockTarget> {
  const draft = await loadOwnedDraft(caller, documentId);
  const block = draft.doc[blockId];
  if (block === undefined) {
    throw new McpToolError(`No block ${blockId} in this draft. Call get_email_outline for block ids.`, { code: "NOT_FOUND", next: "Call get_email_outline for the draft's block ids." });
  }
  if (block.type !== "image") {
    throw new McpToolError(`Block ${blockId} is a ${block.type} block, not an image block.`, { code: "INVALID_INPUT", next: "Call get_email_outline and pick a block of type image." });
  }
  const src = (block.properties as { src?: unknown }).src;
  return { ...draft, blockId, currentSrc: isRealImageUrl(src) ? src : null };
}

/*
  The brand's look feeds the image prompt, as it does in the editor.
*/
async function readBrandGenerationContext(caller: McpCaller, canvasId: Id<"canvases"> | null) {
  const resolved =
    canvasId === null
      ? await caller.convex.query(api.brandKits.getActiveBrandKit, { sessionId: caller.sessionId })
      : await caller.convex.query(api.brandKits.getBrandKitForCanvas, { canvasId });
  if (resolved === null) {
    return null;
  }
  const kit = "kit" in resolved ? resolved.kit : resolved;
  return toBrandGenerationContext(kit as unknown as BrandKitContextInput);
}

function withImageInBlock({ doc, blockId, src, alt }: { doc: EmailDocument; blockId: string; src: string; alt: string }) {
  const block = doc[blockId];
  if (block === undefined) {
    return doc;
  }
  return {
    ...doc,
    [blockId]: { ...block, properties: { ...block.properties, src, alt } },
  } as EmailDocument;
}

export interface GeneratedCandidate {
  candidateId: string;
  alt: string;
  /*
    The image alone, or the whole email with it in place when a block was
    named.
  */
  preview: EmailScreenshot | { base64: string; mimeType: string };
}

export interface GenerateImagesResult {
  candidates: GeneratedCandidate[];
  failedCount: number;
  creditsCharged: number;
  usedReference: boolean;
  expiresInMinutes: number;
}

export async function generateImages({
  caller,
  prompt,
  count,
  aspectRatio,
  referenceImageUrls,
  documentId,
  blockId,
  shouldUseBlockImage,
  progress = silentProgress,
}: {
  caller: McpCaller;
  prompt: string;
  count: number;
  aspectRatio: ImageAspectRatio | null;
  referenceImageUrls: string[];
  documentId: string | null;
  blockId: string | null;
  shouldUseBlockImage: boolean;
  progress?: ToolProgress;
}): Promise<GenerateImagesResult> {
  if (blockId !== null && documentId === null) {
    throw new McpToolError("Pass documentId with blockId.", { code: "INVALID_INPUT", next: "Add the documentId of the draft that holds the block." });
  }
  const target =
    documentId !== null && blockId !== null ? await loadImageBlock({ caller, documentId, blockId }) : null;
  const draft = target ?? (documentId === null ? null : await loadOwnedDraft(caller, documentId));

  /*
    As in the image panel: the block's own image is the reference by
    default, so "make her jump" edits the photo that is there.
  */
  const references = [...referenceImageUrls];
  if (target?.currentSrc && shouldUseBlockImage && !references.includes(target.currentSrc)) {
    references.unshift(target.currentSrc);
  }
  const imageCount = Math.min(Math.max(1, Math.floor(count)), MAX_IMAGES_PER_GENERATION);
  const isMocked = isImageGenerationMocked({});
  const creditCost = isMocked ? 0 : imageCount * IMAGE_GENERATION_CREDIT_COST;
  if (creditCost > 0) {
    const charge = await caller.convex.mutation(api.authCredits.spend, {
      sessionId: caller.sessionId,
      amount: creditCost,
    });
    if (!charge.isAllowed) {
      throw new McpToolError(
        `Not enough credits: ${imageCount} image${imageCount === 1 ? "" : "s"} cost ${creditCost}. They refill automatically.`,
        { code: "INSUFFICIENT_CREDITS", next: "Ask for fewer images, wait for credits to refill, or use upload_image with an image the person already has." },
      );
    }
  }

  const isReadingReferences = !isMocked && references.length > 0;
  progress.setTotal(1 + (isReadingReferences ? 1 : 0) + (target === null ? 0 : 1));
  let referenceImages: Blob[] = [];
  if (isReadingReferences) {
    const prepared = await progress.during("images.references", () => prepareReferenceImages({ urls: references }));
    if (!prepared.isPrepared) {
      throw new McpToolError(prepared.message, { code: "INVALID_INPUT", next: "Check the referenceImageUrls, or call generate_images again without them." });
    }
    referenceImages = prepared.images;
  }

  const brandGenerationContext = await readBrandGenerationContext(caller, draft?.canvasId ?? null);
  const outcomes = await progress.during(
    { step: "images.generating", values: { count: imageCount === 1 ? "1 image" : `${imageCount} images` } },
    () =>
      Promise.all(
        Array.from({ length: imageCount }, (_unused, variation) =>
          generateEmailImage({
            prompt,
            brandGenerationContext,
            referenceImages,
            variation,
            aspectRatio: aspectRatio ?? DEFAULT_IMAGE_ASPECT_RATIO,
          }),
        ),
      ),
  );

  const candidates: GeneratedCandidate[] = [];
  for (const outcome of outcomes) {
    if (!outcome.isGenerated) {
      continue;
    }
    const candidate = await candidateStore.put({
      ownerUserId: caller.userId,
      base64: outcome.base64,
      mimeType: outcome.mimeType,
      alt: outcome.alt,
      prompt,
    });
    candidates.push({
      candidateId: candidate.candidateId,
      alt: outcome.alt,
      preview: { base64: candidate.base64, mimeType: candidate.mimeType },
    });
  }
  if (candidates.length === 0) {
    const firstFailure = outcomes.find((outcome) => !outcome.isGenerated);
    throw new McpToolError(
      firstFailure !== undefined && !firstFailure.isGenerated
        ? `No image was generated: ${firstFailure.message}`
        : "No image was generated. Try again.",
      { code: "UPSTREAM_FAILED", next: "Call generate_images again, perhaps with a simpler prompt." },
    );
  }

  /*
    Preview each candidate IN the email, the way clicking a choice previews
    it on the canvas. Rendered from an in-memory copy: the stored draft is
    untouched until apply_image.
  */
  if (target !== null) {
    await progress.step("images.rendering");
    for (const candidate of candidates) {
      const stored = await candidateStore.get({ candidateId: candidate.candidateId, ownerUserId: caller.userId });
      if (stored === null) {
        continue;
      }
      candidate.preview = await previewDoc({
        doc: withImageInBlock({
          doc: target.doc,
          blockId: target.blockId,
          src: `data:${stored.mimeType};base64,${stored.base64}`,
          alt: stored.alt,
        }),
        width: "desktop",
      });
    }
  }

  return {
    candidates,
    failedCount: outcomes.length - candidates.length,
    creditsCharged: creditCost,
    usedReference: references.length > 0,
    expiresInMinutes: candidateStore.ttlMinutes,
  };
}

/*
  Bytes to Convex storage, registered in the caller's content studio.
*/
export async function storeInContentStudio({
  caller,
  bytes,
  mimeType,
  kind,
  name,
  alt,
  prompt,
  sourceUrl,
  graphicRecipe,
  progress,
}: {
  progress: ToolProgress;
  caller: McpCaller;
  /*
    Only for a graphic: what it was baked from, so it can be edited.
  */
  graphicRecipe?: string;
  bytes: Uint8Array;
  mimeType: string;
  kind: "generated" | "uploaded";
  name: string | null;
  alt: string | null;
  prompt: string | null;
  sourceUrl: string | null;
}): Promise<string> {
  await progress.step("image.saving");
  const postUrl = await caller.convex.mutation(api.files.generateUploadUrl, {});
  const upload = await fetch(postUrl, {
    method: "POST",
    headers: { "Content-Type": mimeType },
    body: new Blob([bytes.buffer as ArrayBuffer], { type: mimeType }),
  });
  if (!upload.ok) {
    throw new McpToolError("The image could not be saved. Try again.", { code: "UPSTREAM_FAILED", next: "Call the tool again with the same image." });
  }
  const { storageId } = (await upload.json()) as { storageId: Id<"_storage"> };
  const registered = await caller.convex.mutation(api.assets.register, {
    sessionId: caller.sessionId,
    storageId,
    kind,
    ...(name === null ? {} : { name: name.slice(0, 80) }),
    ...(alt === null ? {} : { alt }),
    ...(prompt === null ? {} : { prompt }),
    ...(sourceUrl === null ? {} : { sourceUrl }),
    ...(graphicRecipe === undefined ? {} : { graphicRecipe }),
  });
  return registered.url;
}

export async function setBlockImage({
  caller,
  origin,
  target,
  src,
  alt,
  derivedFrom,
  progress,
}: {
  progress: ToolProgress;
  caller: McpCaller;
  origin: string;
  target: ImageBlockTarget;
  src: string;
  alt: string;
  /*
    The headline set into this picture, kept so a later change re-renders
    from the clean art. Any other new picture drops the old one's.
  */
  derivedFrom?: { src: string; tool: string; params: Record<string, string | number | boolean> };
}): Promise<DraftPreview> {
  if (!src.startsWith("https://")) {
    /*
      The guard the person asked for: an email must never carry an inline
      base64 image, so only a stored https URL can reach a block.
    */
    throw new McpToolError("Only an https image URL can be set on a block.", { code: "INVALID_INPUT", next: "Pass an https URL, for example one from list_images." });
  }
  await progress.step("image.setting");
  const result = await runStoredContentAction({
    backend: createConvexBackend(caller),
    documentId: target.documentId,
    name: "replaceBlockProperties",
    input: {
      name: "replaceBlockProperties",
      blockId: target.blockId,
      properties: withNewPicture({
        properties: (target.doc[target.blockId]?.properties ?? {}) as Record<string, unknown>,
        src,
        alt,
        ...(derivedFrom === undefined ? {} : { derivedFrom }),
      }),
    },
    context: {
      authorId: caller.userId,
      undoOwnerId: caller.sessionId,
      author: "agent",
      caller: "mcp",
      batchId: crypto.randomUUID(),
    },
  });
  if (!result.isOk) {
    throw new McpToolError(
      `The image was saved but not set on the block: ${result.errors.map((error) => error.message).join(" ")}`,
      { code: "UPSTREAM_FAILED", next: "Call get_email_outline to check the block, then apply_image with the imageUrl from list_images." },
    );
  }
  return previewDraft({ caller, origin, documentId: target.documentId, width: "desktop", progress });
}

export interface AppliedImage {
  url: string;
  preview: DraftPreview;
}

/*
  Keep one image: a candidate from generate_images (stored now, for the
  first time) or an image already in the content studio (used as is).
*/
export async function applyImage({
  caller,
  origin,
  documentId,
  blockId,
  candidateId,
  imageUrl,
  alt,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  documentId: string;
  blockId: string;
  candidateId: string | null;
  imageUrl: string | null;
  alt: string | null;
  progress?: ToolProgress;
}): Promise<AppliedImage> {
  if ((candidateId === null) === (imageUrl === null)) {
    throw new McpToolError("Pass exactly one of candidateId (from generate_images) or imageUrl.", { code: "INVALID_INPUT", next: "Send either candidateId or imageUrl, not both." });
  }
  const target = await loadImageBlock({ caller, documentId, blockId });
  let url: string;
  let finalAlt = alt;
  if (candidateId !== null) {
    const candidate: ImageCandidate | null = await candidateStore.get({ candidateId, ownerUserId: caller.userId });
    if (candidate === null) {
      throw new McpToolError(
        `Candidate ${candidateId} has expired or was never made. Run generate_images again (it keeps candidates for ${candidateStore.ttlMinutes} minutes).`,
        { code: "CANDIDATE_EXPIRED", next: "Call generate_images again, then apply_image with the new candidateId." },
      );
    }
    url = await storeInContentStudio({
      caller,
      bytes: new Uint8Array(Buffer.from(candidate.base64, "base64")),
      mimeType: candidate.mimeType,
      kind: "generated",
      name: null,
      alt: alt ?? candidate.alt,
      prompt: candidate.prompt,
      sourceUrl: null,
      progress,
    });
    await candidateStore.delete(candidateId);
    finalAlt = alt ?? candidate.alt;
  } else {
    url = imageUrl as string;
  }
  const preview = await setBlockImage({ caller, origin, target, src: url, alt: finalAlt ?? "", progress });
  return { url, preview };
}

export interface ImageHeadlineResult {
  url: string;
  alt: string;
  fontFamily: string | null;
  isBrandFont: boolean;
  preview: DraftPreview;
}

/*
  Set a headline into the picture of an image block, the way brands bake a
  hero's headline into its art. Always rendered from the clean art: a block
  that already carries a set headline is re-rendered from its artSrc, so
  changing the words never stacks type on type.
*/
export async function setImageHeadline({
  caller,
  origin,
  documentId,
  blockId,
  headline,
  eyebrow,
  subline,
  side,
  vertical,
  textColor,
  fontFamily,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  documentId: string;
  blockId: string;
  headline: string;
  eyebrow: string | null;
  subline: string | null;
  side: "left" | "center" | "right";
  vertical: "top" | "middle" | "bottom";
  textColor: string | null;
  fontFamily: string | null;
  progress?: ToolProgress;
}): Promise<ImageHeadlineResult> {
  const target = await loadImageBlock({ caller, documentId, blockId });
  const properties = (target.doc[blockId]?.properties ?? {}) as { derivedFrom?: { src?: unknown; tool?: unknown } };
  const artSrc = derivationSource({ src: target.currentSrc, derivedFrom: properties.derivedFrom, tool: "set_image_headline" });
  if (artSrc === null) {
    throw new McpToolError("This image block has no picture to set a headline into.", {
      code: "INVALID_INPUT",
      next: "Make the art with generate_images (leave the headline's half clean), apply_image it to this block, then call set_image_headline.",
    });
  }
  progress.setTotal(5);
  const art = await progress.during("headline.art", () => fetchGuardedImageBytes({ url: artSrc }));
  if (art === null) {
    throw new McpToolError("The block's picture could not be read.", { code: "UPSTREAM_FAILED", next: "Apply the art again with apply_image, then call set_image_headline." });
  }
  const webFonts = ((target.doc.root?.properties as { webFonts?: WebFontSource[] } | undefined)?.webFonts ?? []).filter(
    (font) => typeof font.family === "string" && typeof font.url === "string",
  );
  const font = await progress.during("headline.font", () => loadHeadlineFont({ family: fontFamily, webFonts }));
  const layout = {
    headline,
    side,
    vertical,
    ...(eyebrow === null ? {} : { eyebrow }),
    ...(subline === null ? {} : { subline }),
    ...(textColor === null ? {} : { textColor }),
  };
  const rendered = await progress.during("headline.setting", () => setHeadlineIntoArt({ art, layout, font }));
  const alt = [eyebrow, headline, subline].filter((part) => part !== null && part.length > 0).join(" ");
  const url = await storeInContentStudio({
    caller,
    bytes: new Uint8Array(rendered.bytes),
    mimeType: rendered.mimeType,
    kind: "generated",
    name: `Headline: ${headline}`,
    alt,
    prompt: null,
    sourceUrl: artSrc,
    progress,
  });
  const preview = await setBlockImage({
    caller,
    origin,
    target,
    src: url,
    alt,
    derivedFrom: { src: artSrc, tool: "set_image_headline", params: { ...layout, ...(font === null ? {} : { fontFamily: font.family }) } },
    progress,
  });
  return { url, alt, fontFamily: font?.family ?? null, isBrandFont: font !== null, preview };
}

async function readUploadBytes({
  url,
  base64,
  mimeType,
}: {
  url: string | null;
  base64: string | null;
  mimeType: string | null;
}): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if ((url === null) === (base64 === null)) {
    throw new McpToolError("Pass exactly one of url or base64.", { code: "INVALID_INPUT", next: "Send either url or base64, not both." });
  }
  if (base64 !== null) {
    const type = mimeType ?? "image/png";
    if (!ALLOWED_UPLOAD_TYPES.has(type)) {
      throw new McpToolError("Upload a PNG, JPEG, WebP or GIF image.", { code: "INVALID_INPUT", next: "Convert the image to PNG, JPEG, WebP or GIF and call upload_image again." });
    }
    const bytes = new Uint8Array(Buffer.from(base64.replace(/^data:[^,]+,/, ""), "base64"));
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw new McpToolError("The image is empty or larger than 8 MB.", { code: "INVALID_INPUT", next: "Send a smaller image, or pass a public https url instead." });
    }
    return { bytes, mimeType: type };
  }
  const guarded = await guardUrl(url as string);
  if (!guarded.isAllowed) {
    throw new McpToolError(`That image URL can't be fetched: ${guarded.reason}`, { code: "INVALID_INPUT", next: "Pass a public https image URL." });
  }
  const response = await fetch(guarded.url, { redirect: "error", signal: AbortSignal.timeout(20_000) }).catch(
    () => null,
  );
  if (response === null || !response.ok) {
    throw new McpToolError("The image URL could not be downloaded.", { code: "UPSTREAM_FAILED", next: "Check the URL opens in a browser, or send the image as base64." });
  }
  const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
  if (!ALLOWED_UPLOAD_TYPES.has(type)) {
    throw new McpToolError("The URL is not a PNG, JPEG, WebP or GIF image.", { code: "INVALID_INPUT", next: "Pass a direct link to a PNG, JPEG, WebP or GIF file." });
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new McpToolError("The image is empty or larger than 8 MB.", { code: "INVALID_INPUT", next: "Send a smaller image, or pass a public https url instead." });
  }
  return { bytes, mimeType: type };
}

export interface UploadedImage {
  url: string;
  preview: DraftPreview | null;
}

/*
  An image the person's own agent made. Uploading IS the intent to keep it,
  so it goes straight to the content studio as "uploaded".
*/
export async function uploadImage({
  caller,
  origin,
  url,
  base64,
  mimeType,
  name,
  alt,
  documentId,
  blockId,
  progress = silentProgress,
}: {
  progress?: ToolProgress;
  caller: McpCaller;
  origin: string;
  url: string | null;
  base64: string | null;
  mimeType: string | null;
  name: string | null;
  alt: string | null;
  documentId: string | null;
  blockId: string | null;
}): Promise<UploadedImage> {
  if ((documentId === null) !== (blockId === null)) {
    throw new McpToolError("Pass documentId and blockId together to set the image on a block.", { code: "INVALID_INPUT", next: "Add the missing documentId or blockId, or leave both out to only save the image." });
  }
  const target =
    documentId !== null && blockId !== null ? await loadImageBlock({ caller, documentId, blockId }) : null;
  const upload =
    url === null
      ? await readUploadBytes({ url, base64, mimeType })
      : await progress.during("image.downloading", () => readUploadBytes({ url, base64, mimeType }));
  const storedUrl = await storeInContentStudio({
    caller,
    bytes: upload.bytes,
    mimeType: upload.mimeType,
    kind: "uploaded",
    name,
    alt,
    prompt: null,
    sourceUrl: url,
    progress,
  });
  const preview =
    target === null ? null : await setBlockImage({ caller, origin, target, src: storedUrl, alt: alt ?? "", progress });
  return { url: storedUrl, preview };
}

