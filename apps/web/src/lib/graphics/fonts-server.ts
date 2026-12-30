import "server-only";
import { loadHeadlineFont } from "@/lib/hero-type/headline-font";
import { createGraphicFontFace } from "./font-face";
import { GRAPHIC_FONT_WEIGHTS } from "./font-roles";
import type { GraphicFonts } from "./layout";
import type { GraphicBrand } from "./recipe";

/*
  Finds the brand's typeface as a file. A family that has no such weight, or
  that no font service has, falls back to the next choice instead of failing
  the graphic.
*/

const FALLBACK_FAMILY = "Inter";
const MAX_CACHED_FONTS = 24;
const fileCache = new Map<string, Promise<ArrayBuffer | null>>();

async function loadFile({ font, weight: wanted }: { font: GraphicBrand["font"]; weight: number }): Promise<ArrayBuffer | null> {
  const attempts = [
    { family: font.family, weight: wanted, url: font.url },
    { family: font.family, weight: wanted, url: undefined },
    { family: font.family, weight: 400, url: undefined },
    { family: FALLBACK_FAMILY, weight: wanted, url: undefined },
  ];
  for (const attempt of attempts) {
    const loaded = await loadHeadlineFont({
      family: attempt.family,
      webFonts: attempt.url === undefined ? [] : [{ family: attempt.family, url: attempt.url }],
      weight: attempt.weight,
    }).catch(() => null);
    if (loaded === null) {
      continue;
    }
    try {
      createGraphicFontFace(loaded.data);
      return loaded.data;
    } catch {
      /*
        A file the parser cannot read is the same as no file.
      */
    }
  }
  return null;
}

export function loadGraphicFontFile(input: { font: GraphicBrand["font"]; weight: number }): Promise<ArrayBuffer | null> {
  const key = `${input.font.family}|${input.font.url ?? ""}|${input.weight}`;
  const cached = fileCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const oldest = fileCache.keys().next();
  if (fileCache.size >= MAX_CACHED_FONTS && !oldest.done) {
    fileCache.delete(oldest.value);
  }
  const loading = loadFile(input);
  fileCache.set(key, loading);
  void loading.then((data) => {
    if (data === null) {
      fileCache.delete(key);
    }
  });
  return loading;
}

export async function loadGraphicFonts(font: GraphicBrand["font"]): Promise<GraphicFonts | null> {
  const [headline, text] = await Promise.all([loadGraphicFontFile({ font, weight: GRAPHIC_FONT_WEIGHTS.headline }), loadGraphicFontFile({ font, weight: GRAPHIC_FONT_WEIGHTS.text })]);
  if (headline === null || text === null) {
    return null;
  }
  return { headline: createGraphicFontFace(headline), text: createGraphicFontFace(text) };
}
