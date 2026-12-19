import { z } from "zod";
import { GRAPHIC_FONT_ROLES, type GraphicFontRole } from "./font-roles";
import { createGraphicFontFace } from "./font-face";
import type { GraphicFonts, GraphicProduct } from "./layout";
import { graphicBrandSchema, graphicRecipeSchema, type GraphicBrand, type GraphicRecipe } from "./recipe";

/*
  What the editor asks the server for (isomorphic contract: Zod + fetch).
  The server reads images and fonts because the browser may not (CORS).
*/

export const graphicBrandRequestSchema = z.strictObject({
  sessionId: z.string().min(1).max(128),
  documentId: z.string().min(1).max(128).optional(),
});

export const graphicInspectRequestSchema = z.strictObject({ url: z.string().min(1).max(4096) });

export const graphicFontQuerySchema = z.object({
  family: z.string().min(1).max(120),
  role: z.enum(GRAPHIC_FONT_ROLES),
  url: z.string().max(4096).optional(),
});

export const graphicBakeRequestSchema = z.strictObject({
  sessionId: z.string().min(1).max(128),
  recipe: graphicRecipeSchema,
  alt: z.string().max(500).optional(),
});

const GENERIC_FAILURE = "That didn't work. Please try again.";

async function post<Payload>(path: string, body: unknown): Promise<({ isOk: true } & Payload) | { isOk: false; message: string }> {
  try {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const payload = (await response.json().catch(() => null)) as ({ isOk: true } & Payload) | { isOk: false; message?: string } | null;
    if (payload === null || !payload.isOk) {
      return { isOk: false, message: payload?.message ?? GENERIC_FAILURE };
    }
    return payload;
  } catch {
    return { isOk: false, message: GENERIC_FAILURE };
  }
}

export async function requestGraphicBrand(input: z.infer<typeof graphicBrandRequestSchema>): Promise<GraphicBrand | null> {
  const result = await post<{ brand: unknown }>("/api/graphics/brand", input);
  const parsed = result.isOk ? graphicBrandSchema.safeParse(result.brand) : null;
  return parsed?.success === true ? parsed.data : null;
}

const productCache = new Map<string, Promise<{ isOk: true; product: GraphicProduct } | { isOk: false; message: string }>>();

export function requestGraphicProduct(url: string) {
  const cached = productCache.get(url);
  if (cached !== undefined) {
    return cached;
  }
  const request = post<{ product: GraphicProduct }>("/api/graphics/inspect", { url });
  productCache.set(url, request);
  void request.then((result) => {
    if (!result.isOk) {
      productCache.delete(url);
    }
  });
  return request;
}

const fontCache = new Map<string, Promise<GraphicFonts | null>>();

async function requestFontFile(font: GraphicBrand["font"], role: GraphicFontRole) {
  const query = new URLSearchParams({ family: font.family, role, ...(font.url === undefined ? {} : { url: font.url }) });
  const response = await fetch(`/api/graphics/font?${query}`);
  if (!response.ok) {
    throw new Error(`Font request failed with status ${response.status}`);
  }
  return createGraphicFontFace(await response.arrayBuffer());
}

export function requestGraphicFonts(font: GraphicBrand["font"]): Promise<GraphicFonts | null> {
  const key = `${font.family}|${font.url ?? ""}`;
  const cached = fontCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const request = Promise.all([requestFontFile(font, "headline"), requestFontFile(font, "text")])
    .then(([headline, text]) => ({ headline, text }))
    .catch(() => {
      fontCache.delete(key);
      return null;
    });
  fontCache.set(key, request);
  return request;
}

export function requestBakedGraphic(input: { sessionId: string; recipe: GraphicRecipe; alt?: string }) {
  return post<{ url: string; alt: string }>("/api/library/graphic", input);
}
