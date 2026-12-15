"use client";

import type { AnimationFit } from "@/lib/images/animation-limits";
import type { ConvexReactClient } from "convex/react";
import type { BlockId } from "@flock/email-sdk";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  GENERATE_IMAGE_API_PATH,
  type GenerateImageErrorResponseBody,
  type GenerateImageResponseBody,
} from "@/app/api/generate-image/contract";
import {
  REMOVE_BACKGROUND_API_PATH,
  type RemoveBackgroundErrorResponseBody,
  type RemoveBackgroundMethod,
  type RemoveBackgroundResponseBody,
} from "@/app/api/remove-background/contract";
import {
  ANIMATE_IMAGES_API_PATH,
  type AnimateImagesErrorResponseBody,
  type AnimateImagesResponseBody,
} from "@/app/api/animate-images/contract";
import { useEditorStore } from "@/lib/editor-store";
import { useImagePreviewStore } from "@/lib/image-preview-store";
import { getOrCreateSessionId } from "@/lib/session";

/*
  The image panel's Generate with AI flow, apply-only:

  1. Generate: POST /api/generate-image makes one to three images and sends
     them back as base64. Nothing is stored.
  2. Preview: the first choice paints over the block on the canvas from a
     data URI; picking another swaps the preview. The document is untouched.
  3. Apply: upload ONLY the selected image to Convex storage, register it in
     the content studio library, pre-decode its https URL, then commit ONE
     updateBlockProperties op { src, alt }. Discard drops the run instead.

  So a run the person doesn't like leaves nothing in Convex, and the
  document (and so every send and export) only ever holds https URLs.

  Plain module functions (not hooks): the flow must survive panel unmounts /
  selection changes; all state lives in the two stores.
*/

function toDataUri(base64: string, mimeType: string): string {
  return `data:${mimeType};base64,${base64}`;
}

/*
  Browser-side base64 → bytes (the upload POSTs raw binary, never base64).
*/
function base64ToBytes(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/*
  Resolve once the browser has the URL decoded, so the swap doesn't flicker.
  Resolves on error too: the URL is already durable.
*/
function preloadImage(url: string): Promise<void> {
  return new Promise((resolve) => {
    const image = new window.Image();
    image.onload = () => {
      void image
        .decode()
        .catch(() => undefined)
        .then(() => resolve());
    };
    image.onerror = () => resolve();
    image.src = url;
  });
}

export interface GenerateImageFlowInput {
  blockId: BlockId;
  prompt: string;
  count: number;
  referenceImageUrls: readonly string[];
  documentId?: string | null;
  /*
    "transparent" cuts each image out of its background (a PNG).
  */
  background?: "transparent";
}

export async function runGenerateImageFlow({
  blockId,
  prompt,
  count,
  referenceImageUrls,
  documentId = null,
  background,
}: GenerateImageFlowInput): Promise<void> {
  const store = useImagePreviewStore.getState();
  store.clearResults(blockId);
  store.beginGenerating(blockId, { prompt, count });

  let body: GenerateImageResponseBody;
  try {
    const response = await fetch(GENERATE_IMAGE_API_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        count,
        ...(referenceImageUrls.length === 0 ? {} : { referenceImageUrls }),
        ...(documentId === null ? {} : { documentId }),
        ...(background === undefined ? {} : { background }),
      }),
    });
    const json = (await response.json()) as GenerateImageResponseBody | GenerateImageErrorResponseBody;
    if (!response.ok || "error" in json) {
      const message =
        "error" in json && json.message.length > 0 ? json.message : "The image couldn't be generated.";
      useImagePreviewStore.getState().markError(blockId, message);
      return;
    }
    body = json;
  } catch {
    useImagePreviewStore
      .getState()
      .markError(blockId, "The image service couldn't be reached. Check your connection and try again.");
    return;
  }

  if (body.images.length === 0) {
    useImagePreviewStore.getState().markError(blockId, "The image service sent back no image.");
    return;
  }
  useImagePreviewStore.getState().setResults(blockId, {
    prompt,
    images: body.images.map((image) => ({ ...image, dataUri: toDataUri(image.base64, image.mimeType) })),
    selectedIndex: 0,
    failedCount: body.failedCount,
  });
  useImagePreviewStore.getState().clearPreview(blockId);
}

/*
  Paint another choice on the canvas. Nothing is stored or committed.
*/
export function previewGeneratedImage({ blockId, index }: { blockId: BlockId; index: number }): void {
  useImagePreviewStore.getState().selectResult(blockId, index);
}

/*
  Drop the run: the previews go, and nothing was ever stored.
*/
export function discardGeneratedImages({ blockId }: { blockId: BlockId }): void {
  useImagePreviewStore.getState().clearResults(blockId);
  useImagePreviewStore.getState().clearPreview(blockId);
}

