"use client";

import { ImageBlockView, type ImageBlock, type ResolvedImageStyles } from "@flock/email-sdk";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { buildDividerSvgDataUri } from "@/lib/dividers/divider-editing";
import { useEditorStore } from "@/lib/editor-store";
import { getIsSessionFor, useImageCropStore } from "@/lib/image-crop/image-crop-store";
import { useImagePreviewStore } from "@/lib/image-preview-store";
import { ImageCropCanvas } from "./image-crop/ImageCropCanvas";
import { useImageCropActions } from "./image-crop/use-image-crop-actions";
import { useFillRowMeasure, useImageRatio } from "./use-fill-row-measure";

/*
  Canvas-only wrapper around the SDK's ImageBlockView. While AI choices are
  waiting to be applied, the selected one paints over the block from its
  data URI with a "Preview" tag; the block's committed src is untouched
  until Apply. While this block's crop session is open, the crop tool takes
  the slot over (ImageCropCanvas), and double-clicking a selected image
  opens one. The SDK view itself stays untouched — the HTML email
  renderer shares it and must never see ephemeral state.
*/

export interface ImageBlockCanvasSlotProps {
  block: ImageBlock;
  resolvedStyles: ResolvedImageStyles;
  availableWidth?: number;
}

function StatusPill({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-full border bg-background/95 px-3 py-1.5 text-xs font-medium text-foreground shadow-sm">
      {children}
    </div>
  );
}

export function ImageBlockCanvasSlot({ block, resolvedStyles, availableWidth }: ImageBlockCanvasSlotProps) {
  const documentId = useEditorStore((state) => state.documentId);
  const isSelected = useEditorStore((state) => state.selectedBlockId === block.id);
  const cropSession = useImageCropStore((state) =>
    getIsSessionFor(state.session, { documentId, blockId: block.id }) ? state.session : null,
  );
  const { startCrop } = useImageCropActions(block);
  const preview = useImagePreviewStore((state) => state.previewsByBlockId[block.id]);
  const results = useImagePreviewStore((state) => state.resultsByBlockId[block.id]);
  const previewImage = results?.images[results.selectedIndex];
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const imageRatio = useImageRatio(container, block.properties.src);
  const liveFillRatio = useFillRowMeasure(block, container);
  /*
    A fill-row image shows the row's live measurement, so it keeps meeting
    the tallest column while someone types beside it; the stored ratio
    catches up a beat later (see use-fill-row-measure).
  */
  const fillBlock: ImageBlock =
    liveFillRatio === undefined || block.properties.fillRow === undefined
      ? block
      : { ...block, properties: { ...block.properties, fillRow: { ...block.properties.fillRow, ratio: liveFillRatio } } };

  /*
    A section divider paints from its spec's SVG: instant while the divider
    editor's sliders move, and identical to the PNG the server draws from
    the same SVG. Dividers are never cropped or generated over.
  */
  const divider = block.properties.divider;
  if (divider !== undefined) {
    const properties: ImageBlock["properties"] = { ...block.properties, src: buildDividerSvgDataUri(divider) };
    delete properties.divider;
    const displayBlock: ImageBlock = { ...block, properties };
    return (
      <div data-section-divider={divider.shape}>
        <ImageBlockView block={displayBlock} resolvedStyles={resolvedStyles} />
      </div>
    );
  }

  if (cropSession !== null) {
    return <ImageCropCanvas block={block} resolvedStyles={resolvedStyles} session={cropSession} />;
  }

  if (preview === undefined && previewImage === undefined) {
    return (
      <div
        ref={setContainer}
        onDoubleClick={(event) => {
          if (!isSelected) {
            return;
          }
          event.stopPropagation();
          void startCrop();
        }}
      >
        <ImageBlockView
          block={fillBlock}
          resolvedStyles={resolvedStyles}
          imageRatio={imageRatio}
          availableWidth={availableWidth}
        />
      </div>
    );
  }

  const displayBlock: ImageBlock =
    previewImage === undefined
      ? fillBlock
      : { ...fillBlock, properties: { ...fillBlock.properties, src: previewImage.dataUri, alt: previewImage.alt } };

  return (
    <div ref={setContainer} className="relative" data-image-preview-status={preview?.status ?? "preview"}>
      <ImageBlockView block={displayBlock} resolvedStyles={resolvedStyles} availableWidth={availableWidth} />
      {preview?.status === "generating" ? (
        <div className="absolute inset-0 flex items-center justify-center bg-background/40">
          <StatusPill>
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
            {preview.tool === "remove-background"
              ? "Removing background…"
              : preview.tool === "animate"
                ? "Making the animation…"
              : preview.count > 1
                ? `Generating ${preview.count} images…`
                : "Generating image…"}
          </StatusPill>
        </div>
      ) : null}
      {preview?.status === "applying" ? (
        <div className="absolute inset-0 flex items-center justify-center bg-background/20">
          <StatusPill>
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
            Saving…
          </StatusPill>
        </div>
      ) : null}
      {previewImage !== undefined && preview?.status !== "applying" ? (
        <div className="pointer-events-none absolute top-2 left-2">
          <StatusPill>Preview · not applied yet</StatusPill>
        </div>
      ) : null}
      {preview?.status === "error" ? (
        <div className="absolute inset-x-0 bottom-0 bg-destructive/90 px-2 py-1 text-center text-xs text-white">
          Image generation failed. See the panel for details.
        </div>
      ) : null}
    </div>
  );
}
