import type { SectionBlock, SectionSurface } from "../schema/blocks";
import { DEFAULT_GLOBAL_STYLES, type GlobalStyles } from "../schema/globals";

/*
  Section surface roles, resolved from the theme.

  A section says WHAT it sits on ("ground", "band", "inverse") and this module
  works out the colors from the document's globals, so a template can ask for
  a tinted band without hard-coding a color, and the band follows the brand
  through every theme change.

  The palette:
    ground  — globals.contentBackgroundColor, the page's one consistent ground.
    band    — the ground tinted toward the brand (button) color, just far
              enough to differ clearly from the ground: at least
              BAND_MIN_CONTRAST. When the brand color is too close to the
              ground to get there, the tint goes toward the theme's ink, then
              toward black or white. Never a near-identical second grey.
    inverse — the brand color when the ground color reads on it as text
              (INVERSE_MIN_CONTRAST), otherwise the theme's ink: the page
              turned inside out.

  Text on a band or inverse surface is re-resolved against that surface: the
  theme's own ink is kept while it reads at SURFACE_TEXT_MIN_CONTRAST or
  better, otherwise the nearest readable alternative takes its place. Because
  black or white always reaches at least 4.58:1 on any background, the
  guarantee holds for every theme. Buttons that would vanish into the surface
  are flipped onto the ground color.

  Only hex colors take part in the arithmetic. A theme color in any other CSS
  form falls back to the renderer default for that role, so nothing here can
  emit an unparseable value.
*/

export const BAND_MIN_CONTRAST = 1.4;
/*
  The inverse must carry the ground color as its ink, so it has to stand
  apart from the ground by the full text contrast, not just visibly.
*/
export const INVERSE_MIN_CONTRAST = 4.5;
/*
  A flipped button's fill against the surface: a visible shape (WCAG 1.4.11).
*/
const FLIPPED_BUTTON_MIN_CONTRAST = 3;
export const SURFACE_TEXT_MIN_CONTRAST = 4.5;
/*
  Non-text contrast floor (WCAG 1.4.11) for a button's fill against the surface.
*/
const SURFACE_BUTTON_MIN_CONTRAST = 1.4;

const WHITE = "#ffffff";
const BLACK = "#000000";
const MIX_STEPS = 50;

type Rgb = [number, number, number];