/*
  Keep the selected choice: upload it, register it in the content studio,
  and put its https URL on the block as one undoable op.
*/
export async function applyGeneratedImage({
  blockId,
  convexClient,
}: {
  blockId: BlockId;
  convexClient: ConvexReactClient;
}): Promise<void> {
  const results = useImagePreviewStore.getState().resultsByBlockId[blockId];
  const image = results?.images[results.selectedIndex];
  if (results === undefined || image === undefined) {
    return;
  }
  useImagePreviewStore.getState().beginApplying(blockId);
  try {
    const postUrl = await convexClient.mutation(api.files.generateUploadUrl, {});
    const uploadResponse = await fetch(postUrl, {
      method: "POST",
      headers: { "Content-Type": image.mimeType },
      body: new Blob([base64ToBytes(image.base64).buffer as ArrayBuffer], { type: image.mimeType }),
    });
    if (!uploadResponse.ok) {
      throw new Error(`Upload failed with status ${uploadResponse.status}`);
    }
    const { storageId } = (await uploadResponse.json()) as { storageId: Id<"_storage"> };
    const { url: src } = await convexClient.mutation(api.assets.register, {
      sessionId: getOrCreateSessionId(),
      storageId,
      kind: "generated",
      alt: image.alt,
      prompt: results.prompt,
    });
    await preloadImage(src);
    useEditorStore.getState().dispatch({
      name: "updateBlockProperties",
      blockId,
      properties: { src, alt: image.alt },
    });
    discardGeneratedImages({ blockId });
  } catch (error) {
    console.error("generate-image apply failed", error);
    useImagePreviewStore
      .getState()
      .markError(blockId, "The image couldn't be saved. Try Apply again.");
  }
}

export interface RemoveBackgroundFlowInput {
  blockId: BlockId;
  imageUrl: string;
  alt: string;
  /*
    True once the person agreed to pay for a redraw of a busy photo.
  */
  shouldAllowRedraw?: boolean;
  documentId?: string | null;
}

export type RemoveBackgroundFlowOutcome =
  | { status: "done"; method: RemoveBackgroundMethod }
  | { status: "needs_redraw"; credits: number }
  | { status: "failed" };

/*
  The image panel's Remove background: the cutout comes back unstored and
  previews on the canvas like a generated image, so Apply and Discard work
  the same way. A busy photo answers needs_redraw first, so the panel can
  ask before spending credits.
*/
export async function runRemoveBackgroundFlow({
  blockId,
  imageUrl,
  alt,
  shouldAllowRedraw = false,
  documentId = null,
}: RemoveBackgroundFlowInput): Promise<RemoveBackgroundFlowOutcome> {
  const prompt = "Background removed";
  const store = useImagePreviewStore.getState();
  store.clearResults(blockId);
  store.beginGenerating(blockId, { prompt, count: 1, tool: "remove-background" });

  let body: RemoveBackgroundResponseBody;
  try {
    const response = await fetch(REMOVE_BACKGROUND_API_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageUrl,
        alt,
        ...(shouldAllowRedraw ? { shouldAllowRedraw } : {}),
        ...(documentId === null ? {} : { documentId }),
      }),
    });
    const json = (await response.json()) as RemoveBackgroundResponseBody | RemoveBackgroundErrorResponseBody;
    if (!response.ok || "error" in json) {
      const message =
        "error" in json && json.message.length > 0 ? json.message : "The background couldn't be removed.";
      useImagePreviewStore.getState().markError(blockId, message);
      return { status: "failed" };
    }
    body = json;
  } catch {
    useImagePreviewStore
      .getState()
      .markError(blockId, "The image service couldn't be reached. Check your connection and try again.");
    return { status: "failed" };
  }

  if (body.status === "needs_redraw") {
    useImagePreviewStore.getState().clearPreview(blockId);
    return { status: "needs_redraw", credits: body.credits };
  }
  useImagePreviewStore.getState().setResults(blockId, {
    prompt,
    images: [{ ...body.image, dataUri: toDataUri(body.image.base64, body.image.mimeType) }],
    selectedIndex: 0,
    failedCount: 0,
    tool: "remove-background",
  });
  useImagePreviewStore.getState().clearPreview(blockId);
  return { status: "done", method: body.method };
}

export interface AnimateImagesFlowInput {
  blockId: BlockId;
  frameUrls: readonly string[];
  frameMs: number;
  shouldLoop: boolean;
  fit: AnimationFit;
  alt: string;
}

/*
  The image panel's Animate: the frames become one GIF on the server, which
  previews on the canvas and is saved only on Apply. Resolves to the GIF's
  size in bytes, or null when it failed (the error is in the store).
*/
export async function runAnimateImagesFlow({
  blockId,
  frameUrls,
  frameMs,
  shouldLoop,
  fit,
  alt,
}: AnimateImagesFlowInput): Promise<number | null> {
  const prompt = `Animation of ${frameUrls.length} images`;
  const store = useImagePreviewStore.getState();
  store.clearResults(blockId);
  store.beginGenerating(blockId, { prompt, count: 1, tool: "animate" });
  let body: AnimateImagesResponseBody;
  try {
    const response = await fetch(ANIMATE_IMAGES_API_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ frameUrls, frameMs, shouldLoop, fit, alt }),
    });
    const json = (await response.json()) as AnimateImagesResponseBody | AnimateImagesErrorResponseBody;
    if (!response.ok || "error" in json) {
      const message = "error" in json && json.message.length > 0 ? json.message : "The animation couldn't be made.";
      useImagePreviewStore.getState().markError(blockId, message);
      return null;
    }
    body = json;
  } catch {
    useImagePreviewStore
      .getState()
      .markError(blockId, "The image service couldn't be reached. Check your connection and try again.");
    return null;
  }
  useImagePreviewStore.getState().setResults(blockId, {
    prompt,
    images: [{ ...body.image, dataUri: toDataUri(body.image.base64, body.image.mimeType) }],
    selectedIndex: 0,
    failedCount: 0,
    tool: "animate",
  });
  useImagePreviewStore.getState().clearPreview(blockId);
  return body.bytes;
}
