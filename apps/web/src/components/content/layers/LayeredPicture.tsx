"use client";

import { useId, useMemo } from "react";
import type { LayeredArt } from "@/lib/graphics/layers/recipe";
import { buildLayeredSvg } from "@/lib/graphics/layers/svg";
import type { LayerFonts } from "@/lib/graphics/layers/text";
import { cn } from "@/lib/utils";

/*
  Layered art drawn live: the same markup the server bakes, with the image
  addresses left in. Built from numbers, checked hex colors, font outlines
  and attribute-escaped addresses.
*/
export function LayeredPicture({ art, fonts, className }: { art: LayeredArt; fonts: LayerFonts; className?: string }) {
  const id = useId();
  const markup = useMemo(() => buildLayeredSvg({ art, fonts, idPrefix: `art-${id.replace(/[^a-z0-9]/gi, "")}` }), [art, fonts, id]);
  return <div className={cn("pointer-events-none select-none [&>svg]:block [&>svg]:size-full", className)} aria-hidden dangerouslySetInnerHTML={{ __html: markup }} />;
}
