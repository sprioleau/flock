"use client";

import type { ReactNode } from "react";
import type { ImageBlock } from "@flock/email-sdk";
import { Check, Crop, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getIsApplePlatform } from "@/components/studio/shortcuts/shortcut-keys";
import { useEditorStore } from "@/lib/editor-store";
import {
  CROP_RATIO_PRESETS,
  fitRatioAround,
  getActiveImageCrop,
  resolveCropRatio,
  type CropRatioId,
} from "@/lib/image-crop/geometry";
import { getIsSessionFor, useImageCropStore } from "@/lib/image-crop/image-crop-store";
import { useImageCropActions } from "./use-image-crop-actions";

/*
  The image panel's Crop row. Closed, it is a Crop button (and Reset once a
  crop is saved). Open, it holds the ratio presets, the modifier hints and
  Cancel / Apply; the handles themselves live on the canvas.
*/

/*
  `extraActions` sit beside Crop in the closed row (the image panel puts its
  other picture tools there: Grid and Generate), so the row stays one line.
  `belowActions` is a full-width line under that row, for a tool whose label
  would not fit beside the others (Remove background). Both hide while a crop
  is open.
*/
export function ImageCropField({
  block,
  extraActions,
  belowActions,
}: {
  block: ImageBlock;
  extraActions?: ReactNode;
  belowActions?: ReactNode;
}) {
  const documentId = useEditorStore((state) => state.documentId);
  const target = { documentId, blockId: block.id };
  const session = useImageCropStore((state) => (getIsSessionFor(state.session, target) ? state.session : null));
  const status = useImageCropStore((state) => (getIsSessionFor(state.status, target) ? state.status : null));
  const updateSession = useImageCropStore((state) => state.updateSession);
  const { startCrop, cancelCrop, applyCrop, resetCrop } = useImageCropActions(block);
  const hasSavedCrop = getActiveImageCrop(block.properties) !== null;
  const isLoading = status?.kind === "loading";
  const errorMessage = status?.kind === "error" ? status.message : null;

  if (session === null) {
    return (
      <div className="space-y-1.5" data-slot="panel-field">
        <div className="flex gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-w-0 flex-1"
            disabled={isLoading}
            onClick={() => void startCrop()}
          >
            {isLoading ? <Loader2 className="animate-spin" /> : <Crop />}
            {isLoading ? status.message : "Crop"}
          </Button>
          {extraActions}
          {hasSavedCrop && !isLoading ? (
            <Button
              type="button"
              variant="ghost"
              size={extraActions === undefined ? "sm" : "icon-sm"}
              onClick={resetCrop}
              title="Show the whole original image again"
              aria-label="Reset crop"
            >
              <RotateCcw />
              {extraActions === undefined ? "Reset crop" : null}
            </Button>
          ) : null}
        </div>
        {belowActions}
        {errorMessage !== null ? (
          <p role="alert" className="text-xs text-destructive">
            {errorMessage}
          </p>
        ) : null}
      </div>
    );
  }

  const modifierKey = getIsApplePlatform() ? "⌘" : "Ctrl";
  const altKey = getIsApplePlatform() ? "⌥" : "Alt";

  function selectRatio(ratioId: CropRatioId) {
    if (session === null) {
      return;
    }
    const ratio = resolveCropRatio({ ratioId, image: session.image });
    updateSession({
      ratioId,
      ...(ratio === null ? {} : { rect: fitRatioAround({ current: session.rect, image: session.image, ratio }) }),
    });
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-3" data-slot="panel-field" aria-label="Crop" role="group">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Crop className="size-3.5" />
        Crop
      </p>
      <ToggleGroup
        aria-label="Aspect ratio"
        variant="outline"
        spacing={1}
        className="grid w-full grid-cols-4"
        value={[session.ratioId]}
        disabled={session.isSaving}
        onValueChange={(groupValue: string[]) => {
          const next = CROP_RATIO_PRESETS.find((preset) => preset.id === groupValue[0]);
          if (next !== undefined) {
            selectRatio(next.id);
          }
        }}
      >
        {CROP_RATIO_PRESETS.map((preset) => (
          <ToggleGroupItem key={preset.id} value={preset.id} size="sm" className="w-full px-1 text-xs">
            {preset.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ul className="space-y-1 text-xs text-muted-foreground">
        <li>Drag the handles on the image, or drag inside to move.</li>
        <li className="flex items-center gap-1.5">
          <Kbd>⇧</Kbd> keeps proportions
        </li>
        <li className="flex items-center gap-1.5">
          <Kbd>{altKey}</Kbd> resizes from the center
        </li>
        <li className="flex items-center gap-1.5">
          <Kbd>{modifierKey}</Kbd> moves one side only
        </li>
      </ul>
      {errorMessage !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" className="flex-1" disabled={session.isSaving} onClick={cancelCrop}>
          Cancel
        </Button>
        <Button type="button" size="sm" className="flex-1" disabled={session.isSaving} onClick={() => void applyCrop()}>
          {session.isSaving ? <Loader2 className="animate-spin" /> : <Check />}
          {session.isSaving ? "Saving…" : "Apply"}
        </Button>
      </div>
    </div>
  );
}
