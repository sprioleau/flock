"use client";

import { useId, useRef, useState } from "react";
import { useConvex } from "convex/react";
import { GENERATE_IMAGE_MAX_PROMPT_LENGTH, type BlockId } from "@flock/email-sdk";
import { Check, ImagePlus, Loader2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  IMAGE_GENERATION_CREDIT_COST,
  MAX_IMAGES_PER_GENERATION,
  MAX_REFERENCE_IMAGES_PER_GENERATION,
} from "@/app/api/generate-image/constants";
import {
  applyGeneratedImage,
  discardGeneratedImages,
  previewGeneratedImage,
  runGenerateImageFlow,
} from "@/lib/generate-image-flow";
import { useImagePreviewStore, type GeneratedImageResults } from "@/lib/image-preview-store";
import { useEditorStore } from "@/lib/editor-store";
import { cn } from "@/lib/utils";
import { useUploadImageAsset } from "../library/use-upload-image-asset";

/*
  Generate with AI for the image panel: a prompt, optional reference images,
  and how many images to make (one to three).

  The run happens in generate-image-flow.ts: the images come back unstored,
  the selected one previews on the canvas, and only Apply uploads it to the
  content studio and commits it to the block (one undoable op). Discard
  leaves nothing behind. Each image costs the same credits as a Flows
  Generate image run, charged when it is made.
*/

const IMAGE_COUNT_OPTIONS = Array.from({ length: MAX_IMAGES_PER_GENERATION }, (_unused, index) => index + 1);

function isHttpsUrl(value: string | undefined): value is string {
  return value !== undefined && value.startsWith("https://");
}

/*
  The block's own image, when it is a real picture rather than a grey
  placehold.co box. A real one is a reference by default: generating from
  a selected image usually means "this, but…".
*/
export function isRealImageSrc(value: string | undefined): value is string {
  return isHttpsUrl(value) && !value.startsWith("https://placehold.co/");
}

export interface GenerateImageFieldProps {
  blockId: BlockId;
  /*
    The block's current src, offered as a reference image.
  */
  currentSrc?: string;
}

