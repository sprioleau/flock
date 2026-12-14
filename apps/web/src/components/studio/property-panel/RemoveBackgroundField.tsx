"use client";

import { useState } from "react";
import { useConvex } from "convex/react";
import type { BlockId } from "@flock/email-sdk";
import { Loader2, X } from "lucide-react";
import { CheckerboardIcon } from "@/components/ui/checkerboard-icon";
import { Button } from "@/components/ui/button";
import { applyGeneratedImage, runRemoveBackgroundFlow } from "@/lib/generate-image-flow";
import { useImagePreviewStore } from "@/lib/image-preview-store";
import { useEditorStore } from "@/lib/editor-store";
import { GeneratedImageChoices, isRealImageSrc } from "./GenerateImageField";

/*
  Remove background for the image panel, opened from the tools row.

  A photo on a plain backdrop (most product shots sit on white) has that
  backdrop keyed out as it is: free, and the subject is untouched. A busy
  photo can't be keyed directly, so the panel offers a paid redraw: the
  image model draws the subject again on a solid key color, which is then
  removed. The cutout previews on the canvas and is saved only on Apply,
  the same as a generated image.

  Flock's image model has no transparency of its own, so the result is
  best effort, and the field says so up front.
*/

export interface RemoveBackgroundFieldProps {
  blockId: BlockId;
  currentSrc?: string;
  currentAlt: string;
  onClose?: () => void;
}

export function RemoveBackgroundField({ blockId, currentSrc, currentAlt, onClose }: RemoveBackgroundFieldProps) {
  const convexClient = useConvex();
  const documentId = useEditorStore((state) => state.documentId);
  const preview = useImagePreviewStore((state) => state.previewsByBlockId[blockId]);
  const results = useImagePreviewStore((state) => state.resultsByBlockId[blockId]);
  const [redrawCredits, setRedrawCredits] = useState<number | null>(null);
  const [method, setMethod] = useState<"keyed" | "redrawn" | null>(null);

  const isRunning = preview?.status === "generating" || preview?.status === "applying";
  const hasImage = isRealImageSrc(currentSrc);

  async function run(shouldAllowRedraw: boolean) {
    if (!hasImage) {
      return;
    }
    setMethod(null);
    const outcome = await runRemoveBackgroundFlow({
      blockId,
      imageUrl: currentSrc,
      alt: currentAlt,
      shouldAllowRedraw,
      documentId,
    });
    if (outcome.status === "needs_redraw") {
      setRedrawCredits(outcome.credits);
      return;
    }
    setRedrawCredits(null);
    if (outcome.status === "done") {
      setMethod(outcome.method);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-3" data-slot="panel-field" data-testid="remove-background-field">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <CheckerboardIcon className="size-3.5" />
          Remove background
        </p>
        {onClose !== undefined && !isRunning && results === undefined ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="-my-1 -mr-1 text-muted-foreground"
            aria-label="Close Remove background"
            onClick={onClose}
          >
            <X />
          </Button>
        ) : null}
      </div>

      <p className="text-[11px] leading-4 text-muted-foreground" data-testid="remove-background-note">
        Best effort. Works best on a product or object against a plain backdrop. Glass, hair and soft shadows
        may not cut out cleanly, so check the edges before you apply.
      </p>

      {!hasImage ? (
        <p className="text-xs text-muted-foreground">Add an image first.</p>
      ) : redrawCredits !== null && results === undefined ? (
        <div className="space-y-2" data-testid="remove-background-redraw">
          <p className="text-xs leading-4">
            This photo&apos;s background is too busy to remove as it is. Flock can redraw the subject on a clean
            backdrop and cut it out, but small details may change.
          </p>
          <div className="flex gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="flex-1"
              disabled={isRunning}
              onClick={() => setRedrawCredits(null)}
            >
              Cancel
            </Button>
            <Button type="button" size="sm" className="flex-1" disabled={isRunning} onClick={() => void run(true)}>
              {isRunning ? <Loader2 className="animate-spin" /> : null}
              {isRunning ? "Redrawing…" : `Redraw (${redrawCredits} credits)`}
            </Button>
          </div>
        </div>
      ) : results === undefined ? (
        <div className="space-y-1">
          <Button type="button" size="sm" className="w-full" disabled={isRunning} onClick={() => void run(false)}>
            {isRunning ? <Loader2 className="animate-spin" /> : <CheckerboardIcon />}
            {isRunning ? "Removing…" : "Remove background"}
          </Button>
          <p className="text-center text-[11px] text-muted-foreground">Free for photos on a plain backdrop</p>
        </div>
      ) : null}

      {preview?.status === "error" ? (
        <p role="alert" className="text-xs text-destructive">
          {preview.message}
        </p>
      ) : null}

      {results !== undefined ? (
        <>
          {method === "redrawn" ? (
            <p className="text-[11px] leading-4 text-muted-foreground">
              Redrawn by the image model, so compare details with the original before you apply.
            </p>
          ) : null}
          <GeneratedImageChoices
            blockId={blockId}
            results={results}
            isApplying={preview?.status === "applying"}
            imageFit="object-contain"
            onApply={() => void applyGeneratedImage({ blockId, convexClient })}
          />
        </>
      ) : null}
    </div>
  );
}
