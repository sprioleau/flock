"use client";

import { ImageBlockView, type ImageBlock, type ResolvedImageStyles } from "@flock/email-sdk";
import { Loader2 } from "lucide-react";
import { useImagePreviewStore } from "@/lib/image-preview-store";

/*
  Canvas-only wrapper around the SDK's ImageBlockView: while an AI
  generation runs for this block, the current image stays visible under a
  status overlay. The SDK view itself stays untouched — the HTML email
  renderer shares it and must never see ephemeral state.
*/

export interface ImageBlockCanvasSlotProps {
  block: ImageBlock;
  resolvedStyles: ResolvedImageStyles;
}

export function ImageBlockCanvasSlot({ block, resolvedStyles }: ImageBlockCanvasSlotProps) {
  const preview = useImagePreviewStore((state) => state.previewsByBlockId[block.id]);

  if (preview === undefined) {
    return <ImageBlockView block={block} resolvedStyles={resolvedStyles} />;
  }

  return (
    <div className="relative" data-image-preview-status={preview.status}>
      <ImageBlockView block={block} resolvedStyles={resolvedStyles} />
      {preview.status === "generating" ? (
        <div className="absolute inset-0 flex items-center justify-center bg-background/40">
          <div className="flex items-center gap-2 rounded-full border bg-background/95 px-3 py-1.5 shadow-sm">
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
            <span className="text-xs font-medium text-foreground">
              {preview.count > 1 ? `Generating ${preview.count} images…` : "Generating image…"}
            </span>
          </div>
        </div>
      ) : null}
      {preview.status === "error" ? (
        <div className="absolute inset-x-0 bottom-0 bg-destructive/90 px-2 py-1 text-center text-xs text-white">
          Image generation failed. See the panel for details.
        </div>
      ) : null}
    </div>
  );
}
