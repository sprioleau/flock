import { DEFAULT_GLOBAL_STYLES, type GlobalStyles } from "@flock/email-sdk";
import { getContrastRatio, getLiveThemeVariations, type BrandKit } from "@/lib/brand-kit";

/*
  Brand color ROLES, read off the kit (authored palette plus every live
  theme), independent of which theme happens to be first. Each draft then
  assigns these roles to surfaces in its own way, so a brand whose default
  theme is a solid dark green still gets one light, one tinted and one bold
  draft.
*/
export type DemoPalette = {
  /*
    The light theme's globals (fonts, radii, spacing): the base every draft
    starts from before recoloring.
  */
  globals: Required<GlobalStyles>;
  white: string;
  /*
    A soft brand neutral (cream, off-white, natural) distinct from white.
  */
  cream: string;
  /*
    The signature brand color, saturated when the brand has one.
  */
  primary: string;
  /*
    A second brand color with a clearly different hue (holiday red next to
    Starbucks green); a deepened cream for strictly monochrome brands.
  */
  secondary: string;
  /*
    The darkest brand color, for inverted bands.
  */
  deep: string;
  /*
    Preferred heading and body text colors on light surfaces.
  */
  headingInk: string;
  bodyInk: string;
  headingFont: string;
  bodyFont: string;
};

export const MIN_BODY_CONTRAST = 4.5;
export const MIN_LARGE_CONTRAST = 3;

const WHITE = "#ffffff";
const BLACK = "#000000";
const NEAR_BLACK = "#111111";

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (match === null) {
    return null;
  }
  const value =
    match[1].length === 3
      ? match[1]
          .split("")
          .map((character) => character + character)
          .join("")
      : match[1];
  return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16)) as Rgb;
}

