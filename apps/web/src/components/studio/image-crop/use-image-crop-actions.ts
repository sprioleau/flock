"use client";

import { useCallback } from "react";
import {
  getFocalCropRect,
  getShapeCropAspect,
  resolveFocalPoint,
  type ImageBlock,
  type ImageCrop,
} from "@flock/email-sdk";
import { useEditorStore } from "@/lib/editor-store";
import {
  getIsCroppableSrc,
  loadImageSize,
  requestImageCrop,
} from "@/lib/image-crop/crop-image-client";
import {
  findMatchingCropPreset,
  fitRatioWithin,
  fromCropFractions,
  getActiveImageCrop,
  getFullCropRect,
  isFullCrop,
  toCropFractions,
  type CropFractions,
} from "@/lib/image-crop/geometry";
import { getIsSessionFor, useImageCropStore } from "@/lib/image-crop/image-crop-store";
import { useCommitBlockProperties } from "../property-panel/usePanelDispatch";

/*
  Everything that opens, saves or leaves a crop, shared by the image panel
  and the canvas crop overlay. A saved crop is ONE property commit (new src
  plus the crop record, and the shape when Circle asked for it), so it is
  one undo step.
*/

const NOT_CROPPABLE_MESSAGE = "Only images from the web can be cropped. Upload or pick an image first.";
const NOT_LOADED_MESSAGE = "We couldn't load this image to crop it.";

/*
  Two crops this close are the same crop: reopening and applying without a
  change must not cut a new file.
*/
function getIsSameCrop(left: CropFractions, right: CropFractions): boolean {
  const tolerance = 0.0005;
  return (
    Math.abs(left.x - right.x) < tolerance &&
    Math.abs(left.y - right.y) < tolerance &&
    Math.abs(left.width - right.width) < tolerance &&
    Math.abs(left.height - right.height) < tolerance
  );
}

/*
  Where a crop with no saved record opens: a shaped image already shows its
  automatic crop around its focal point (render/shape-crop and
  render/focal-crop in the SDK), so the tool starts from that; anything
  else starts from the whole image.
*/
function getOpeningRect({
  properties,
  image,
}: {
  properties: ImageBlock["properties"];
  image: { width: number; height: number };
}) {
  const aspect = getShapeCropAspect(properties);
  if (aspect === null) {
    return getFullCropRect(image);
  }
  return fromCropFractions({
    fractions: getFocalCropRect({
      imageRatio: image.width / image.height,
      cropRatio: aspect.ratio,
      focalPoint: resolveFocalPoint(properties),
    }),
    image,
  });
}

/*
  Picking the circle starts it fresh: no turn and no fine-tuned corners
  left over from the shape before.
*/
const CIRCLE_SHAPE: Partial<ImageBlock["properties"]> = {
  shape: "circle",
  shapeRotation: undefined,
  shapeCorners: undefined,
};

