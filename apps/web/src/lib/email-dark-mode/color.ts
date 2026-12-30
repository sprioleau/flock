/*
  Colour maths for the dark mode preview. Colours are moved through OKLab so a
  lightness flip keeps the hue: a brand green background becomes a deep green,
  not a magenta. Pure functions only; the DOM walk lives in simulate.ts.
*/

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface OklchColor {
  l: number;
  c: number;
  h: number;
}

const HEX_PATTERN = /^#([0-9a-f]{3,8})$/i;
const RGB_PATTERN = /^rgba?\(\s*([^)]+)\)$/i;

const NAMED_COLORS: Record<string, RgbaColor> = {
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
  transparent: { r: 0, g: 0, b: 0, a: 0 },
};

/*
  Parses the colour forms computed styles and email HTML attributes use:
  hex (3, 4, 6 or 8 digits), rgb()/rgba() with commas or spaces, and the
  three keywords an email realistically carries. Anything else is null and
  is left alone by the simulation.
*/
export function parseCssColor(value: string | null | undefined): RgbaColor | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  if (trimmed in NAMED_COLORS) {
    return { ...NAMED_COLORS[trimmed] };
  }
  const hexMatch = HEX_PATTERN.exec(trimmed);
  if (hexMatch !== null) {
    return parseHex(hexMatch[1]);
  }
  const rgbMatch = RGB_PATTERN.exec(trimmed);
  if (rgbMatch !== null) {
    return parseRgbArguments(rgbMatch[1]);
  }
  return null;
}

function parseHex(digits: string): RgbaColor | null {
  const expanded =
    digits.length === 3 || digits.length === 4
      ? digits
          .split("")
          .map((digit) => digit + digit)
          .join("")
      : digits;
  if (expanded.length !== 6 && expanded.length !== 8) {
    return null;
  }
  const channel = (index: number) => Number.parseInt(expanded.slice(index, index + 2), 16);
  return {
    r: channel(0),
    g: channel(2),
    b: channel(4),
    a: expanded.length === 8 ? channel(6) / 255 : 1,
  };
}

function parseRgbArguments(argumentText: string): RgbaColor | null {
  const parts = argumentText
    .replace("/", " ")
    .split(/[\s,]+/)
    .filter((part) => part.length > 0);
  if (parts.length < 3) {
    return null;
  }
  const channels = parts.slice(0, 3).map((part) =>
    part.endsWith("%") ? (Number.parseFloat(part) / 100) * 255 : Number.parseFloat(part),
  );
  const alphaPart = parts[3];
  const alpha =
    alphaPart === undefined
      ? 1
      : alphaPart.endsWith("%")
        ? Number.parseFloat(alphaPart) / 100
        : Number.parseFloat(alphaPart);
  if ([...channels, alpha].some((channel) => Number.isNaN(channel))) {
    return null;
  }
  return { r: channels[0], g: channels[1], b: channels[2], a: alpha };
}

export function formatCssColor(color: RgbaColor): string {
  const r = Math.round(color.r);
  const g = Math.round(color.g);
  const b = Math.round(color.b);
  return color.a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${color.a})`;
}

function toLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function fromLinear(value: number): number {
  const encoded = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  return encoded * 255;
}

function rgbToOklch(color: RgbaColor): OklchColor {
  const r = toLinear(color.r);
  const g = toLinear(color.g);
  const b = toLinear(color.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bAxis = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: lightness, c: Math.hypot(a, bAxis), h: Math.atan2(bAxis, a) };
}

function oklchToLinearRgb({ l: lightness, c, h }: OklchColor): [number, number, number] {
  const a = c * Math.cos(h);
  const bAxis = c * Math.sin(h);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * bAxis) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * bAxis) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * bAxis) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/*
  Converts back to sRGB, shedding chroma until the colour fits the gamut.
  Darkened pastels would otherwise clip into a different hue.
*/
function oklchToRgb(color: OklchColor, alpha: number): RgbaColor {
  let chroma = color.c;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const linear = oklchToLinearRgb({ ...color, c: chroma });
    const isInGamut = linear.every((channel) => channel >= -0.0005 && channel <= 1.0005);
    if (isInGamut) {
      const [r, g, b] = linear.map((channel) =>
        Math.min(255, Math.max(0, fromLinear(Math.min(1, Math.max(0, channel))))),
      );
      return { r, g, b, a: alpha };
    }
    chroma *= 0.85;
  }
  const [r, g, b] = oklchToLinearRgb({ ...color, c: 0 }).map((channel) =>
    Math.min(255, Math.max(0, fromLinear(Math.min(1, Math.max(0, channel))))),
  );
  return { r, g, b, a: alpha };
}

/*
  A blend of two opaque colours, 0 (from) to 1 (to). Mixing in OKLab keeps
  the middle vivid where an sRGB mix turns grey.
*/
export function mixInOklab({ from, to, amount }: { from: RgbaColor; to: RgbaColor; amount: number }): RgbaColor {
  const start = rgbToOklch(from);
  const end = rgbToOklch(to);
  const mix = (first: number, second: number) => first + (second - first) * amount;
  const a = mix(start.c * Math.cos(start.h), end.c * Math.cos(end.h));
  const b = mix(start.c * Math.sin(start.h), end.c * Math.sin(end.h));
  return oklchToRgb({ l: mix(start.l, end.l), c: Math.hypot(a, b), h: Math.atan2(b, a) }, 1);
}

/*
  Perceptual lightness, 0 (black) to 1 (white).
*/
export function getPerceptualLightness(color: RgbaColor): number {
  return rgbToOklch(color).l;
}

/*
  Flips lightness around the middle and squeezes the result into
  [floor, ceiling]. White lands on the floor, black on the ceiling, and the
  hue is kept. Chroma is eased off at the dark end the way clients mute
  darkened panels.
*/
export function invertLightness({
  color,
  floor,
  ceiling,
}: {
  color: RgbaColor;
  floor: number;
  ceiling: number;
}): RgbaColor {
  const oklch = rgbToOklch(color);
  const flipped = 1 - oklch.l;
  const lightness = floor + flipped * (ceiling - floor);
  const chroma = oklch.c * (lightness < 0.4 ? 0.75 : 1);
  return oklchToRgb({ l: lightness, c: chroma, h: oklch.h }, color.a);
}

/*
  WCAG relative luminance contrast, used to decide whether text still reads
  on its new background.
*/
export function getContrastRatio(first: RgbaColor, second: RgbaColor): number {
  const luminance = (color: RgbaColor) =>
    0.2126 * toLinear(color.r) + 0.7152 * toLinear(color.g) + 0.0722 * toLinear(color.b);
  const [lighter, darker] = [luminance(first), luminance(second)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}
