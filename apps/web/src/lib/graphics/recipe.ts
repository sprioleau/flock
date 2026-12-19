import { z } from "zod";
import {
  GRAPHIC_GROUND_IDS,
  GRAPHIC_LAYOUT_IDS,
  GRAPHIC_LOGO_TONES,
  GRAPHIC_SIZE_IDS,
  MAX_GRAPHIC_HEADLINE_LENGTH,
  MAX_GRAPHIC_LABEL_LENGTH,
  MAX_GRAPHIC_SUB_LENGTH,
  type GraphicGroundId,
  type GraphicLayoutId,
  type GraphicPatch,
  type GraphicSizeId,
} from "@flock/email-sdk";

/*
  The saved form of a graphic: everything needed to draw it again, with the
  brand as it was when the graphic was made. Stored as JSON on the library
  asset it baked (assets.graphicRecipe), so any graphic can be reopened.
*/

const hexSchema = z.string().regex(/^#[0-9a-f]{6}$/i);
const urlSchema = z.string().min(1).max(4096).regex(/^https?:\/\/\S+$/);
const unitSchema = z.number().min(0).max(1);

export const graphicLogoSchema = z.object({
  url: urlSchema,
  width: z.number().positive(),
  height: z.number().positive(),
  /*
    The part of the file that has ink in it, in fractions, so a logo with
    built-in padding still lines up with the headline.
  */
  crop: z.object({ x: unitSchema, y: unitSchema, width: unitSchema, height: unitSchema }),
  /*
    The average color of the visible pixels, for the readability check.
  */
  color: hexSchema,
  /*
    A logo on its own solid box cannot be recolored.
  */
  isOpaque: z.boolean(),
});

export const graphicBrandSchema = z.object({
  name: z.string().max(120),
  colors: z.object({
    brand: hexSchema,
    dark: hexSchema,
    light: hexSchema,
    tint: hexSchema,
    ink: hexSchema,
    accents: z.array(hexSchema).max(8),
  }),
  font: z.object({ family: z.string().max(120), url: urlSchema.optional() }),
  logos: z.array(graphicLogoSchema).max(4),
});

export const graphicRecipeSchema = z.object({
  version: z.literal(1),
  layout: z.enum(GRAPHIC_LAYOUT_IDS),
  size: z.enum(GRAPHIC_SIZE_IDS),
  ground: z.enum(GRAPHIC_GROUND_IDS),
  headline: z.string().min(1).max(MAX_GRAPHIC_HEADLINE_LENGTH),
  sub: z.string().max(MAX_GRAPHIC_SUB_LENGTH),
  tag: z.string().max(MAX_GRAPHIC_LABEL_LENGTH),
  cta: z.string().max(MAX_GRAPHIC_LABEL_LENGTH),
  productUrl: urlSchema.nullable(),
  hasLogo: z.boolean(),
  logoTone: z.enum(GRAPHIC_LOGO_TONES),
  textScale: z.number().min(0.6).max(1.4),
  productScale: z.number().min(0.6).max(2),
  productX: z.number().min(-60).max(60),
  productY: z.number().min(-60).max(60),
  brand: graphicBrandSchema,
});

export type GraphicLogo = z.infer<typeof graphicLogoSchema>;
export type GraphicBrand = z.infer<typeof graphicBrandSchema>;
export type GraphicRecipe = z.infer<typeof graphicRecipeSchema>;

export const GRAPHIC_SIZES: Record<GraphicSizeId, { width: number; height: number; label: string }> = {
  hero: { width: 1200, height: 800, label: "Email hero" },
  banner: { width: 1200, height: 480, label: "Email banner" },
  square: { width: 1080, height: 1080, label: "Square" },
  portrait: { width: 1080, height: 1350, label: "Portrait" },
  story: { width: 1080, height: 1920, label: "Story" },
  link: { width: 1200, height: 630, label: "Link card" },
};

export const GRAPHIC_LAYOUT_LABELS: Record<GraphicLayoutId, string> = {
  corner: "Corner",
  side: "Side",
  rise: "Rise",
  tilt: "Tilt",
  drop: "Drop in",
  split: "Two fields",
  closeup: "Close up",
  type: "Words only",
};

export const GRAPHIC_GROUND_LABELS: Record<GraphicGroundId, string> = {
  brand: "Brand",
  dark: "Dark",
  light: "Light",
  tint: "Tint",
};

export function createGraphicRecipe({ brand, patch = {} }: { brand: GraphicBrand; patch?: GraphicPatch }): GraphicRecipe {
  return applyGraphicPatch({
    recipe: {
      version: 1,
      layout: "corner",
      size: "hero",
      ground: "brand",
      headline: "Your headline\ngoes *here*",
      sub: "",
      tag: "",
      cta: "",
      productUrl: null,
      hasLogo: true,
      logoTone: "auto",
      textScale: 1,
      productScale: 1,
      productX: 0,
      productY: 0,
      brand,
    },
    patch,
  });
}

/*
  Set what the patch names and keep the rest. A new layout or size starts
  with the product where that layout puts it: a nudge made for one
  composition is noise in another.
*/
export function applyGraphicPatch({ recipe, patch }: { recipe: GraphicRecipe; patch: GraphicPatch }): GraphicRecipe {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as GraphicPatch;
  const hasNewComposition =
    (defined.layout !== undefined && defined.layout !== recipe.layout) ||
    (defined.size !== undefined && defined.size !== recipe.size) ||
    (defined.productUrl !== undefined && defined.productUrl !== recipe.productUrl);
  return {
    ...recipe,
    ...(hasNewComposition ? { productX: 0, productY: 0, productScale: 1 } : {}),
    ...defined,
  };
}

export function parseGraphicRecipe(json: string | null | undefined): GraphicRecipe | null {
  if (json === null || json === undefined) {
    return null;
  }
  try {
    const parsed = graphicRecipeSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/*
  The words in the picture, which the alt text must carry: a reader with
  images off gets the same message.
*/
export function describeGraphic(recipe: GraphicRecipe): string {
  const words = [recipe.tag, recipe.headline, recipe.sub, recipe.cta]
    .map((part) => part.replace(/\*/g, "").replace(/\s+/g, " ").trim())
    .filter((part) => part !== "");
  return words.map((part) => (/[.!?]$/.test(part) ? part : `${part}.`)).join(" ");
}

export function nameGraphic(recipe: GraphicRecipe): string {
  const headline = recipe.headline.replace(/\*/g, "").replace(/\s+/g, " ").trim();
  return headline.length > 60 ? `${headline.slice(0, 57).trimEnd()}...` : headline;
}
