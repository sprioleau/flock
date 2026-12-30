/*
  Headlines and supporting lines share the brand's one typeface in two
  weights.
*/
export const GRAPHIC_FONT_ROLES = ["headline", "text"] as const;
export type GraphicFontRole = (typeof GRAPHIC_FONT_ROLES)[number];
export const GRAPHIC_FONT_WEIGHTS: Record<GraphicFontRole, number> = { headline: 700, text: 500 };
