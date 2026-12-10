import {
  PRODUCT_SHOT_SIZE_IDS,
  PRODUCT_SHOT_STYLE_IDS,
  type ProductShotSizeId,
  type ProductShotStyleId,
} from "@flock/email-sdk";
import type { ProductShotPalette } from "./palette";

/*
  Art direction presets for product shots. Each preset is DATA: which brand
  palette roles paint the ground, where the screenshot sits, how it is
  framed and how it casts its shadow. The renderer (product-shot-svg.ts)
  knows nothing about individual presets, so a new style is one entry here
  plus its id in @flock/email-sdk's PRODUCT_SHOT_STYLE_IDS.

  Pixel values are authored for a 1200px-wide canvas (2x an email's 600px
  column) and every output size shares that width.
*/

export { PRODUCT_SHOT_SIZE_IDS, PRODUCT_SHOT_STYLE_IDS };
export type { ProductShotSizeId, ProductShotStyleId };

export type ProductShotColorRole = keyof ProductShotPalette | "white";

export interface ProductShotGlow {
  color: ProductShotColorRole;
  /*
    Center and radius as fractions of the canvas (radius of its width).
  */
  cx: number;
  cy: number;
  r: number;
  opacity: number;
}

export type ProductShotBackground =
  | { kind: "linear"; from: ProductShotColorRole; to: ProductShotColorRole; angleDeg: number }
  | { kind: "flat"; color: ProductShotColorRole };

export type ProductShotShadow =
  | { kind: "soft"; color: ProductShotColorRole; opacity: number; blur: number; offsetY: number; spread?: number }
  | { kind: "offset"; color: ProductShotColorRole; dx: number; dy: number };

export interface ProductShotPreset {
  id: ProductShotStyleId;
  name: string;
  /*
    One sentence for the picker and for the image style doc.
  */
  description: string;
  background: ProductShotBackground;
  /*
    Soft radial washes over the ground: the "pop of color".
  */
  glows: ProductShotGlow[];
  /*
    Side padding as a fraction of the canvas width.
  */
  paddingRatio: number;
  /*
    center: the shot floats in the middle. bottom: it rises from the bottom
    edge and bleeds off it, the classic SaaS launch hero (falls back to
    center when the source is too wide to reach the edge).
  */
  anchor: "center" | "bottom";
  /*
    A wide source in a square or portrait canvas: "fit" keeps the whole
    object on the canvas; "corner-bleed" shows it large, entering from the
    top left and running off the right and bottom edges.
  */
  tallCanvasLayout: "fit" | "corner-bleed";
  /*
    Corner radius in px at 1200 wide.
  */
  radius: number;
  tiltDeg: number;
  shadow: ProductShotShadow;
  /*
    window: a light title bar with three dots (a floating app window).
    matte: a translucent white mat around the image (a print in a frame).
    none: just the rounded image.
  */
  frame: "window" | "matte" | "none";
  /*
    A solid outline (px at 1200 wide) in the given role, for flat styles.
  */
  outline?: { color: ProductShotColorRole; width: number };
  /*
    Film-grain opacity over the ground: keeps big gradients from banding.
  */
  grain: number;
}

export const PRODUCT_SHOT_PRESETS: readonly ProductShotPreset[] = [
  {
    id: "gradient-glow",
    name: "Gradient glow",
    description:
      "A deep brand gradient with a bright glow of the accent color; the screenshot rises from the bottom edge as a floating app window.",
    background: { kind: "linear", from: "deep", to: "primary", angleDeg: 135 },
    glows: [
      { color: "accent", cx: 0.86, cy: 0.04, r: 0.62, opacity: 0.75 },
      { color: "secondary", cx: 0.08, cy: 0.96, r: 0.55, opacity: 0.55 },
    ],
    paddingRatio: 0.085,
    anchor: "bottom",
    tallCanvasLayout: "corner-bleed",
    radius: 18,
    tiltDeg: 0,
    shadow: { kind: "soft", color: "deep", opacity: 0.6, blur: 36, offsetY: 18 },
    frame: "window",
    grain: 0.045,
  },
  {
    id: "bold-block",
    name: "Bold block",
    description:
      "A flat field of the brand color with a hard offset shadow and a crisp outline, confident and graphic.",
    background: { kind: "flat", color: "primary" },
    glows: [{ color: "accent", cx: 0.9, cy: 0.12, r: 0.34, opacity: 0.95 }],
    paddingRatio: 0.1,
    anchor: "center",
    tallCanvasLayout: "fit",
    radius: 14,
    tiltDeg: 0,
    shadow: { kind: "offset", color: "ink", dx: 22, dy: 22 },
    frame: "window",
    outline: { color: "ink", width: 4 },
    grain: 0.04,
  },
  {
    id: "tilted-float",
    name: "Tilted float",
    description:
      "An analogous brand gradient with the screenshot tilted slightly, floating above a long soft shadow.",
    background: { kind: "linear", from: "secondary", to: "primary", angleDeg: 160 },
    glows: [{ color: "white", cx: 0.22, cy: 0.12, r: 0.6, opacity: 0.28 }],
    paddingRatio: 0.12,
    anchor: "center",
    tallCanvasLayout: "corner-bleed",
    radius: 18,
    tiltDeg: -5,
    shadow: { kind: "soft", color: "deep", opacity: 0.7, blur: 40, offsetY: 44, spread: -16 },
    frame: "window",
    grain: 0.06,
  },
  {
    id: "soft-mesh",
    name: "Soft mesh",
    description:
      "A light, airy mesh of the brand colors with the image set in a frosted white mat and a gentle shadow.",
    background: { kind: "flat", color: "tint" },
    glows: [
      { color: "primary", cx: 0.0, cy: 0.0, r: 0.8, opacity: 0.55 },
      { color: "accent", cx: 1.0, cy: 0.12, r: 0.7, opacity: 0.5 },
      { color: "secondary", cx: 0.72, cy: 1.05, r: 0.8, opacity: 0.5 },
    ],
    paddingRatio: 0.1,
    anchor: "center",
    tallCanvasLayout: "fit",
    radius: 22,
    tiltDeg: 0,
    shadow: { kind: "soft", color: "deep", opacity: 0.22, blur: 30, offsetY: 16 },
    frame: "matte",
    grain: 0.05,
  },
];

export const DEFAULT_PRODUCT_SHOT_STYLE_ID: ProductShotStyleId = "gradient-glow";

export function getProductShotPreset(id: string | null | undefined): ProductShotPreset {
  return (
    PRODUCT_SHOT_PRESETS.find((preset) => preset.id === id) ??
    PRODUCT_SHOT_PRESETS.find((preset) => preset.id === DEFAULT_PRODUCT_SHOT_STYLE_ID)!
  );
}

export function isProductShotStyleId(value: unknown): value is ProductShotStyleId {
  return typeof value === "string" && (PRODUCT_SHOT_STYLE_IDS as readonly string[]).includes(value);
}

export const PRODUCT_SHOT_SIZES: Record<ProductShotSizeId, { width: number; height: number; label: string }> = {
  wide: { width: 1200, height: 800, label: "Wide hero" },
  square: { width: 1200, height: 1200, label: "Square" },
  portrait: { width: 1200, height: 1500, label: "Portrait" },
};

export const DEFAULT_PRODUCT_SHOT_SIZE_ID: ProductShotSizeId = "wide";

export function resolveProductShotColor(role: ProductShotColorRole, palette: ProductShotPalette): string {
  return role === "white" ? "#ffffff" : palette[role];
}
