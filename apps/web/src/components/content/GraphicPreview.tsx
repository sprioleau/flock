"use client";

import { useId, useMemo } from "react";
import { computeGraphicLayout, type GraphicFonts, type GraphicProduct } from "@/lib/graphics/layout";
import { GRAPHIC_SIZES, type GraphicRecipe } from "@/lib/graphics/recipe";
import { buildGraphicSvg } from "@/lib/graphics/svg";
import { cn } from "@/lib/utils";

/*
  A graphic drawn live: the same markup the server bakes, with the image
  addresses left in. Built from numbers, checked hex colors, font outlines
  and attribute-escaped addresses.
*/
export function GraphicPreview({
  recipe,
  product,
  fonts,
  className,
}: {
  recipe: GraphicRecipe;
  product: GraphicProduct | null;
  fonts: GraphicFonts;
  className?: string;
}) {
  const id = useId();
  const { width, height } = GRAPHIC_SIZES[recipe.size];
  const markup = useMemo(
    () => buildGraphicSvg({ layout: computeGraphicLayout({ recipe, product, fonts }), idPrefix: `graphic-${id.replace(/[^a-z0-9]/gi, "")}` }),
    [recipe, product, fonts, id],
  );
  return (
    <div
      className={cn("pointer-events-none overflow-hidden select-none [&>svg]:block [&>svg]:size-full", className)}
      style={{ aspectRatio: `${width} / ${height}` }}
      aria-hidden
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
