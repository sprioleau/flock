import type { ReferenceColorName } from "./scan-references";

/*
  Whether a CSS colour reads as a spoken colour name ("the blue section").
  Accepts the forms the browser hands back from getComputedStyle (rgb() and
  rgba()) and hex. Matching is by hue band, so "blue" covers sky and navy
  alike, with lightness rules for black, white and cream.
*/

export interface Hsl {
  hue: number;
  saturation: number;
  lightness: number;
  alpha: number;
}

export function parseCssColor(value: string | null | undefined): Hsl | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  let red: number;
  let green: number;
  let blue: number;
  let alpha = 1;
  const rgbMatch = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(trimmed);
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(trimmed);
  if (rgbMatch !== null) {
    red = Number(rgbMatch[1]);
    green = Number(rgbMatch[2]);
    blue = Number(rgbMatch[3]);
    if (rgbMatch[4] !== undefined) {
      alpha = rgbMatch[4].endsWith("%") ? Number(rgbMatch[4].slice(0, -1)) / 100 : Number(rgbMatch[4]);
    }
  } else if (hexMatch !== null) {
    const digits =
      hexMatch[1].length === 3
        ? hexMatch[1]
            .split("")
            .map((digit) => digit + digit)
            .join("")
        : hexMatch[1];
    red = parseInt(digits.slice(0, 2), 16);
    green = parseInt(digits.slice(2, 4), 16);
    blue = parseInt(digits.slice(4, 6), 16);
  } else {
    return null;
  }
  const r = red / 255;
  const g = green / 255;
  const b = blue / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  let hue = 0;
  if (delta !== 0) {
    if (max === r) {
      hue = ((g - b) / delta) % 6;
    } else if (max === g) {
      hue = (b - r) / delta + 2;
    } else {
      hue = (r - g) / delta + 4;
    }
    hue *= 60;
    if (hue < 0) {
      hue += 360;
    }
  }
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  return { hue, saturation, lightness, alpha };
}

export function isVisibleColor(value: string | null | undefined): boolean {
  const parsed = parseCssColor(value);
  return parsed !== null && parsed.alpha > 0.05;
}

const HUE_BANDS: Partial<Record<ReferenceColorName, [number, number]>> = {
  red: [345, 12],
  coral: [0, 25],
  orange: [15, 42],
  yellow: [42, 68],
  /*
    Green and teal overlap on purpose: a deep green like #1f6f5c sits at
    166°, and people call it green as often as teal.
  */
  green: [70, 178],
  teal: [158, 195],
  blue: [195, 255],
  navy: [205, 250],
  purple: [255, 290],
  pink: [290, 345],
};

export function colorMatchesName({
  color,
  name,
}: {
  color: string | null | undefined;
  name: ReferenceColorName;
}): boolean {
  const parsed = parseCssColor(color);
  if (parsed === null || parsed.alpha <= 0.05) {
    return false;
  }
  const { hue, saturation, lightness } = parsed;
  if (name === "black" || name === "dark") {
    return lightness < 0.2;
  }
  if (name === "white") {
    return lightness > 0.96;
  }
  if (name === "cream") {
    return lightness > 0.86 && saturation > 0.2 && hue > 25 && hue < 60;
  }
  if (saturation < 0.25 || lightness > 0.96 || lightness < 0.08) {
    return false;
  }
  if (name === "navy" && lightness > 0.4) {
    return false;
  }
  const band = HUE_BANDS[name];
  if (band === undefined) {
    return false;
  }
  const [from, to] = band;
  return from > to ? hue >= from || hue <= to : hue >= from && hue <= to;
}
