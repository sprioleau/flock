"use client";

import { ImageBlockView, type ImageBlock, type ResolvedImageStyles } from "@flock/email-sdk";
import { Loader2 } from "lucide-react";
import { useImagePreviewStore } from "@/lib/image-preview-store";

/*
  Canvas-only wrapper around the SDK's ImageBlockView. While AI choices are
  waiting to be applied, the selected one paints over the block from its
  data URI with a "Preview" tag; the block's committed src is untouched
  until Apply. The SDK view itself stays untouched — the HTML email
  renderer shares it and must never see ephemeral state.
*/

export interface ImageBlockCanvasSlotProps {
  block: ImageBlock;
  resolvedStyles: ResolvedImageStyles;
}

function StatusPill({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-full border bg-background/95 px-3 py-1.5 text-xs font-medium text-foreground shadow-sm">
      {children}
    </div>
  );
}

export function ImageBlockCanvasSlot({ block, resolvedStyles }: ImageBlockCanvasSlotProps) {
  const preview = useImagePreviewStore((state) => state.previewsByBlockId[block.id]);
  const results = useImagePreviewStore((state) => state.resultsByBlockId[block.id]);
  const previewImage = results?.images[results.selectedIndex];

  if (preview === undefined && previewImage === undefined) {
    return <ImageBlockView block={block} resolvedStyles={resolvedStyles} />;
  }

  const displayBlock: ImageBlock =
    previewImage === undefined
      ? block
      : { ...block, properties: { ...block.properties, src: previewImage.dataUri, alt: previewImage.alt } };

  return (
    <div className="relative" data-image-preview-status={preview?.status ?? "preview"}>
      <ImageBlockView block={displayBlock} resolvedStyles={resolvedStyles} />
      {preview?.status === "generating" ? (
        <div className="absolute inset-0 flex items-center justify-center bg-background/40">
          <StatusPill>
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
            {preview.count > 1 ? `Generating ${preview.count} images…` : "Generating image…"}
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
