import "server-only";
import { api } from "@convex/_generated/api";
import type { LayeredArtPatch } from "@flock/email-sdk";
import sharp from "sharp";
import { storeImageInConvex } from "@/app/api/generate-image/generation";
import { fetchAuthQuery } from "@/lib/auth/auth-server";
import { isProductImageUrl } from "../agent-graphic";
import { encodeForEmail, storeGraphic } from "../create-graphic";
import { createGraphicFontFace, type GraphicFontFace } from "../font-face";
import { loadGraphicFontFile } from "../fonts-server";
import { loadGraphicImage, measureGraphicImage, type LoadedGraphicImage } from "../load-image";
import { resolveGraphicBrand } from "../resolve-brand";
import { checkLayeredArt, type LayeredArtFinding } from "./checks";
import {
  applyLayeredArtPatch,
  createLayeredArt,
  describeLayeredArt,
  MAX_LAYERED_ART_JSON_LENGTH,
  nameLayeredArt,
  parseLayeredArt,
  type LayeredArt,
  type LayerFont,
  type MeasureLayer,
} from "./recipe";
import { buildLayeredSvg } from "./svg";
import { getFontKey, measureTextHeight, type LayerFonts } from "./text";

/*
  Bakes layers to one picture and keeps the layers beside it. Free: no model
  draws anything.
*/

const BAKE_SCALE = 2;
const MAX_TRANSPARENT_BYTES = 450_000;
export const FALLBACK_LAYER_FONT: LayerFont = { family: "Inter" };

interface LayerFiles {
  fonts: LayerFonts;
  images: ReadonlyMap<string, LoadedGraphicImage>;
}

type Refusal = { isOk: false; status: 422 | 502; message: string };

async function loadLayerFiles(art: LayeredArt, known: ReadonlyMap<string, Uint8Array> = new Map()): Promise<{ isOk: true; files: LayerFiles } | Refusal> {
  const fonts = new Map<string, GraphicFontFace>();
  const images = new Map<string, LoadedGraphicImage>();
  const texts = new Map(art.layers.flatMap((layer) => (layer.type === "text" ? [[getFontKey(layer), layer] as const] : [])));
  const sources = new Set(art.layers.flatMap((layer) => (layer.type === "image" ? [layer.src] : [])));
  const [loadedFonts, loadedImages] = await Promise.all([
    Promise.all([...texts].map(async ([key, layer]) => ({ key, layer, data: await loadGraphicFontFile({ font: layer.font, weight: layer.weight }) }))),
    Promise.all([...sources].map(async (url) => {
        const bytes = known.get(url);
        return { url, result: bytes === undefined ? await loadGraphicImage({ url }) : { isOk: true as const, image: await measureGraphicImage({ url, bytes }) } };
      })),
  ]);
  for (const { key, layer, data } of loadedFonts) {
    if (data === null) {
      return { isOk: false, status: 422, message: `We couldn't load the font ${layer.font.family}. Try again in a moment or pick another font.` };
    }
    fonts.set(key, createGraphicFontFace(data));
  }
  for (const { url, result } of loadedImages) {
    if (!result.isOk) {
      return { isOk: false, status: 422, message: result.message };
    }
    images.set(url, result.image);
  }
  return { isOk: true, files: { fonts, images } };
}

function createMeasure({ files, art }: { files: LayerFiles; art: LayeredArt }): MeasureLayer {
  return (layer, missing) => {
    if (layer.type === "text") {
      const face = files.fonts.get(getFontKey(layer))!;
      const natural = Math.max(...layer.text.split("\n").map((text) => face.measure({ text, size: layer.size, tracking: layer.letterSpacing / layer.size })));
      const width = missing.width ? Math.max(1, Math.min(art.width, Math.ceil(natural) + 2)) : layer.width;
      return { width, height: measureTextHeight({ layer: { ...layer, width }, face }) };
    }
    const image = layer.type === "image" ? files.images.get(layer.src) : undefined;
    if (image === undefined) {
      return { width: layer.width, height: layer.height };
    }
    const ratio = image.height / image.width;
    const width = !missing.width ? layer.width : missing.height ? Math.min(art.width, image.width) : layer.height / ratio;
    return { width, height: missing.height ? width * ratio : layer.height };
  };
}

export type ChangeLayersOutcome = { isOk: true; art: LayeredArt } | Refusal;

/*
  Applies an agent's changes. The first pass finds out which fonts and
  photos the result needs, the second one measures with them.
*/
export async function changeLayers({ art, patch, font }: { art: LayeredArt; patch: LayeredArtPatch; font: LayerFont }): Promise<ChangeLayersOutcome> {
  const draft = applyLayeredArtPatch({ art, patch, font, measure: ({ width, height }) => ({ width, height }) });
  if (!draft.isOk) {
    return { ...draft, status: 422 };
  }
  const loaded = await loadLayerFiles(draft.art);
  if (!loaded.isOk) {
    return loaded;
  }
  const changed = applyLayeredArtPatch({ art, patch, font, measure: createMeasure({ files: loaded.files, art: draft.art }) });
  return changed.isOk ? changed : { ...changed, status: 422 };
}