export function GenerateImageField({ blockId, currentSrc }: GenerateImageFieldProps) {
  const fieldId = useId();
  const convexClient = useConvex();
  const documentId = useEditorStore((state) => state.documentId);
  const [prompt, setPrompt] = useState("");
  const [imageCount, setImageCount] = useState(1);
  /*
    The block's image follows its src (a new upload or a generated pick is
    the next reference) until the person removes it.
  */
  const [isCurrentImageIncluded, setIsCurrentImageIncluded] = useState(true);
  const [uploadedReferenceUrls, setUploadedReferenceUrls] = useState<string[]>([]);
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { isUploading, uploadImageAsset } = useUploadImageAsset();
  const preview = useImagePreviewStore((state) => state.previewsByBlockId[blockId]);
  const results = useImagePreviewStore((state) => state.resultsByBlockId[blockId]);

  const isGenerating = preview?.status === "generating" || preview?.status === "applying";
  const trimmedPrompt = prompt.trim();
  const currentReferenceUrls = isCurrentImageIncluded && isRealImageSrc(currentSrc) ? [currentSrc] : [];
  const referenceImageUrls = [
    ...currentReferenceUrls,
    ...uploadedReferenceUrls.filter((url) => !currentReferenceUrls.includes(url)),
  ].slice(0, MAX_REFERENCE_IMAGES_PER_GENERATION);
  const hasRoomForReference = referenceImageUrls.length < MAX_REFERENCE_IMAGES_PER_GENERATION;
  const canAddCurrentImage = isRealImageSrc(currentSrc) && !isCurrentImageIncluded && hasRoomForReference;
  const creditCost = imageCount * IMAGE_GENERATION_CREDIT_COST;

  function removeReference(url: string) {
    if (url === currentSrc) {
      setIsCurrentImageIncluded(false);
    }
    setUploadedReferenceUrls((urls) => urls.filter((candidate) => candidate !== url));
  }

  async function uploadReference(file: File) {
    setReferenceError(null);
    try {
      const { url } = await uploadImageAsset(file);
      setUploadedReferenceUrls((urls) => (urls.includes(url) ? urls : [...urls, url]));
    } catch (error) {
      setReferenceError(error instanceof Error ? error.message : "Upload failed");
    }
  }

  return (
    <div className="space-y-4 rounded-lg border bg-muted/30 p-3" data-slot="panel-field">
      <div className="space-y-1.5">
        <Label
          htmlFor={`${fieldId}-prompt`}
          title="Describe the image you want. Alt text is derived from the prompt."
          className="text-xs text-muted-foreground"
        >
          <Sparkles className="size-3.5" />
          Generate with AI
        </Label>
        <Textarea
          id={`${fieldId}-prompt`}
          value={prompt}
          placeholder="Describe the image to generate…"
          rows={3}
          maxLength={GENERATE_IMAGE_MAX_PROMPT_LENGTH}
          className="bg-background text-xs"
          aria-label="Image prompt"
          disabled={isGenerating}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <p
          id={`${fieldId}-references`}
          className="text-xs font-medium text-muted-foreground"
          title={`Up to ${MAX_REFERENCE_IMAGES_PER_GENERATION} images the new one should follow, such as a product or a style.`}
        >
          Reference images <span className="font-normal text-muted-foreground/70">(optional)</span>
        </p>
        <ul className="flex flex-wrap gap-1.5" aria-labelledby={`${fieldId}-references`}>
          {referenceImageUrls.map((url, index) => (
            <li key={url} className="relative size-12">
              {/* eslint-disable-next-line @next/next/no-img-element -- user image from storage */}
              <img src={url} alt={`Reference image ${index + 1}`} className="size-12 rounded-md border object-cover" />
              {url === currentSrc ? (
                <span className="absolute inset-x-0.5 bottom-0.5 rounded-sm bg-background/90 text-center text-[10px] font-medium leading-4">
                  Current
                </span>
              ) : null}
              <button
                type="button"
                aria-label={`Remove reference image ${index + 1}`}
                disabled={isGenerating}
                onClick={() => removeReference(url)}
                className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm hover:text-foreground"
              >
                <X className="size-2.5" />
              </button>
            </li>
          ))}
          {canAddCurrentImage ? (
            <li>
              <button
                type="button"
                aria-label="Use the current image as a reference"
                title="Use the current image as a reference"
                disabled={isGenerating}
                onClick={() => setIsCurrentImageIncluded(true)}
                className="relative flex size-12 items-center justify-center overflow-hidden rounded-md border border-dashed hover:border-foreground/40"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- the block's own image */}
                <img src={currentSrc} alt="" className="absolute inset-0 size-full object-cover opacity-40" />
                <span className="relative rounded-sm bg-background/90 px-1 text-[10px] font-medium leading-4">
                  + Current
                </span>
              </button>
            </li>
          ) : null}
          {hasRoomForReference ? (
            <li>
              <button
                type="button"
                aria-label="Upload a reference image"
                title="Upload a reference image"
                disabled={isGenerating || isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="flex size-12 items-center justify-center rounded-md border border-dashed text-muted-foreground hover:border-foreground/40 hover:text-foreground"
              >
                {isUploading ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file !== undefined) {
                    void uploadReference(file);
                  }
                }}
              />
            </li>
          ) : null}
        </ul>
        {referenceError !== null ? (
          <p role="alert" className="text-xs text-destructive">
            {referenceError}
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-2">
        <p id={`${fieldId}-count`} className="text-xs font-medium text-muted-foreground">
          Images
        </p>
        <ToggleGroup
          aria-labelledby={`${fieldId}-count`}
          variant="outline"
          size="sm"
          spacing={0}
          value={[String(imageCount)]}
          onValueChange={(groupValue: string[]) => {
            const next = Number(groupValue[0]);
            if (IMAGE_COUNT_OPTIONS.includes(next)) {
              setImageCount(next);
            }
          }}
        >
          {IMAGE_COUNT_OPTIONS.map((count) => (
            <ToggleGroupItem
              key={count}
              value={String(count)}
              aria-label={count === 1 ? "1 image" : `${count} images`}
              disabled={isGenerating}
              className="w-9 bg-background text-xs tabular-nums aria-pressed:border-primary/70 aria-pressed:bg-primary/15 aria-pressed:text-foreground data-[pressed]:border-primary/70 data-[pressed]:bg-primary/15"
            >
              {count}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <div className="space-y-1">
        <Button
          type="button"
          size="sm"
          className="w-full"
          disabled={isGenerating || isUploading || trimmedPrompt.length === 0}
          onClick={() =>
            void runGenerateImageFlow({
              blockId,
              prompt: trimmedPrompt,
              count: imageCount,
              referenceImageUrls,
              documentId,
            })
          }
        >
          {isGenerating ? <Loader2 className="animate-spin" /> : <Sparkles />}
          {isGenerating ? "Generating…" : imageCount === 1 ? "Generate image" : `Generate ${imageCount} images`}
        </Button>
        <p className="text-center text-[11px] text-muted-foreground">
          {trimmedPrompt.length === 0
            ? "Describe an image to generate it"
            : `${creditCost} credits (${IMAGE_GENERATION_CREDIT_COST} per image)`}
        </p>
      </div>

      {preview?.status === "error" ? (
        <p role="alert" className="text-xs text-destructive">
          {preview.message}
        </p>
      ) : null}

      {results !== undefined ? (
        <GeneratedImageChoices
          blockId={blockId}
          results={results}
          isApplying={preview?.status === "applying"}
          onApply={() => void applyGeneratedImage({ blockId, convexClient })}
        />
      ) : null}
    </div>
  );
}

/*
  The run's images, previewed on the canvas until one is applied. Only
  Apply stores anything.
*/
function GeneratedImageChoices({
  blockId,
  results,
  isApplying,
  onApply,
}: {
  blockId: BlockId;
  results: GeneratedImageResults;
  isApplying: boolean;
  onApply: () => void;
}) {
  const labelId = useId();
  const isSingle = results.images.length === 1;
  return (
    <div className="space-y-2 rounded-md border bg-background p-2">
      <p id={labelId} className="text-xs font-medium text-muted-foreground">
        {isSingle ? "Previewing on the canvas" : "Pick one to preview on the canvas"}
      </p>
      <ul className={cn("grid gap-1.5", isSingle ? "grid-cols-1" : "grid-cols-3")} aria-labelledby={labelId}>
        {results.images.map((image, index) => {
          const isSelected = index === results.selectedIndex;
          return (
            <li key={index}>
              <button
                type="button"
                aria-label={`Preview generated image ${index + 1}`}
                aria-pressed={isSelected}
                disabled={isApplying}
                onClick={() => previewGeneratedImage({ blockId, index })}
                className={cn(
                  "relative block w-full overflow-hidden rounded-md border-2 border-border hover:border-foreground/40",
                  isSingle ? "aspect-[2/1]" : "aspect-[4/3]",
                  isSelected && "border-primary hover:border-primary",
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- in-memory preview, never stored */}
                <img src={image.dataUri} alt="" className="size-full object-cover" />
                {isSelected && !isSingle ? (
                  <span className="absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <Check className="size-2.5" />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      {results.failedCount > 0 ? (
        <p className="text-xs text-muted-foreground">
          {results.failedCount === 1 ? "1 image" : `${results.failedCount} images`} didn&apos;t finish.
        </p>
      ) : null}
      <div className="flex gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="flex-1"
          disabled={isApplying}
          onClick={() => discardGeneratedImages({ blockId })}
        >
          Discard
        </Button>
        <Button type="button" size="sm" className="flex-1" disabled={isApplying} onClick={onApply}>
          {isApplying ? <Loader2 className="animate-spin" /> : <Check />}
          {isApplying ? "Saving…" : "Apply"}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Only the image you apply is saved to your content studio.
      </p>
    </div>
  );
}