function toHex([red, green, blue]: Rgb): string {
  return `#${[red, green, blue]
    .map((channel) =>
      Math.round(Math.min(255, Math.max(0, channel)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

export function mixColors({ from, to, amount }: { from: string; to: string; amount: number }): string {
  const start = parseHex(from);
  const end = parseHex(to);
  if (start === null || end === null) {
    return from;
  }
  return toHex([
    start[0] + (end[0] - start[0]) * amount,
    start[1] + (end[1] - start[1]) * amount,
    start[2] + (end[2] - start[2]) * amount,
  ]);
}

export function getContrast({ foreground, background }: { foreground: string; background: string }): number {
  return getContrastRatio({ foreground, background }) ?? 1;
}

function luminanceOf(hex: string): number {
  return getContrast({ foreground: hex, background: BLACK });
}

function isLight(hex: string): boolean {
  return getContrast({ foreground: hex, background: BLACK }) > getContrast({ foreground: hex, background: WHITE });
}

/*
  Chroma (0-1) and hue (degrees) of a color.
*/
function chromaAndHue(hex: string): { chroma: number; hue: number } {
  const rgb = parseHex(hex);
  if (rgb === null) {
    return { chroma: 0, hue: 0 };
  }
  const [red, green, blue] = rgb.map((channel) => channel / 255);
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const chroma = max - min;
  if (chroma === 0) {
    return { chroma: 0, hue: 0 };
  }
  let hue = 0;
  if (max === red) {
    hue = ((green - blue) / chroma) % 6;
  } else if (max === green) {
    hue = (blue - red) / chroma + 2;
  } else {
    hue = (red - green) / chroma + 4;
  }
  return { chroma, hue: (hue * 60 + 360) % 360 };
}

function hueDistance(first: string, second: string): number {
  const distance = Math.abs(chromaAndHue(first).hue - chromaAndHue(second).hue);
  return Math.min(distance, 360 - distance);
}

const MIN_BRAND_CHROMA = 0.15;

function isChromatic(hex: string): boolean {
  return chromaAndHue(hex).chroma >= MIN_BRAND_CHROMA;
}

/*
  The candidate that reads best on the background.
*/
export function pickReadable({ background, candidates }: { background: string; candidates: string[] }): string {
  return candidates.reduce((best, candidate) =>
    getContrast({ foreground: candidate, background }) > getContrast({ foreground: best, background })
      ? candidate
      : best,
  );
}

/*
  The brand's own ink when it reads on the background (Starbucks green on
  cream), otherwise whichever of white or near-black reads best.
*/
function preferReadable({ preferred, background }: { preferred: string; background: string }): string {
  return getContrast({ foreground: preferred, background }) >= MIN_BODY_CONTRAST
    ? preferred
    : pickReadable({ background, candidates: [WHITE, NEAR_BLACK] });
}

/*
  Keep a color's hue but push it toward black or white (whichever the
  background is not) until it clears the contrast floor.
*/
export function ensureContrast({
  color,
  background,
  minimum,
}: {
  color: string;
  background: string;
  minimum: number;
}): string {
  const target = isLight(background) ? BLACK : WHITE;
  for (let step = 0; step <= 20; step += 1) {
    const candidate = mixColors({ from: color, to: target, amount: step / 20 });
    if (getContrast({ foreground: candidate, background }) >= minimum) {
      return candidate;
    }
  }
  return target;
}

function uniqueHexes(values: (string | undefined)[]): string[] {
  return [
    ...new Set(
      values
        .filter((value): value is string => value !== undefined && parseHex(value) !== null)
        .map((value) => value.toLowerCase()),
    ),
  ];
}

const CATEGORY_ORDER = { primary: 0, accent: 1, secondary: 2 } as const;

export function buildPalette(kit: BrandKit): DemoPalette {
  const variations = getLiveThemeVariations(kit.variations);
  /*
    The lightest theme is the base: it carries the brand's "on paper" text
    colors (Starbucks' Warm Cream theme rather than its solid green one).
  */
  const lightVariation = [...variations].sort(
    (left, right) =>
      luminanceOf(right.globals.contentBackgroundColor) - luminanceOf(left.globals.contentBackgroundColor),
  )[0];
  const globals: Required<GlobalStyles> = {
    ...DEFAULT_GLOBAL_STYLES,
    ...(lightVariation?.globals ?? {}),
  };
  const sortedColors = [...(kit.colors ?? [])].sort(
    (left, right) =>
      CATEGORY_ORDER[left.category] - CATEGORY_ORDER[right.category] || left.orderIndex - right.orderIndex,
  );
  const paletteHexes = uniqueHexes(sortedColors.map((color) => color.hex));
  const themeHexes = uniqueHexes(
    variations.flatMap((variation) => [
      variation.globals.contentBackgroundColor,
      variation.globals.emailBackgroundColor,
      variation.globals.buttonBackgroundColor,
    ]),
  );
  const allHexes = uniqueHexes([...paletteHexes, ...themeHexes]);

  const cream =
    allHexes.find((hex) => {
      const ratio = getContrast({ foreground: hex, background: WHITE });
      return ratio > 1.03 && ratio < 1.5;
    }) ?? "#f6f4f0";

  const buttonColor = globals.buttonBackgroundColor;
  const primary = isChromatic(buttonColor)
    ? buttonColor
    : (paletteHexes.find(isChromatic) ?? themeHexes.find(isChromatic) ?? buttonColor);

  const accentFirst = uniqueHexes([
    ...sortedColors.filter((color) => color.category === "accent").map((color) => color.hex),
    ...allHexes,
  ]);
  const secondary =
    accentFirst.find((hex) => isChromatic(hex) && hueDistance(hex, primary) > 40) ??
    mixColors({ from: cream, to: BLACK, amount: 0.1 });

  const darkest = allHexes.reduce(
    (best, hex) => (luminanceOf(hex) < luminanceOf(best) ? hex : best),
    globals.heading1TextColor,
  );

  return {
    globals,
    white: WHITE,
    cream,
    primary,
    secondary,
    deep: getContrast({ foreground: darkest, background: WHITE }) >= 7 ? darkest : "#1a1a1a",
    headingInk: ensureContrast({ color: globals.heading1TextColor, background: cream, minimum: MIN_BODY_CONTRAST }),
    bodyInk: ensureContrast({ color: globals.paragraphTextColor, background: cream, minimum: 7 }),
    headingFont: kit.fonts.heading,
    bodyFont: kit.fonts.body,
  };
}

/*
  Text colors for one surface: headings, body, a muted tone and an accent,
  every one guaranteed to clear the body-text contrast floor on that surface.
*/
export type SurfaceInks = {
  background: string;
  heading: string;
  body: string;
  muted: string;
  accent: string;
};

export function inksOn({
  palette,
  background,
  accent,
}: {
  palette: DemoPalette;
  background: string;
  accent?: string;
}): SurfaceInks {
  const heading = preferReadable({ preferred: palette.headingInk, background });
  const body = preferReadable({ preferred: palette.bodyInk, background });
  const muted = ensureContrast({
    color: mixColors({ from: body, to: background, amount: 0.3 }),
    background,
    minimum: MIN_BODY_CONTRAST,
  });
  return {
    background,
    heading,
    body,
    muted,
    accent: ensureContrast({ color: accent ?? palette.primary, background, minimum: MIN_BODY_CONTRAST }),
  };
}

/*
  A button fill that stands off its surface (the brand fill is kept unless it
  would melt into the surface), with a readable label.
*/
const MIN_SURFACE_CONTRAST = 1.6;

/*
  How far a mid-tone brand fill may be deepened so a white label reads on it.
  Measured as the contrast between the brand fill and the deepened one:
  small enough that it still reads as the brand's colour. Near-black words
  on a saturated orange or green read as a mistake (owner grading,
  2026-12-09), so a white label wins whenever this small shift buys it.
*/
const MAX_FILL_DEEPENING = 1.8;

export function buttonOn({ fill, background }: { fill: string; background: string }) {
  const visibleFill =
    getContrast({ foreground: fill, background }) >= MIN_SURFACE_CONTRAST
      ? fill
      : ensureContrast({ color: fill, background, minimum: MIN_LARGE_CONTRAST });
  if (getContrast({ foreground: WHITE, background: visibleFill }) >= MIN_BODY_CONTRAST) {
    return { backgroundColor: visibleFill, textColor: WHITE };
  }
  if (isChromatic(visibleFill)) {
    const deepenedFill = ensureContrast({ color: visibleFill, background: WHITE, minimum: MIN_BODY_CONTRAST });
    const isStillTheBrandColour = getContrast({ foreground: deepenedFill, background: visibleFill }) <= MAX_FILL_DEEPENING;
    const isStillOffItsSurface = getContrast({ foreground: deepenedFill, background }) >= MIN_SURFACE_CONTRAST;
    if (isStillTheBrandColour && isStillOffItsSurface) {
      return { backgroundColor: deepenedFill, textColor: WHITE };
    }
  }
  return {
    backgroundColor: visibleFill,
    textColor: pickReadable({ background: visibleFill, candidates: [WHITE, NEAR_BLACK] }),
  };
}
