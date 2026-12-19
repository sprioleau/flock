import "server-only";
import { loadHeadlineFont } from "@/lib/hero-type/headline-font";
import { createGraphicFontFace } from "./font-face";
import { GRAPHIC_FONT_WEIGHTS, type GraphicFontRole } from "./font-roles";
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

async function loadFile({ font, role }: { font: GraphicBrand["font"]; role: GraphicFontRole }): Promise<ArrayBuffer | null> {
  const wanted = GRAPHIC_FONT_WEIGHTS[role];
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

export function loadGraphicFontFile(input: { font: GraphicBrand["font"]; role: GraphicFontRole }): Promise<ArrayBuffer | null> {
  const key = `${input.font.family}|${input.font.url ?? ""}|${input.role}`;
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
  const [headline, text] = await Promise.all([loadGraphicFontFile({ font, role: "headline" }), loadGraphicFontFile({ font, role: "text" })]);
  if (headline === null || text === null) {
    return null;
  }
  return { headline: createGraphicFontFace(headline), text: createGraphicFontFace(text) };
}
