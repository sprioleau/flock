import "server-only";
import { api } from "@convex/_generated/api";
import type { GraphicPatch } from "@flock/email-sdk";
import { fetchAuthQuery } from "@/lib/auth/auth-server";
import { createGraphic, type CreateGraphicOutcome } from "./create-graphic";
import { createGraphicRecipe, parseGraphicRecipe, type GraphicBrand, type GraphicRecipe } from "./recipe";
import { resolveGraphicBrand } from "./resolve-brand";

/*
  The agent's side of graphics, shared by chat and MCP. An image that is
  already a graphic is edited from its saved recipe, so "make the headline
  shorter" keeps the product and the layout a person chose. Anything else
  starts a new one in the brand.
*/

export type AgentGraphicStart = { isOk: true; recipe: GraphicRecipe } | { isOk: false; message: string };

/*
  Placeholder art is not a product.
*/
export function isProductImageUrl(src: string | null): src is string {
  return src !== null && /^https?:\/\//.test(src) && !src.includes("placehold.co");
}

export async function startAgentGraphic({
  patch,
  currentSrc,
  savedRecipe,
  loadBrand,
}: {
  patch: GraphicPatch;
  currentSrc: string | null;
  savedRecipe: string | null;
  loadBrand: () => Promise<GraphicBrand>;
}): Promise<AgentGraphicStart> {
  const saved = parseGraphicRecipe(savedRecipe);
  if (saved !== null) {
    return { isOk: true, recipe: saved };
  }
  if (patch.headline === undefined) {
    return { isOk: false, message: "This image is not a graphic yet, so it needs a headline. Pass graphic.headline." };
  }
  const recipe = createGraphicRecipe({ brand: await loadBrand() });
  /*
    The picture already in the block is the product, unless another one is
    named. With no picture at all the words stand alone.
  */
  const productUrl = patch.productUrl ?? (isProductImageUrl(currentSrc) ? currentSrc : null);
  if (productUrl === null && patch.layout !== undefined && patch.layout !== "type") {
    return { isOk: false, message: `The ${patch.layout} layout needs a product image. Pass graphic.productUrl or use layout "type".` };
  }
  return { isOk: true, recipe: { ...recipe, productUrl, ...(productUrl === null ? { layout: "type" as const } : {}) } };
}

export async function makeGraphicForSession({
  patch,
  currentSrc,
  sessionId,
  documentId,
}: {
  patch: GraphicPatch;
  currentSrc: string | null;
  sessionId: string | null;
  documentId: string | null;
}): Promise<CreateGraphicOutcome> {
  const savedRecipe =
    sessionId === null || !isProductImageUrl(currentSrc)
      ? null
      : await fetchAuthQuery(api.assets.getGraphicRecipeByUrl, { sessionId, url: currentSrc }).catch(() => null);
  const start = await startAgentGraphic({ patch, currentSrc, savedRecipe, loadBrand: () => resolveGraphicBrand({ sessionId, documentId }) });
  if (!start.isOk) {
    return { ...start, status: 422 };
  }
  return createGraphic({ sessionId, recipe: start.recipe, patch, shouldFix: true });
}
