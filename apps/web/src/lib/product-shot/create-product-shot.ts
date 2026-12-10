import { storeImageInConvex } from "@/app/api/generate-image/generation";
import type { BrandGenerationContext } from "@/lib/brand-generation-context";
import { fetchRemoteImage } from "@/lib/remote-image-fetch";
import { readArtDirectionStyleId } from "./art-direction-doc";
import { composeProductShot } from "./compose-product-shot";
import {
  getProductShotPreset,
  PRODUCT_SHOT_SIZES,
  type ProductShotSizeId,
  type ProductShotStyleId,
} from "./presets";

/*
  Make one product shot and keep it: fetch the source (with the remote-image
  rails), composite it in the requested style (else the brand's chosen art
  direction, else the default), then store and register it in the caller's
  library as a "generated" image whose prompt names the treatment and whose
  sourceUrl is the original. Shared by POST /api/library/product-shot (the
  library and brand kit) and the agent's generateImage productShot option.

  Free: no model is involved, so nothing is charged.
*/

export interface CreateProductShotInput {
  sessionId: string | null;
  sourceUrl: string;
  styleId?: ProductShotStyleId;
  sizeId: ProductShotSizeId;
  brandGenerationContext: BrandGenerationContext | null;
  /*
    Alt text for the result; defaults to a description of the treatment.
  */
  alt?: string;
  /*
    Overridable in tests.
  */
  fetchImage?: typeof fetchRemoteImage;
  storeImage?: typeof storeImageInConvex;
}

export type CreateProductShotOutcome =
  | { isOk: true; src: string; alt: string; styleId: ProductShotStyleId; width: number; height: number }
  | { isOk: false; status: 422 | 502; message: string };

export function resolveProductShotStyleId({
  styleId,
  brandGenerationContext,
}: {
  styleId: ProductShotStyleId | undefined;
  brandGenerationContext: BrandGenerationContext | null;
}): ProductShotStyleId {
  return (
    styleId ??
    readArtDirectionStyleId(brandGenerationContext?.imageStyleDoc?.markdown) ??
    getProductShotPreset(null).id
  );
}

export async function createProductShot({
  sessionId,
  sourceUrl,
  styleId,
  sizeId,
  brandGenerationContext,
  alt,
  fetchImage = fetchRemoteImage,
  storeImage = storeImageInConvex,
}: CreateProductShotInput): Promise<CreateProductShotOutcome> {
  const fetched = await fetchImage(sourceUrl);
  if (!fetched.isOk) {
    return { isOk: false, status: 422, message: fetched.message };
  }
  const resolvedStyleId = resolveProductShotStyleId({ styleId, brandGenerationContext });
  let composed: Awaited<ReturnType<typeof composeProductShot>>;
  try {
    composed = await composeProductShot({
      sourceBytes: fetched.bytes,
      styleId: resolvedStyleId,
      sizeId,
      colors: brandGenerationContext?.colors ?? [],
    });
  } catch (error) {
    console.error("[product-shot] compose failed:", error);
    return { isOk: false, status: 422, message: "We couldn't read that image to make a product shot." };
  }

  const preset = getProductShotPreset(composed.styleId);
  const size = PRODUCT_SHOT_SIZES[sizeId];
  const resolvedAlt = alt?.trim() || `Product screenshot presented on ${brandGenerationContext?.brandName ?? "brand"} colors`;
  const stored = await storeImage({
    base64: Buffer.from(composed.bytes).toString("base64"),
    mimeType: composed.mimeType,
    ...(sessionId === null
      ? {}
      : {
          registration: {
            sessionId,
            prompt: `Product shot · ${preset.name} · ${size.label}`,
            alt: resolvedAlt,
            sourceUrl: fetched.url.toString(),
          },
        }),
  });
  if (!stored.isStored) {
    return { isOk: false, status: 502, message: "The product shot was made but couldn't be saved. Try again." };
  }
  return {
    isOk: true,
    src: stored.src,
    alt: resolvedAlt,
    styleId: composed.styleId,
    width: composed.width,
    height: composed.height,
  };
}
