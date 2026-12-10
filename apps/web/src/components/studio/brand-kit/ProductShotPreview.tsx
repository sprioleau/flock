"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { deriveProductShotPalette, type ProductShotPaletteColor } from "@/lib/product-shot/palette";
import {
  getProductShotPreset,
  PRODUCT_SHOT_SIZES,
  type ProductShotSizeId,
  type ProductShotStyleId,
} from "@/lib/product-shot/presets";
import { buildProductShotSvg, computeProductShotLayout } from "@/lib/product-shot/product-shot-svg";
import { cn } from "@/lib/utils";

/*
  A live product-shot preview: the SAME SVG the server rasterizes
  (lib/product-shot/product-shot-svg.ts), drawn inline with the source's
  own URL, so what the picker shows is what the library receives.

  Inline (not an <img src="data:image/svg+xml">) because an SVG loaded as
  an image may not fetch its nested <image>. The markup is built from
  numbers, normalized hex colors and one attribute-escaped URL.
*/

export interface ProductShotSource {
  url: string;
  width?: number;
  height?: number;
}

/*
  The source's natural size: from the stored metadata when present, else
  measured by loading it (an <img> load needs no CORS).
*/
function useSourceSize(source: ProductShotSource): { width: number; height: number } | null {
  const hasKnownSize =
    source.width !== undefined && source.height !== undefined && source.width > 0 && source.height > 0;
  const [measured, setMeasured] = useState<{ url: string; width: number; height: number } | null>(null);
  useEffect(() => {
    if (hasKnownSize) {
      return;
    }
    let isCancelled = false;
    const image = new Image();
    image.onload = () => {
      if (!isCancelled && image.naturalWidth > 0 && image.naturalHeight > 0) {
        setMeasured({ url: source.url, width: image.naturalWidth, height: image.naturalHeight });
      }
    };
    image.src = source.url;
    return () => {
      isCancelled = true;
    };
  }, [hasKnownSize, source.url]);
  if (hasKnownSize) {
    return { width: source.width!, height: source.height! };
  }
  return measured !== null && measured.url === source.url ? measured : null;
}

export function ProductShotPreview({
  source,
  styleId,
  sizeId = "wide",
  colors,
  className,
}: {
  source: ProductShotSource;
  styleId: ProductShotStyleId;
  sizeId?: ProductShotSizeId;
  colors: readonly ProductShotPaletteColor[];
  className?: string;
}) {
  const reactId = useId();
  const size = useSourceSize(source);
  const canvas = PRODUCT_SHOT_SIZES[sizeId];
  const sourceWidth = size?.width ?? null;
  const sourceHeight = size?.height ?? null;
  const markup = useMemo(() => {
    if (sourceWidth === null || sourceHeight === null) {
      return null;
    }
    const preset = getProductShotPreset(styleId);
    const layout = computeProductShotLayout({
      preset,
      canvas,
      source: { width: sourceWidth, height: sourceHeight },
    });
    return buildProductShotSvg({
      preset,
      palette: deriveProductShotPalette(colors),
      layout,
      sourceHref: source.url,
      isSourceCropped: false,
      idPrefix: `ps${reactId}`,
    });
  }, [canvas, colors, reactId, sourceWidth, sourceHeight, source.url, styleId]);

  return (
    <div
      className={cn(
        "relative w-full overflow-hidden bg-muted [&>svg]:block [&>svg]:h-full [&>svg]:w-full",
        className,
      )}
      style={{ aspectRatio: `${canvas.width} / ${canvas.height}` }}
      data-testid={`product-shot-preview-${styleId}`}
      aria-hidden
      dangerouslySetInnerHTML={markup === null ? undefined : { __html: markup }}
    />
  );
}
