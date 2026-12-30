import "server-only";
import sharp from "sharp";
import type { GraphicPatch } from "@flock/email-sdk";
import { storeImageInConvex } from "@/app/api/generate-image/generation";
import { checkGraphic, type GraphicFinding } from "./checks";
import { loadGraphicFonts } from "./fonts-server";
import { computeGraphicLayout, type GraphicFonts, type GraphicProduct } from "./layout";
import { loadGraphicImage, toGraphicProduct, type LoadedGraphicImage } from "./load-image";
import { applyGraphicPatch, describeGraphic, nameGraphic, type GraphicRecipe } from "./recipe";
import { buildGraphicSvg } from "./svg";

/*
  Bake a recipe to a PNG and keep both: the picture in the library and the
  recipe beside it, so it can be reopened. Free: no model draws anything.
*/

const MAX_AUTOMATIC_FIXES = 4;

export interface BakedGraphic {
  recipe: GraphicRecipe;
  png: Buffer;
  width: number;
  height: number;
  findings: GraphicFinding[];
}

export function fixGraphic({
  recipe,
  product,
  fonts,
}: {
  recipe: GraphicRecipe;
  product: GraphicProduct | null;
  fonts: GraphicFonts;
}): { recipe: GraphicRecipe; findings: GraphicFinding[] } {
  let current = recipe;
  let findings = checkGraphic({ recipe: current, layout: computeGraphicLayout({ recipe: current, product, fonts }), fonts });
  for (let step = 0; step < MAX_AUTOMATIC_FIXES; step += 1) {
    const fix = findings.find((finding) => finding.fix !== null)?.fix;
    if (fix === undefined || fix === null) {
      break;
    }
    current = applyGraphicPatch({ recipe: current, patch: fix });
    findings = checkGraphic({ recipe: current, layout: computeGraphicLayout({ recipe: current, product, fonts }), fonts });
  }
  return { recipe: current, findings };
}

export async function bakeGraphic({
  recipe,
  shouldFix,
}: {
  recipe: GraphicRecipe;
  /*
    The agent's pictures are corrected before anyone sees them. A person's
    own choices are kept: they saw the findings beside the picture.
  */
  shouldFix: boolean;
}): Promise<{ isOk: true; graphic: BakedGraphic } | { isOk: false; message: string }> {
  const [fonts, productImage] = await Promise.all([
    loadGraphicFonts(recipe.brand.font),
    recipe.productUrl === null || recipe.layout === "type" ? null : loadGraphicImage({ url: recipe.productUrl }),
  ]);
  if (fonts === null) {
    return { isOk: false, message: "We couldn't load your brand's font. Try again in a moment." };
  }
  if (productImage !== null && !productImage.isOk) {
    return productImage;
  }
  const product = productImage === null ? null : toGraphicProduct(productImage.image);
  const result = shouldFix
    ? fixGraphic({ recipe, product, fonts })
    : { recipe, findings: checkGraphic({ recipe, layout: computeGraphicLayout({ recipe, product, fonts }), fonts }) };
  const layout = computeGraphicLayout({ recipe: result.recipe, product, fonts });

  const images = new Map<string, LoadedGraphicImage>();
  if (productImage !== null) {
    images.set(productImage.image.url, productImage.image);
  }
  if (layout.logo !== null) {
    const logo = await loadGraphicImage({ url: layout.logo.source.url, isLogo: true });
    if (!logo.isOk) {
      return { isOk: false, message: "We couldn't read your logo. Turn the logo off or check it in Brand." };
    }
    images.set(logo.image.url, logo.image);
  }
  const svg = buildGraphicSvg({
    layout,
    resolveHref: (url) => {
      const image = images.get(url);
      return image === undefined ? "" : `data:image/png;base64,${image.png.toString("base64")}`;
    },
  });
  /*
    Flat color and crisp type compress well as PNG. With a large photo the
    file outgrows an email, so those go out as a high quality JPEG.
  */
  const png = await sharp(Buffer.from(svg), { limitInputPixels: false, unlimited: true }).flatten({ background: layout.ground }).png({ compressionLevel: 9 }).toBuffer();
  return { isOk: true, graphic: { recipe: result.recipe, png, ...layout.canvas, findings: result.findings } };
}

const MAX_PNG_BYTES = 450_000;

export async function encodeForEmail(png: Buffer): Promise<{ bytes: Buffer; mimeType: "image/png" | "image/jpeg" }> {
  if (png.byteLength <= MAX_PNG_BYTES) {
    return { bytes: png, mimeType: "image/png" };
  }
  const jpeg = await sharp(png).jpeg({ quality: 90, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer();
  return jpeg.byteLength < png.byteLength ? { bytes: jpeg, mimeType: "image/jpeg" } : { bytes: png, mimeType: "image/png" };
}

export type CreateGraphicOutcome =
  | { isOk: true; src: string; alt: string; recipe: GraphicRecipe; findings: GraphicFinding[] }
  | { isOk: false; status: 422 | 502; message: string };

/*
  Keeps the picture in the library with the recipe it was baked from.
*/
export async function storeGraphic({
  sessionId,
  encoded,
  alt,
  name,
  recipeJson,
  storeImage,
}: {
  sessionId: string | null;
  encoded: { bytes: Buffer; mimeType: "image/png" | "image/jpeg" };
  alt: string;
  name: string;
  recipeJson: string;
  storeImage: typeof storeImageInConvex;
}): Promise<{ isOk: true; src: string } | { isOk: false; status: 502; message: string }> {
  const stored = await storeImage({
    base64: encoded.bytes.toString("base64"),
    mimeType: encoded.mimeType,
    ...(sessionId === null ? {} : { registration: { sessionId, alt, name, graphicRecipe: recipeJson } }),
  });
  return stored.isStored ? { isOk: true, src: stored.src } : { isOk: false, status: 502, message: "The graphic was made but couldn't be saved. Try again." };
}

export async function createGraphic({
  sessionId,
  recipe,
  patch = {},
  shouldFix = false,
  alt,
  storeImage = storeImageInConvex,
}: {
  sessionId: string | null;
  recipe: GraphicRecipe;
  patch?: GraphicPatch;
  shouldFix?: boolean;
  alt?: string;
  storeImage?: typeof storeImageInConvex;
}): Promise<CreateGraphicOutcome> {
  const baked = await bakeGraphic({ recipe: applyGraphicPatch({ recipe, patch }), shouldFix });
  if (!baked.isOk) {
    return { isOk: false, status: 422, message: baked.message };
  }
  const resolvedAlt = alt?.trim() || describeGraphic(baked.graphic.recipe);
  const stored = await storeGraphic({
    sessionId,
    encoded: await encodeForEmail(baked.graphic.png),
    alt: resolvedAlt,
    name: nameGraphic(baked.graphic.recipe),
    recipeJson: JSON.stringify(baked.graphic.recipe),
    storeImage,
  });
  if (!stored.isOk) {
    return stored;
  }
  return { isOk: true, src: stored.src, alt: resolvedAlt, recipe: baked.graphic.recipe, findings: baked.graphic.findings };
}
