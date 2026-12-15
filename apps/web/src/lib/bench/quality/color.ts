/*
  Colour parsing and WCAG contrast, for the colours Flock writes inline:
  #rgb, #rrggbb, rgb(), rgba() and a few names.
*/

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Readonly<Record<string, string>> = {
  white: "#ffffff",
  black: "#000000",
  red: "#ff0000",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  navy: "#000080",
  blue: "#0000ff",
  green: "#008000",
  yellow: "#ffff00",
  orange: "#ffa500",
};

export function parseColor(value: string | undefined): Rgba | null {
  if (value === undefined) return null;
  const text = value.trim().toLowerCase();
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const hex = NAMED[text] ?? text;
  const hexMatch = /^#([0-9a-f]{3,8})$/.exec(hex);
  if (hexMatch?.[1] !== undefined) {
    let digits = hexMatch[1];
    if (digits.length === 3 || digits.length === 4)
      digits = [...digits].map((digit) => digit + digit).join("");
    if (digits.length !== 6 && digits.length !== 8) return null;
    return {
      r: Number.parseInt(digits.slice(0, 2), 16),
      g: Number.parseInt(digits.slice(2, 4), 16),
      b: Number.parseInt(digits.slice(4, 6), 16),
      a:
        digits.length === 8 ? Number.parseInt(digits.slice(6, 8), 16) / 255 : 1,
    };
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(text);
  if (fn?.[1] !== undefined) {
    const parts = fn[1].split(/[\s,/]+/).filter((part) => part.length > 0);
    const channels = parts
      .slice(0, 3)
      .map((part) =>
        part.endsWith("%")
          ? (Number.parseFloat(part) / 100) * 255
          : Number.parseFloat(part),
      );
    if (
      channels.length < 3 ||
      channels.some((channel) => Number.isNaN(channel))
    )
      return null;
    const alphaPart = parts[3];
    let a = 1;
    if (alphaPart !== undefined)
      a = alphaPart.endsWith("%")
        ? Number.parseFloat(alphaPart) / 100
        : Number.parseFloat(alphaPart);
    if (Number.isNaN(a)) return null;
    return { r: channels[0] ?? 0, g: channels[1] ?? 0, b: channels[2] ?? 0, a };
  }
  return null;
}

/*
  `top` painted over an opaque `bottom`.
*/
export function compositeOver(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a;
  return {
    r: top.r * a + bottom.r * (1 - a),
    g: top.g * a + bottom.g * (1 - a),
    b: top.b * a + bottom.b * (1 - a),
    a: 1,
  };
}

function channelLuminance(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance({ r, g, b }: Rgba): number {
  return (
    0.2126 * channelLuminance(r) +
    0.7152 * channelLuminance(g) +
    0.0722 * channelLuminance(b)
  );
}

export function contrastRatio(foreground: Rgba, background: Rgba): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

export function toHex({ r, g, b }: Rgba): string {
  return `#${[r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
}
