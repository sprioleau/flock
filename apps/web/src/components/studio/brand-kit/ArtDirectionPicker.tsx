"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { CheckIcon, Loader2 } from "lucide-react";
import { api } from "@convex/_generated/api";
import { InlineError } from "@/components/ui/async-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { BrandColor, BrandImageStyleDoc, BrandSourceImage } from "@/lib/brand-kit";
import { readArtDirectionStyleId, writeArtDirectionStyle } from "@/lib/product-shot/art-direction-doc";
import {
  DEFAULT_PRODUCT_SHOT_STYLE_ID,
  PRODUCT_SHOT_PRESETS,
  type ProductShotStyleId,
} from "@/lib/product-shot/presets";
import { SAMPLE_SCREENSHOT_SIZE, SAMPLE_SCREENSHOT_URL } from "@/lib/product-shot/sample-screenshot";
import { cn } from "@/lib/utils";
import { ProductShotPreview, type ProductShotSource } from "./ProductShotPreview";

/*
  Art direction: how this brand presents product screenshots and photos.
  Each style previews live on one of the brand's own scraped images (or a
  built-in sample screenshot when it has none); choosing one writes the
  "## Art Direction" section of the image style doc through the same save
  path as the doc editor, so the agent and the library read it from there.
*/

export function getArtDirectionSamples(sourceImages: readonly BrandSourceImage[] | undefined): ProductShotSource[] {
  const samples = (sourceImages ?? [])
    .filter((image) => image.url.startsWith("https://"))
    .map((image) => ({
      url: image.url,
      ...(image.width === undefined ? {} : { width: image.width }),
      ...(image.height === undefined ? {} : { height: image.height }),
    }));
  return samples.length > 0 ? samples : [{ url: SAMPLE_SCREENSHOT_URL, ...SAMPLE_SCREENSHOT_SIZE }];
}

export function ArtDirectionPicker({
  sessionId,
  imageStyleDoc,
  colors,
  sourceImages,
}: {
  sessionId: string | null;
  imageStyleDoc: BrandImageStyleDoc | undefined;
  colors: BrandColor[] | undefined;
  sourceImages: BrandSourceImage[] | undefined;
}) {
  const updateBrandImageStyleDoc = useMutation(api.brandKits.updateBrandImageStyleDoc);
  const chosenStyleId = readArtDirectionStyleId(imageStyleDoc?.markdown);
  const samples = getArtDirectionSamples(sourceImages);
  const [sampleIndex, setSampleIndex] = useState(0);
  const sample = samples[Math.min(sampleIndex, samples.length - 1)]!;
  const [savingStyleId, setSavingStyleId] = useState<ProductShotStyleId | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const paletteColors = colors ?? [];

  async function choose(styleId: ProductShotStyleId): Promise<void> {
    if (sessionId === null || savingStyleId !== null) {
      return;
    }
    const written = writeArtDirectionStyle({ markdown: imageStyleDoc?.markdown, styleId });
    if (!written.isOk) {
      setErrorMessage(written.message);
      return;
    }
    setSavingStyleId(styleId);
    setErrorMessage(null);
    try {
      await updateBrandImageStyleDoc({ sessionId, markdown: written.markdown });
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof ConvexError ? String(error.data) : "Couldn't save the art direction. Try again.",
      );
    } finally {
      setSavingStyleId(null);
    }
  }

  return (
    <section className="flex flex-col gap-3" data-testid="art-direction-picker">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium">Art direction</span>
        <p className="text-sm text-muted-foreground">
          How product screenshots and photos are presented in your emails. The real image is kept
          exactly; only the setting around it changes.
        </p>
      </div>

      {samples.length > 1 ? (
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Preview on</span>
          <div className="flex gap-1.5">
            {samples.map((candidate, index) => (
              <button
                key={candidate.url}
                type="button"
                onClick={() => setSampleIndex(index)}
                aria-pressed={index === sampleIndex}
                aria-label={`Preview on image ${index + 1}`}
                className={cn(
                  "size-9 overflow-hidden rounded-md border outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  index === sampleIndex ? "ring-2 ring-primary ring-offset-1 ring-offset-background" : "opacity-70 hover:opacity-100",
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={candidate.url} alt="" className="size-full object-cover" />
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {PRODUCT_SHOT_PRESETS.map((preset) => {
          const isChosen = (chosenStyleId ?? null) === preset.id;
          const isDefaultFallback = chosenStyleId === null && preset.id === DEFAULT_PRODUCT_SHOT_STYLE_ID;
          const isSaving = savingStyleId === preset.id;
          return (
            <li
              key={preset.id}
              className={cn(
                "flex flex-col overflow-hidden rounded-xl border bg-background transition-shadow",
                isChosen && "ring-2 ring-primary ring-offset-2 ring-offset-background",
              )}
              data-testid={`art-direction-option-${preset.id}`}
            >
              <ProductShotPreview source={sample} styleId={preset.id} colors={paletteColors} />
              <div className="flex flex-1 flex-col gap-1.5 border-t p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    {preset.name}
                    {isChosen ? <Badge variant="secondary">Chosen</Badge> : null}
                    {isDefaultFallback ? <Badge variant="outline">Default</Badge> : null}
                  </span>
                  {isChosen ? (
                    <CheckIcon className="size-4 text-primary" aria-hidden />
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={sessionId === null || savingStyleId !== null}
                      onClick={() => void choose(preset.id)}
                      data-testid={`art-direction-choose-${preset.id}`}
                    >
                      {isSaving ? <Loader2 className="animate-spin" /> : null}
                      {isSaving ? "Saving…" : "Use this style"}
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{preset.description}</p>
              </div>
            </li>
          );
        })}
      </ul>

      {errorMessage !== null ? <InlineError>{errorMessage}</InlineError> : null}
    </section>
  );
}