function parseHex(color: string): Rgb | undefined {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (match === null) {
    return undefined;
  }
  const digits = match[1]!;
  const hex = digits.length === 3 ? [...digits].map((digit) => digit + digit).join("") : digits;
  return [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as Rgb;
}

function toHex(rgb: Rgb): string {
  return `#${rgb
    .map((channel) =>
      Math.round(Math.min(255, Math.max(0, channel)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/*
  The color as lowercase six-digit hex, or the fallback when it is not hex.
*/
function normalizeHex(color: string, fallback: string): string {
  const rgb = parseHex(color);
  return rgb === undefined ? fallback : toHex(rgb);
}

function relativeLuminance(color: string): number {
  const rgb = parseHex(color) ?? [0, 0, 0];
  const [red, green, blue] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/*
  WCAG contrast ratio between two hex colors, 1 to 21.
*/
export function getSurfaceContrast(first: string, second: string): number {
  const [lighter, darker] = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a) as [
    number,
    number,
  ];
  return (lighter + 0.05) / (darker + 0.05);
}

function mixHex({ from, to, amount }: { from: string; to: string; amount: number }): string {
  const start = parseHex(from) ?? [0, 0, 0];
  const end = parseHex(to) ?? [0, 0, 0];
  return toHex([
    start[0] + (end[0] - start[0]) * amount,
    start[1] + (end[1] - start[1]) * amount,
    start[2] + (end[2] - start[2]) * amount,
  ]);
}

/*
  Black or white, whichever stands further from the color.
*/
function farthestExtreme(color: string): string {
  return getSurfaceContrast(color, BLACK) >= getSurfaceContrast(color, WHITE) ? BLACK : WHITE;
}

/*
  The first tint of `ground` toward one of `targets` (in order) that reaches
  `minimum` contrast with the ground, taking the smallest step that does.
*/
function tintUntilDistinct({ ground, targets, minimum }: { ground: string; targets: string[]; minimum: number }): string {
  for (const target of targets) {
    for (let step = 1; step <= MIX_STEPS; step += 1) {
      const candidate = mixHex({ from: ground, to: target, amount: step / MIX_STEPS });
      if (getSurfaceContrast(candidate, ground) >= minimum) {
        return candidate;
      }
    }
  }
  return farthestExtreme(ground);
}

/*
  The first candidate that reads at the minimum on the background; black or
  white (whichever reads better) when none does. Always at least 4.58:1.
*/
export function pickReadableOnSurface({
  background,
  candidates,
  minimum = SURFACE_TEXT_MIN_CONTRAST,
}: {
  background: string;
  candidates: string[];
  minimum?: number;
}): string {
  const readable = candidates.find((candidate) => getSurfaceContrast(candidate, background) >= minimum);
  return readable ?? farthestExtreme(background);
}

export interface SurfacePalette {
  ground: string;
  band: string;
  inverse: string;
}

/*
  The theme's three surfaces, derived from its globals.
*/
export function resolveSurfacePalette(globals: GlobalStyles | undefined): SurfacePalette {
  const ground = normalizeHex(
    globals?.contentBackgroundColor ?? DEFAULT_GLOBAL_STYLES.contentBackgroundColor,
    DEFAULT_GLOBAL_STYLES.contentBackgroundColor,
  );
  const brand = normalizeHex(
    globals?.buttonBackgroundColor ?? DEFAULT_GLOBAL_STYLES.buttonBackgroundColor,
    DEFAULT_GLOBAL_STYLES.buttonBackgroundColor,
  );
  const ink = normalizeHex(
    globals?.heading1TextColor ?? DEFAULT_GLOBAL_STYLES.heading1TextColor,
    DEFAULT_GLOBAL_STYLES.heading1TextColor,
  );
  const band = tintUntilDistinct({ ground, targets: [brand, ink, farthestExtreme(ground)], minimum: BAND_MIN_CONTRAST });
  const inverse =
    [brand, ink].find((candidate) => getSurfaceContrast(candidate, ground) >= INVERSE_MIN_CONTRAST) ??
    farthestExtreme(ground);
  return { ground, band, inverse };
}

/*
  The color a surface role paints, before any explicit innerBackgroundColor.
*/
export function resolveSurfaceBackgroundColor({
  globals,
  surface,
}: {
  globals: GlobalStyles | undefined;
  surface: SectionSurface | undefined;
}): string | undefined {
  if (surface === undefined || surface === "ground") {
    return undefined;
  }
  return resolveSurfacePalette(globals)[surface];
}

/*
  The globals a section's CHILDREN resolve against. A section on the ground
  (or with no surface) hands down the document globals untouched, so
  documents that never set a surface render exactly as before. A band or
  inverse section hands down a copy recolored for its surface: text and link
  colors readable on it, and buttons flipped onto the ground when their fill
  would vanish into the surface. Block-level overrides still win, as always.
*/
export function resolveSurfaceGlobals({
  globals,
  section,
}: {
  globals: GlobalStyles | undefined;
  section: SectionBlock;
}): GlobalStyles | undefined {
  const { surface, innerBackgroundColor } = section.properties;
  if (surface === undefined || surface === "ground") {
    return globals;
  }
  const palette = resolveSurfacePalette(globals);
  const background = normalizeHex(innerBackgroundColor ?? palette[surface], palette[surface]);
  const resolved = { ...DEFAULT_GLOBAL_STYLES, ...definedEntries(globals) };
  const isInverse = surface === "inverse";

  function readableText(themeColor: string): string {
    const own = normalizeHex(themeColor, palette.ground);
    const ink = normalizeHex(resolved.heading1TextColor, DEFAULT_GLOBAL_STYLES.heading1TextColor);
    return pickReadableOnSurface({
      background,
      candidates: isInverse ? [palette.ground, own, ink] : [own, ink, palette.ground],
    });
  }

  const buttonBackground = normalizeHex(resolved.buttonBackgroundColor, DEFAULT_GLOBAL_STYLES.buttonBackgroundColor);
  const isButtonLost = getSurfaceContrast(buttonBackground, background) < SURFACE_BUTTON_MIN_CONTRAST;
  const flippedButtonBackground = pickReadableOnSurface({
    background,
    candidates: [palette.ground, normalizeHex(resolved.heading1TextColor, palette.ground)],
    minimum: FLIPPED_BUTTON_MIN_CONTRAST,
  });
  const buttonOverrides: Partial<GlobalStyles> = isButtonLost
    ? {
        buttonBackgroundColor: flippedButtonBackground,
        buttonTextColor: pickReadableOnSurface({
          background: flippedButtonBackground,
          candidates: [buttonBackground, background, normalizeHex(resolved.buttonTextColor, WHITE)],
        }),
        buttonBorderColor: flippedButtonBackground,
      }
    : {};

  return {
    ...globals,
    contentBackgroundColor: background,
    heading1TextColor: readableText(resolved.heading1TextColor),
    heading2TextColor: readableText(resolved.heading2TextColor),
    heading3TextColor: readableText(resolved.heading3TextColor),
    paragraphTextColor: readableText(resolved.paragraphTextColor),
    linkTextColor: readableText(resolved.linkTextColor),
    ...buttonOverrides,
  };
}

function definedEntries(globals: GlobalStyles | undefined): Partial<GlobalStyles> {
  return Object.fromEntries(Object.entries(globals ?? {}).filter(([, value]) => value !== undefined));
}

/*
  ---------------------------------------------------------------------------
  Accent bands: color from the brand palette or the lead photo
  ---------------------------------------------------------------------------

  A draft composed on a calm neutral ground gets one deliberate colored band
  (actions/composition-color). Its color comes from an ACCENT: the lead
  photo's dominant colors when the host measured them, otherwise the brand
  palette the theme carries. Only a chromatic color is an accent: greys,
  near-black and near-white carry no brand, and a band of them is the
  "near-identical second grey" the surface roles exist to avoid.
*/

/*
  Saturation (HSL) at or above which a color reads as a color, not a grey.
*/
const ACCENT_MIN_SATURATION = 0.28;
/*
  Lightness (HSL) bounds outside which even a saturated color reads as
  black or white.
*/
const ACCENT_MIN_LIGHTNESS = 0.12;
const ACCENT_MAX_LIGHTNESS = 0.92;

/*
  A tinted accent band stands this far from the ground: clearly a color,
  further than the theme's quiet BAND_MIN_CONTRAST step.
*/
export const ACCENT_BAND_MIN_CONTRAST = 1.5;

function toHsl(color: string): { saturation: number; lightness: number } | undefined {
  const rgb = parseHex(color);
  if (rgb === undefined) {
    return undefined;
  }
  const [red, green, blue] = rgb.map((channel) => channel / 255) as Rgb;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const delta = max - min;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  return { saturation, lightness };
}

/*
  Whether a hex color is a real color (a brand accent), not a neutral.
*/
export function isChromaticColor(color: string): boolean {
  const hsl = toHsl(color);
  return (
    hsl !== undefined &&
    hsl.saturation >= ACCENT_MIN_SATURATION &&
    hsl.lightness >= ACCENT_MIN_LIGHTNESS &&
    hsl.lightness <= ACCENT_MAX_LIGHTNESS
  );
}

/*
  The accent a draft's color band is drawn from: the first chromatic color
  among the lead photo's dominant colors, then the theme's brand colors
  (button, link, headline). Undefined for a wholly neutral brand.
*/
export function pickAccentColor({
  globals,
  imageColors = [],
}: {
  globals: GlobalStyles | undefined;
  imageColors?: readonly string[];
}): string | undefined {
  const brandColors = [globals?.buttonBackgroundColor, globals?.linkTextColor, globals?.heading1TextColor];
  const candidates = [...imageColors, ...brandColors].filter((color): color is string => color !== undefined);
  const accent = candidates.find((color) => isChromaticColor(color));
  return accent === undefined ? undefined : normalizeHex(accent, accent);
}

/*
  The two colors an accent can paint a band with, from the theme's ground:
  a tint (the ground moved toward the accent until it clearly differs) and
  a solid (the accent itself, only when the ground's own color reads on it
  as text, so the band can carry the page turned inside out). An accent too
  pale to stand apart from the ground gives no tint.
*/
export function resolveAccentBandColors({
  globals,
  accent,
}: {
  globals: GlobalStyles | undefined;
  accent: string;
}): { tint: string | undefined; solid: string | undefined } {
  const { ground } = resolveSurfacePalette(globals);
  const color = normalizeHex(accent, ground);
  const isDistinct = getSurfaceContrast(color, ground) >= ACCENT_BAND_MIN_CONTRAST;
  return {
    tint: isDistinct ? tintUntilDistinct({ ground, targets: [color], minimum: ACCENT_BAND_MIN_CONTRAST }) : undefined,
    solid: getSurfaceContrast(color, ground) >= INVERSE_MIN_CONTRAST ? color : undefined,
  };
}

/*
  Whether a color reads as white (or paper): lightness above the accent
  bound, whatever its hue.
*/
export function isNearWhiteColor(color: string): boolean {
  const hsl = toHsl(color);
  return hsl !== undefined && hsl.lightness > ACCENT_MAX_LIGHTNESS;
}

/*
  A panel color for a page that is itself a color (a band that must not be
  white): the first candidate that is not white and stands apart from the
  ground by ACCENT_BAND_MIN_CONTRAST and by PANEL_MIN_DISTANCE (so a shaped
  divider can still mark its edge), real colors before neutrals; failing
  that a shade of the ground itself, moved away from it until it stands
  apart, as long as that shade is not white. Candidates come best first: the
  photo's colors, then the brand palette, then the theme's brand colors.
*/
export const PANEL_MIN_DISTANCE = 48;

function getColorDistance(first: string, second: string): number {
  const [a, b] = [parseHex(first) ?? [0, 0, 0], parseHex(second) ?? [0, 0, 0]];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function pickPanelColor({
  ground,
  candidates,
}: {
  ground: string;
  candidates: readonly string[];
}): string | undefined {
  const normalizedGround = normalizeHex(ground, WHITE);
  const usable = candidates
    .map((candidate) => parseHex(candidate) === undefined ? undefined : normalizeHex(candidate, candidate))
    .filter((candidate): candidate is string => candidate !== undefined)
    .filter(
      (candidate) =>
        !isNearWhiteColor(candidate) &&
        getSurfaceContrast(candidate, normalizedGround) >= ACCENT_BAND_MIN_CONTRAST &&
        getColorDistance(candidate, normalizedGround) >= PANEL_MIN_DISTANCE,
    );
  const picked = usable.find((candidate) => isChromaticColor(candidate)) ?? usable[0];
  if (picked !== undefined) {
    return picked;
  }
  const extreme = farthestExtreme(normalizedGround);
  for (let step = 1; step <= MIX_STEPS; step += 1) {
    const shade = mixHex({ from: normalizedGround, to: extreme, amount: step / MIX_STEPS });
    if (
      getSurfaceContrast(shade, normalizedGround) >= ACCENT_BAND_MIN_CONTRAST &&
      getColorDistance(shade, normalizedGround) >= PANEL_MIN_DISTANCE
    ) {
      return isNearWhiteColor(shade) ? undefined : shade;
    }
  }
  return undefined;
}
