"use client";

import { useId, useState } from "react";
import { useConvex } from "convex/react";
import type { BlockId } from "@flock/email-sdk";
import { ChevronLeft, ChevronRight, Film, Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { applyGeneratedImage, runAnimateImagesFlow } from "@/lib/generate-image-flow";
import { useImagePreviewStore } from "@/lib/image-preview-store";
import {
  DEFAULT_FRAME_MS,
  LARGE_GIF_BYTES,
  MAX_ANIMATION_FRAMES,
  MAX_FRAME_MS,
  MIN_ANIMATION_FRAMES,
  MIN_FRAME_MS,
} from "@/lib/images/animation-limits";
import { GeneratedImageChoices, isRealImageSrc } from "./GenerateImageField";
import { ReferenceImagePicker } from "./ReferenceImagePicker";

/*
  Animate for the image panel: two to six images played in turn as one
  GIF, a stop-motion stand-in until free video generation exists.

  The block's own image is frame 1 by default. More frames come from the
  content studio (generated images land there on Apply) or an upload, and
  can be reordered. The GIF is made on the server for free, previews on the
  canvas and is saved only on Apply.
*/

export interface AnimateImagesFieldProps {
  blockId: BlockId;
  currentSrc?: string;
  currentAlt: string;
  onClose?: () => void;
}

export function moveFrame(frames: readonly string[], { index, offset }: { index: number; offset: -1 | 1 }): string[] {
  const target = index + offset;
  if (target < 0 || target >= frames.length) {
    return [...frames];
  }
  const next = [...frames];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

function formatSeconds(milliseconds: number): string {
  return `${(milliseconds / 1000).toFixed(1)}s`;
}

function formatBytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function AnimateImagesField({ blockId, currentSrc, currentAlt, onClose }: AnimateImagesFieldProps) {
  const fieldId = useId();
  const convexClient = useConvex();
  const preview = useImagePreviewStore((state) => state.previewsByBlockId[blockId]);
  const results = useImagePreviewStore((state) => state.resultsByBlockId[blockId]);
  const [frames, setFrames] = useState<string[]>(() => (isRealImageSrc(currentSrc) ? [currentSrc] : []));
  const [frameMs, setFrameMs] = useState(DEFAULT_FRAME_MS);
  const [shouldLoop, setShouldLoop] = useState(true);
  const [gifBytes, setGifBytes] = useState<number | null>(null);

  const isRunning = preview?.status === "generating" || preview?.status === "applying";
  const hasRoom = frames.length < MAX_ANIMATION_FRAMES;
  const canAddCurrent = isRealImageSrc(currentSrc) && !frames.includes(currentSrc) && hasRoom;
  const missingFrames = Math.max(0, MIN_ANIMATION_FRAMES - frames.length);

  function addFrame(url: string) {
    setFrames((current) => (current.includes(url) || current.length >= MAX_ANIMATION_FRAMES ? current : [...current, url]));
  }

  function toggleFrame(url: string) {
    setFrames((current) =>
      current.includes(url)
        ? current.filter((frame) => frame !== url)
        : current.length >= MAX_ANIMATION_FRAMES
          ? current
          : [...current, url],
    );
  }

  async function run() {
    setGifBytes(null);
    const bytes = await runAnimateImagesFlow({ blockId, frameUrls: frames, frameMs, shouldLoop, alt: currentAlt });
    setGifBytes(bytes);
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-3" data-slot="panel-field" data-testid="animate-images-field">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Film className="size-3.5" />
          Animate
        </p>
        {onClose !== undefined && !isRunning && results === undefined ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="-my-1 -mr-1 text-muted-foreground"
            aria-label="Close Animate"
            onClick={onClose}
          >
            <X />
          </Button>
        ) : null}
      </div>

      <p className="text-[11px] leading-4 text-muted-foreground" data-testid="animate-images-note">
        Plays {MIN_ANIMATION_FRAMES} to {MAX_ANIMATION_FRAMES} images in turn as a GIF, like stop motion. Outlook on
        Windows shows only the first frame, so make that one work alone.
      </p>

      {results === undefined ? (
        <>
          <div className="space-y-1.5">
            <p id={`${fieldId}-frames`} className="text-xs font-medium text-muted-foreground">
              Frames <span className="font-normal text-muted-foreground/70">({frames.length} of {MAX_ANIMATION_FRAMES})</span>
            </p>
            <ol className="flex flex-wrap gap-1.5" aria-labelledby={`${fieldId}-frames`}>
              {frames.map((url, index) => (
                <li key={url} className="group/frame relative size-12" data-testid="animate-frame">
                  {/* eslint-disable-next-line @next/next/no-img-element -- user image from storage */}
                  <img src={url} alt={`Frame ${index + 1}`} className="size-12 rounded-md border object-cover" />
                  <span className="absolute top-0.5 left-0.5 flex size-4 items-center justify-center rounded-sm bg-background/90 text-[10px] font-medium tabular-nums leading-none">
                    {index + 1}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove frame ${index + 1}`}
                    disabled={isRunning}
                    onClick={() => setFrames((current) => current.filter((frame) => frame !== url))}
                    className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm hover:text-foreground"
                  >
                    <X className="size-2.5" />
                  </button>
                  <div className="absolute inset-x-0.5 bottom-0.5 flex justify-between">
                    <button
                      type="button"
                      aria-label={`Move frame ${index + 1} earlier`}
                      disabled={isRunning || index === 0}
                      onClick={() => setFrames((current) => moveFrame(current, { index, offset: -1 }))}
                      className="flex size-4 items-center justify-center rounded-sm bg-background/90 text-muted-foreground hover:text-foreground disabled:invisible"
                    >
                      <ChevronLeft className="size-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move frame ${index + 1} later`}
                      disabled={isRunning || index === frames.length - 1}
                      onClick={() => setFrames((current) => moveFrame(current, { index, offset: 1 }))}
                      className="flex size-4 items-center justify-center rounded-sm bg-background/90 text-muted-foreground hover:text-foreground disabled:invisible"
                    >
                      <ChevronRight className="size-3" />
                    </button>
                  </div>
                </li>
              ))}
              {canAddCurrent ? (
                <li>
                  <button
                    type="button"
                    aria-label="Add the current image as a frame"
                    title="Add the current image as a frame"
                    disabled={isRunning}
                    onClick={() => addFrame(currentSrc)}
                    className="relative flex size-12 items-center justify-center overflow-hidden rounded-md border border-dashed hover:border-foreground/40"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- the block's own image */}
                    <img src={currentSrc} alt="" className="absolute inset-0 size-full object-cover opacity-40" />
                    <span className="relative flex flex-col items-center gap-0.5 rounded-sm bg-background/90 px-1 py-0.5 text-[10px] font-medium leading-3">
                      <Plus className="size-3" />
                      Current
                    </span>
                  </button>
                </li>
              ) : null}
              <li>
                <ReferenceImagePicker
                  selectedUrls={frames}
                  canAddMore={hasRoom}
                  isDisabled={isRunning}
                  triggerLabel="Add a frame"
                  triggerTitle="Add a frame from your content studio or upload one"
                  purpose="frame"
                  onToggle={toggleFrame}
                  onUploaded={addFrame}
                />
              </li>
            </ol>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <p id={`${fieldId}-speed`} className="text-xs font-medium text-muted-foreground">
                Each frame shows for
              </p>
              <span className="text-xs tabular-nums text-foreground">{formatSeconds(frameMs)}</span>
            </div>
            <Slider
              value={frameMs}
              min={MIN_FRAME_MS}
              max={MAX_FRAME_MS}
              step={100}
              disabled={isRunning}
              aria-labelledby={`${fieldId}-speed`}
              aria-valuetext={formatSeconds(frameMs)}
              onValueChange={(next) => {
                const value = Array.isArray(next) ? next[0] : next;
                if (typeof value === "number") {
                  setFrameMs(value);
                }
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`${fieldId}-loop`} className="text-xs font-medium text-muted-foreground">
              Loop forever
            </Label>
            <Switch
              id={`${fieldId}-loop`}
              size="sm"
              checked={shouldLoop}
              disabled={isRunning}
              onCheckedChange={(checked) => setShouldLoop(checked)}
            />
          </div>

          <div className="space-y-1">
            <Button
              type="button"
              size="sm"
              className="w-full"
              disabled={isRunning || missingFrames > 0}
              onClick={() => void run()}
            >
              {isRunning ? <Loader2 className="animate-spin" /> : <Film />}
              {isRunning ? "Making the animation…" : "Make animation"}
            </Button>
            <p className="text-center text-[11px] text-muted-foreground">
              {missingFrames > 0
                ? `Add ${missingFrames === 1 ? "1 more frame" : `${missingFrames} frames`} to animate`
                : "Free, no credits"}
            </p>
          </div>
        </>
      ) : null}

      {preview?.status === "error" ? (
        <p role="alert" className="text-xs text-destructive">
          {preview.message}
        </p>
      ) : null}

      {results !== undefined ? (
        <>
          {gifBytes !== null ? (
            <p
              className={gifBytes > LARGE_GIF_BYTES ? "text-[11px] leading-4 text-destructive" : "text-[11px] leading-4 text-muted-foreground"}
              data-testid="animate-size"
            >
              {gifBytes > LARGE_GIF_BYTES
                ? `${formatBytes(gifBytes)}. That is heavy for email: try fewer frames or simpler images.`
                : `${formatBytes(gifBytes)}, a comfortable size for email.`}
            </p>
          ) : null}
          <GeneratedImageChoices
            blockId={blockId}
            results={results}
            isApplying={preview?.status === "applying"}
            onApply={() => void applyGeneratedImage({ blockId, convexClient })}
          />
        </>
      ) : null}
    </div>
  );
}
