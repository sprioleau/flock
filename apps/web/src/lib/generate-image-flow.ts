"use client";

import type { BlockId } from "@flock/email-sdk";
import {
  GENERATE_IMAGE_API_PATH,
  type GenerateImageErrorResponseBody,
  type GenerateImageResponseBody,
} from "@/app/api/generate-image/contract";
import { useEditorStore } from "@/lib/editor-store";
import { useImagePreviewStore, type GeneratedImageChoice } from "@/lib/image-preview-store";

/*
  The image panel's Generate with AI flow:

  1. The canvas overlays the block while POST /api/generate-image runs.
  2. The server makes one to three images, stores each in the library and
     returns their https URLs.
  3. The first image is decoded, then applied as ONE updateBlockProperties
     op { src, alt }; the others stay in the preview store so the panel can
     offer them. Picking another is one more op, so undo walks back.

  On failure nothing is committed; the panel shows the message.

  Plain module functions (not hooks): the flow must survive panel unmounts /
  selection changes; all state lives in the two stores.
*/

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
}

export async function runGenerateImageFlow({
  blockId,
  prompt,
  count,
  referenceImageUrls,
  documentId = null,
}: GenerateImageFlowInput): Promise<void> {
  useImagePreviewStore.getState().beginGenerating(blockId, { prompt, count });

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

  const [firstImage] = body.images;
  if (firstImage === undefined) {
    useImagePreviewStore.getState().markError(blockId, "The image service sent back no image.");
    return;
  }
  useImagePreviewStore.getState().setResults(blockId, {
    prompt,
    images: body.images,
    failedCount: body.failedCount,
  });
  await preloadImage(firstImage.src);
  applyGeneratedImage({ blockId, image: firstImage });
  useImagePreviewStore.getState().clearPreview(blockId);
}

/*
  Put one generated image on the block: one op, one undo step.
*/
export function applyGeneratedImage({ blockId, image }: { blockId: BlockId; image: GeneratedImageChoice }): boolean {
  const result = useEditorStore.getState().dispatch({
    name: "updateBlockProperties",
    blockId,
    properties: { src: image.src, alt: image.alt },
  });
  return result.isOk;
}