/*
  `known` holds images the caller already has, so they aren't fetched again.
*/
export async function bakeLayers(art: LayeredArt, known?: ReadonlyMap<string, Uint8Array>): Promise<{ isOk: true; png: Buffer; findings: LayeredArtFinding[] } | Refusal> {
  const loaded = await loadLayerFiles(art, known);
  if (!loaded.isOk) {
    return loaded;
  }
  const { fonts, images } = loaded.files;
  const svg = buildLayeredSvg({
    art,
    fonts,
    scale: BAKE_SCALE,
    resolveHref: (url) => {
      const image = images.get(url);
      return image === undefined ? "" : `data:image/png;base64,${image.png.toString("base64")}`;
    },
  });
  const png = await sharp(Buffer.from(svg), { limitInputPixels: false, unlimited: true }).png({ compressionLevel: 9 }).toBuffer();
  return { isOk: true, png, findings: checkLayeredArt({ art, fonts }) };
}

/*
  A picture with clear parts has to stay a PNG, so a heavy one gives up some
  colors instead.
*/
async function encodeLayers(png: Buffer): Promise<Awaited<ReturnType<typeof encodeForEmail>>> {
  const { isOpaque } = await sharp(png).stats();
  if (isOpaque) {
    return encodeForEmail(await sharp(png).removeAlpha().png({ compressionLevel: 9 }).toBuffer());
  }
  return {
    bytes: png.byteLength <= MAX_TRANSPARENT_BYTES ? png : await sharp(png).png({ palette: true, quality: 90, compressionLevel: 9 }).toBuffer(),
    mimeType: "image/png",
  };
}

export type CreateLayeredArtOutcome = { isOk: true; src: string; alt: string; art: LayeredArt; findings: LayeredArtFinding[] } | Refusal;

export async function createLayeredPicture({
  sessionId,
  art,
  alt,
  knownImages,
  getIsAcceptable,
  storeImage = storeImageInConvex,
}: {
  sessionId: string | null;
  art: LayeredArt;
  alt?: string;
  knownImages?: ReadonlyMap<string, Uint8Array>;
  /*
    Looks at the picture before it is saved.
  */
  getIsAcceptable?: (png: Buffer) => Promise<boolean>;
  storeImage?: typeof storeImageInConvex;
}): Promise<CreateLayeredArtOutcome> {
  if (!art.layers.some((layer) => !layer.isHidden)) {
    return { isOk: false, status: 422, message: "The picture is empty. Add a shape, words or a photo first." };
  }
  const recipeJson = JSON.stringify(roundLayers(art));
  if (recipeJson.length > MAX_LAYERED_ART_JSON_LENGTH) {
    return { isOk: false, status: 422, message: "That picture has too much in it to save. Remove a few layers." };
  }
  const baked = await bakeLayers(art, knownImages);
  if (!baked.isOk) {
    return baked;
  }
  if (getIsAcceptable !== undefined && !(await getIsAcceptable(baked.png))) {
    return { isOk: false, status: 422, message: "The layers don't match the picture they came from." };
  }
  const resolvedAlt = alt?.trim() || describeLayeredArt(art);
  const stored = await storeGraphic({ sessionId, encoded: await encodeLayers(baked.png), alt: resolvedAlt, name: nameLayeredArt(art), recipeJson, storeImage });
  return stored.isOk ? { isOk: true, src: stored.src, alt: resolvedAlt, art, findings: baked.findings } : stored;
}

function roundLayers(art: LayeredArt): LayeredArt {
  function round(value: number) {
    return Math.round(value * 100) / 100;
  }
  return {
    ...art,
    layers: art.layers.map((layer) => ({ ...layer, x: round(layer.x), y: round(layer.y), width: Math.max(0.01, round(layer.width)), height: Math.max(0.01, round(layer.height)) })),
  };
}

/*
  The agent's side, shared by chat and MCP: a picture that already is
  layered art is changed, anything else starts a new one.
*/
export async function startAgentLayers({
  patch,
  savedRecipe,
  loadFont,
}: {
  patch: LayeredArtPatch;
  savedRecipe: string | null;
  loadFont: () => Promise<LayerFont>;
}): Promise<ChangeLayersOutcome> {
  const saved = parseLayeredArt(savedRecipe);
  if (saved === null && (patch.width === undefined || patch.height === undefined || patch.layers === undefined)) {
    return { isOk: false, status: 422, message: "This image has no layers yet, so a new picture needs width, height and layers." };
  }
  const isFontNeeded = patch.layers?.some((layer) => layer.type === "text" && layer.font === undefined) === true;
  return changeLayers({ art: saved ?? createLayeredArt(), patch, font: isFontNeeded ? await loadFont() : FALLBACK_LAYER_FONT });
}

export async function makeLayersForSession({
  patch,
  currentSrc,
  sessionId,
  documentId,
}: {
  patch: LayeredArtPatch;
  currentSrc: string | null;
  sessionId: string | null;
  documentId: string | null;
}): Promise<CreateLayeredArtOutcome> {
  const savedRecipe =
    sessionId === null || !isProductImageUrl(currentSrc)
      ? null
      : await fetchAuthQuery(api.assets.getGraphicRecipeByUrl, { sessionId, url: currentSrc }).catch(() => null);
  const start = await startAgentLayers({ patch, savedRecipe, loadFont: async () => (await resolveGraphicBrand({ sessionId, documentId })).font });
  return start.isOk ? createLayeredPicture({ sessionId, art: start.art }) : start;
}
