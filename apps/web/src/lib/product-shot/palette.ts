import type { BrandColorCategory } from "@/lib/brand-kit";
import {
  getChroma,
  getRelativeLuminance,
  mixHexColors,
  parseHexColor,
  rgbToHex,
} from "@/lib/brand-kit-extraction/color-utils";

/*
  The colors a product shot is painted with, derived from the brand palette
  ROLES (primary / secondary / accent) so every preset reads as the brand:

  - primary:   the brand's lead color. When the authored primary is a neutral
               (a black or gray "primary" is common on minimal sites) and the
               palette has a real color, the most colorful one leads instead,
               because the art needs a pop of color.
  - secondary: the authored secondary when it is a distinct color, else the
               primary turned 32 degrees around the hue wheel (an analogous
               partner that always harmonizes).
  - accent:    the authored accent when distinct, else a warmer/cooler
               counterpoint of the primary.
  - deep:      the primary pushed toward a near-black of its own hue, for
               dark grounds and tinted shadows.
  - tint:      the primary washed toward white, for light grounds.
  - ink:       a near-black carrying a little of the primary, for hard
               shadows and outlines.

  Pure and isomorphic: the brand-kit picker previews and the server
  compositor derive the exact same colors.
*/

export interface ProductShotPalette {
  primary: string;
  secondary: string;
  accent: string;
  deep: string;
  tint: string;
  ink: string;
}

export interface ProductShotPaletteColor {
  hex: string;
  category: BrandColorCategory;
  orderIndex?: number;
}

/*
  Flock's own violet: the floor when a brand has no usable colors at all.
*/
export const FALLBACK_PRODUCT_SHOT_PRIMARY = "#5b4cf0";

const NEUTRAL_CHROMA = 0.12;
const DISTINCT_HUE_DEGREES = 14;

interface Hsl {
  h: number;
  s: number;
  l: number;
}

export function hexToHsl(hex: string): Hsl | null {
  const rgb = parseHexColor(hex);
  if (rgb === null) {
    return null;
  }
  const [r, g, b] = rgb.map((channel) => channel / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) {
    return { h: 0, s: 0, l };
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
  return { h, s, l };
}

export function hslToHex({ h, s, l }: Hsl): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.min(1, Math.max(0, s));
  const light = Math.min(1, Math.max(0, l));
  const chroma = (1 - Math.abs(2 * light - 1)) * sat;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - chroma / 2;
  const sextant = Math.floor(hue / 60);
  const [r, g, b] = (
    [
      [chroma, x, 0],
      [x, chroma, 0],
      [0, chroma, x],
      [0, x, chroma],
      [x, 0, chroma],
      [chroma, 0, x],
    ] as const
  )[sextant % 6]!;
  return rgbToHex([(r + m) * 255, (g + m) * 255, (b + m) * 255]);
}

function normalizeHex(hex: string): string | null {
  const rgb = parseHexColor(hex);
  return rgb === null ? null : rgbToHex(rgb);
}

function isNeutral(hex: string): boolean {
  return (getChroma(hex) ?? 0) < NEUTRAL_CHROMA;
}

function hueDistance(a: string, b: string): number {
  const first = hexToHsl(a);
  const second = hexToHsl(b);
  if (first === null || second === null) {
    return 0;
  }
  const delta = Math.abs(first.h - second.h) % 360;
  return Math.min(delta, 360 - delta);
}

/*
  "Distinct enough to be a second color": a real hue apart, or clearly
  lighter/darker. Keeps a palette of three near-identical blues from
  producing a flat one-color gradient.
*/
function isDistinct(candidate: string, from: string): boolean {
  if (isNeutral(candidate)) {
    return false;
  }
  const lightnessGap = Math.abs((getRelativeLuminance(candidate) ?? 0) - (getRelativeLuminance(from) ?? 0));
  return hueDistance(candidate, from) >= DISTINCT_HUE_DEGREES || lightnessGap >= 0.18;
}

/*
  A vivid, mid-lightness version of a color, so a gradient made from it has
  energy even when the brand's swatch is pale or muddy.
*/
function vivify(hex: string): string {
  const hsl = hexToHsl(hex);
  if (hsl === null) {
    return hex;
  }
  return hslToHex({ h: hsl.h, s: Math.max(hsl.s, 0.55), l: Math.min(Math.max(hsl.l, 0.36), 0.7) });
}

function rotateHue({
  hex,
  degrees,
  lightnessShift,
}: {
  hex: string;
  degrees: number;
  lightnessShift: number;
}): string {
  const hsl = hexToHsl(hex);
  if (hsl === null) {
    return hex;
  }
  return hslToHex({ h: hsl.h + degrees, s: Math.max(hsl.s, 0.5), l: hsl.l + lightnessShift });
}

function pickByCategory(colors: ProductShotPaletteColor[], category: BrandColorCategory): string[] {
  return colors
    .filter((color) => color.category === category)
    .sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0))
    .flatMap((color) => {
      const hex = normalizeHex(color.hex);
      return hex === null ? [] : [hex];
    });
}

export function deriveProductShotPalette(colors: readonly ProductShotPaletteColor[]): ProductShotPalette {
  const usable = [...colors];
  const primaries = pickByCategory(usable, "primary");
  const secondaries = pickByCategory(usable, "secondary");
  const accents = pickByCategory(usable, "accent");
  const allHexes = [...primaries, ...secondaries, ...accents];

  const mostColorful = [...allHexes].sort((a, b) => (getChroma(b) ?? 0) - (getChroma(a) ?? 0))[0];
  let primary = primaries[0] ?? allHexes[0] ?? FALLBACK_PRODUCT_SHOT_PRIMARY;
  if (isNeutral(primary)) {
    primary = mostColorful !== undefined && !isNeutral(mostColorful) ? mostColorful : FALLBACK_PRODUCT_SHOT_PRIMARY;
  }
  primary = vivify(primary);

  const secondaryCandidate = [...secondaries, ...primaries.slice(1)].find((hex) => isDistinct(hex, primary));
  const secondary =
    secondaryCandidate === undefined ? rotateHue({ hex: primary, degrees: 32, lightnessShift: 0.06 }) : vivify(secondaryCandidate);

  const accentCandidate = [...accents, ...secondaries].find(
    (hex) => isDistinct(hex, primary) && hex !== secondaryCandidate,
  );
  const accent = accentCandidate === undefined ? rotateHue({ hex: primary, degrees: -48, lightnessShift: 0.12 }) : vivify(accentCandidate);

  const primaryHsl = hexToHsl(primary) ?? { h: 250, s: 0.8, l: 0.5 };
  return {
    primary,
    secondary,
    accent,
    deep: hslToHex({ h: primaryHsl.h, s: Math.min(0.75, primaryHsl.s), l: 0.14 }),
    tint: mixHexColors({ base: primary, target: "#ffffff", amount: 0.9 }),
    ink: mixHexColors({ base: "#0c0c12", target: primary, amount: 0.12 }),
  };
}

/*
  True when white reads better than ink on this color (dark grounds get a
  light glass edge, light grounds a faint dark one).
*/
export function isDarkColor(hex: string): boolean {
  return (getRelativeLuminance(hex) ?? 0) < 0.36;
}
