import { z } from "zod";

/*
  A GRAPHIC is a picture made from a recipe: a layout, words, the brand's
  logo and a real product image. The recipe is the editable source and the
  baked PNG is what an email shows. A person changes the recipe with
  controls and the agent changes it with a patch, so either can pick up
  where the other stopped. Nothing here is drawn by an image model.

  The app owns the renderer (apps/web/src/lib/graphics). This file owns the
  vocabulary both sides share.
*/

export const GRAPHIC_LAYOUT_IDS = ["corner", "side", "rise", "tilt", "drop", "split", "closeup", "type"] as const;
export type GraphicLayoutId = (typeof GRAPHIC_LAYOUT_IDS)[number];

export const GRAPHIC_SIZE_IDS = ["hero", "banner", "square", "portrait", "story", "link"] as const;
export type GraphicSizeId = (typeof GRAPHIC_SIZE_IDS)[number];

export const GRAPHIC_GROUND_IDS = ["brand", "dark", "light", "tint"] as const;
export type GraphicGroundId = (typeof GRAPHIC_GROUND_IDS)[number];

export const GRAPHIC_LOGO_TONES = ["auto", "original", "white", "dark"] as const;
export type GraphicLogoTone = (typeof GRAPHIC_LOGO_TONES)[number];

export const MAX_GRAPHIC_HEADLINE_LENGTH = 120;
export const MAX_GRAPHIC_SUB_LENGTH = 160;
export const MAX_GRAPHIC_LABEL_LENGTH = 32;

const httpsUrlSchema = z.string().max(4096).regex(/^https:\/\/\S+$/, "Must be an https URL");

/*
  The fields a person or an agent may set. Every one is optional here: a new
  graphic fills the rest from defaults and the brand, an edit keeps what the
  graphic already has.
*/
export const graphicPatchSchema = z
  .strictObject({
    layout: z
      .enum(GRAPHIC_LAYOUT_IDS)
      .optional()
      .describe(
        "corner (default): words on top, screen off the right and bottom. side: words beside it. rise: centered, product rises from below. tilt: tilted screen. drop: product hangs from the top. split: second color behind the product. closeup: product fills the picture. type: words only.",
      ),
    size: z
      .enum(GRAPHIC_SIZE_IDS)
      .optional()
      .describe("hero 1200x800 (default), banner 1200x480, square, portrait 4:5, story 9:16, link 1200x630."),
    ground: z.enum(GRAPHIC_GROUND_IDS).optional().describe("Background, from the brand color."),
    headline: z
      .string()
      .trim()
      .min(1)
      .max(MAX_GRAPHIC_HEADLINE_LENGTH)
      .optional()
      .describe("Two to eight words. *Asterisks* set words in the accent color."),
    sub: z.string().trim().max(MAX_GRAPHIC_SUB_LENGTH).optional().describe("One short supporting line."),
    tag: z.string().trim().max(MAX_GRAPHIC_LABEL_LENGTH).optional().describe("Label by the logo, two to four words."),
    cta: z
      .string()
      .trim()
      .max(MAX_GRAPHIC_LABEL_LENGTH)
      .optional()
      .describe("Drawn button. Leave out in emails: use a real button block."),
    productUrl: httpsUrlSchema.optional().describe("Real screenshot or product photo from the library or document."),
    hasLogo: z.boolean().optional().describe("False when the logo is already right above."),
    logoTone: z.enum(GRAPHIC_LOGO_TONES).optional(),
    textScale: z.number().min(0.6).max(1.4).optional().describe("1 is the layout's size."),
    productScale: z.number().min(0.6).max(2).optional(),
    productX: z.number().min(-60).max(60).optional().describe("Nudge, percent of width."),
    productY: z.number().min(-60).max(60).optional(),
  })
  .describe("What the graphic shows. Empty text removes a line.");

export type GraphicPatch = z.infer<typeof graphicPatchSchema>;