export function useImageCropActions(block: ImageBlock) {
  const commit = useCommitBlockProperties(block.id);
  const documentId = useEditorStore((state) => state.documentId);
  const sessionId = useEditorStore((state) => state.authorId);
  const target = { documentId, blockId: block.id };
  const { properties } = block;

  /*
    Cut `fractions` out of `originalSrc` and commit it with any extra
    properties. Returns an error message, or null on success.
  */
  const saveCrop = useCallback(
    async ({
      originalSrc,
      fractions,
      image,
      extraProperties = {},
    }: {
      originalSrc: string;
      fractions: CropFractions;
      image: { width: number; height: number };
      extraProperties?: Partial<ImageBlock["properties"]>;
    }): Promise<string | null> => {
      if (isFullCrop(fractions)) {
        commit({ ...extraProperties, src: originalSrc, crop: undefined });
        return null;
      }
      if (sessionId === null) {
        return NOT_LOADED_MESSAGE;
      }
      const result = await requestImageCrop({
        sessionId,
        url: originalSrc,
        crop: fractions,
        preset: findMatchingCropPreset({ fractions, image }),
      });
      if (!result.isOk) {
        return result.message;
      }
      const crop: ImageCrop = { originalSrc, croppedSrc: result.url, ...fractions };
      commit({ ...extraProperties, src: result.url, crop });
      return null;
    },
    [commit, sessionId],
  );

  const startCrop = useCallback(async () => {
    const store = useImageCropStore.getState();
    const activeCrop = getActiveImageCrop(properties);
    const originalSrc = activeCrop?.originalSrc ?? properties.src;
    if (!getIsCroppableSrc(originalSrc)) {
      store.setStatus({ kind: "error", ...target, message: NOT_CROPPABLE_MESSAGE });
      return;
    }
    store.setStatus({ kind: "loading", ...target, message: "Opening the crop…" });
    let image: { width: number; height: number };
    try {
      image = await loadImageSize(originalSrc);
    } catch {
      store.setStatus({ kind: "error", ...target, message: NOT_LOADED_MESSAGE });
      return;
    }
    store.openSession({
      ...target,
      originalSrc,
      image,
      rect: activeCrop === null ? getOpeningRect({ properties, image }) : fromCropFractions({ fractions: activeCrop, image }),
      /*
        A circle needs a square, so its crop opens locked to 1:1.
      */
      ratioId: properties.shape === "circle" ? "1:1" : "free",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- target is rebuilt from documentId and block.id
  }, [properties, documentId, block.id]);

  const cancelCrop = useCallback(() => {
    const { session, closeSession } = useImageCropStore.getState();
    if (getIsSessionFor(session, target)) {
      closeSession();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- target is rebuilt from documentId and block.id
  }, [documentId, block.id]);

  const applyCrop = useCallback(async () => {
    const store = useImageCropStore.getState();
    const { session } = store;
    if (session === null || !getIsSessionFor(session, target) || session.isSaving) {
      return;
    }
    const fractions = toCropFractions({ rect: session.rect, image: session.image });
    const activeCrop = getActiveImageCrop(properties);
    const isUnchanged =
      activeCrop === null
        ? isFullCrop(fractions)
        : activeCrop.originalSrc === session.originalSrc && getIsSameCrop(activeCrop, fractions);
    if (isUnchanged) {
      store.closeSession();
      return;
    }
    store.updateSession({ isSaving: true });
    const errorMessage = await saveCrop({ originalSrc: session.originalSrc, fractions, image: session.image });
    if (errorMessage !== null) {
      useImageCropStore.getState().updateSession({ isSaving: false });
      useImageCropStore.getState().setStatus({ kind: "error", ...target, message: errorMessage });
      return;
    }
    useImageCropStore.getState().closeSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- target is rebuilt from documentId and block.id
  }, [properties, saveCrop, documentId, block.id]);

  /*
    Back to the full original image, keeping width and shape.
  */
  const resetCrop = useCallback(() => {
    const activeCrop = getActiveImageCrop(properties);
    if (activeCrop !== null) {
      commit({ src: activeCrop.originalSrc, crop: undefined });
    }
  }, [commit, properties]);

  /*
    The Circle shape: a round image needs a square one, so a non-square
    image is cropped to its centered square (inside any crop it already has)
    and rounded in the same edit. A square image is only rounded.
  */
  const applyCircleShape = useCallback(async () => {
    const store = useImageCropStore.getState();
    const { session } = store;
    if (getIsSessionFor(session, target) && session !== null) {
      /*
        Mid-crop: square the crop on the canvas and round now; Apply bakes it.
      */
      store.updateSession({ ratioId: "1:1", rect: fitRatioWithin({ within: session.rect, ratio: 1 }) });
      commit({ ...CIRCLE_SHAPE });
      return;
    }
    const activeCrop = getActiveImageCrop(properties);
    const originalSrc = activeCrop?.originalSrc ?? properties.src;
    if (!getIsCroppableSrc(originalSrc)) {
      commit({ ...CIRCLE_SHAPE });
      return;
    }
    store.setStatus({ kind: "loading", ...target, message: "Cropping to a square…" });
    let original: { width: number; height: number };
    try {
      original = await loadImageSize(originalSrc);
    } catch {
      store.setStatus(null);
      commit({ ...CIRCLE_SHAPE });
      return;
    }
    const within =
      activeCrop === null ? getFullCropRect(original) : fromCropFractions({ fractions: activeCrop, image: original });
    const isAlreadySquare = Math.abs(within.width - within.height) <= Math.max(1, within.width * 0.005);
    if (isAlreadySquare) {
      store.setStatus(null);
      commit({ ...CIRCLE_SHAPE });
      return;
    }
    const square = fitRatioWithin({ within, ratio: 1 });
    const errorMessage = await saveCrop({
      originalSrc,
      fractions: toCropFractions({ rect: square, image: original }),
      image: original,
      extraProperties: CIRCLE_SHAPE,
    });
    useImageCropStore
      .getState()
      .setStatus(errorMessage === null ? null : { kind: "error", ...target, message: errorMessage });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- target is rebuilt from documentId and block.id
  }, [commit, properties, saveCrop, documentId, block.id]);

  return { startCrop, cancelCrop, applyCrop, resetCrop, applyCircleShape };
}
