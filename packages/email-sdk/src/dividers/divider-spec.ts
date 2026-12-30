import { z } from "zod";

/*
  Shaped section dividers: a picture of the seam between two colored
  sections (a slant, a curve, waves or a zigzag) that sits in its own
  zero-padding section between them. Email clients cannot draw shapes
  reliably (SVG is stripped by the biggest inbox, clip-path and gradients
  are patchy), so the shape ships as a PNG. The spec below is the whole
  description of that PNG: the same spec always maps to the same URL and
  the same bytes, which is what lets the CDN cache every divider forever.

  The spec rides on the image block (`properties.divider`) so the editor
  can reopen the divider editor and the renderer can derive the image URL
  from it instead of trusting a hand-written src.
*/

export const DIVIDER_SHAPES = ["straight", "slant", "curve", "wave", "zigzag"] as const;

export type DividerShape = (typeof DIVIDER_SHAPES)[number];

export const DIVIDER_DIRECTIONS = ["down", "up"] as const;

export type DividerDirection = (typeof DIVIDER_DIRECTIONS)[number];

/*
  Depth is the divider's height in email pixels (at the 600px column). A
  slant's angle is atan(depth / width), so 4 to 120 spans roughly 0.4 to 11
  degrees across a 600px email.
*/
export const DIVIDER_DEPTH_RANGE = { min: 4, max: 120 } as const;

/*
  How many waves or teeth run across the width (wave and zigzag only).
*/
export const DIVIDER_COUNT_RANGE = { min: 1, max: 30 } as const;

/*
  An optional accent stroke drawn along the edge.
*/
export const DIVIDER_LINE_WIDTH_RANGE = { min: 0, max: 12 } as const;

/*
  The width every divider is drawn for. The PNG is twice this for retina
  screens; the email shows it at the content width.
*/
export const DIVIDER_BASE_WIDTH = 600;
export const DIVIDER_PIXEL_RATIO = 2;

/*
  How full a curve is, in percent. 0 (or unset) is the soft arc every curve
  started as; higher values are a wider slice of an ellipse, up to a true
  half-ellipse dome at 100.
*/
export const DIVIDER_ROUNDNESS_RANGE = { min: 0, max: 100 } as const;

/*
  The side whose section is a photo the edge cuts into. That side of the
  picture is see-through and the divider is drawn on top of the photo.
*/
export const DIVIDER_CUTS_INTO = ["above", "below"] as const;

export type DividerCutsInto = (typeof DIVIDER_CUTS_INTO)[number];

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/;

const dividerHexColorSchema = z
  .string()
  .regex(HEX_COLOR_PATTERN)
  .describe('A six-digit lowercase hex color, such as "#c8102e".');

export const dividerSpecSchema = z
  .strictObject({
    shape: z
      .enum(DIVIDER_SHAPES)
      .describe(
        '"slant" (a straight diagonal edge), "curve" (one smooth arc), "wave" (repeating waves), "zigzag" (repeating teeth) or "straight" (a flat seam, useful with a line).',
      ),
    direction: z
      .enum(DIVIDER_DIRECTIONS)
      .describe(
        '"down": a slant falls from left to right and a curve bulges down into the section below. "up" mirrors it. Keep one direction across an email.',
      ),
    depth: z
      .number()
      .int()
      .min(DIVIDER_DEPTH_RANGE.min)
      .max(DIVIDER_DEPTH_RANGE.max)
      .describe("Height of the divider in pixels at a 600px email. A slant of 40 is about a 4 degree angle."),
    count: z
      .number()
      .int()
      .min(DIVIDER_COUNT_RANGE.min)
      .max(DIVIDER_COUNT_RANGE.max)
      .describe("How many waves or teeth run across the email (wave and zigzag only)."),
    topColor: dividerHexColorSchema.describe("The color above the edge: the section above's background."),
    bottomColor: dividerHexColorSchema.describe("The color below the edge: the section below's background."),
    lineColor: dividerHexColorSchema.optional().describe("Color of an accent line along the edge. Omit for no line."),
    lineWidth: z
      .number()
      .int()
      .min(DIVIDER_LINE_WIDTH_RANGE.min)
      .max(DIVIDER_LINE_WIDTH_RANGE.max)
      .optional()
      .describe("Width of the accent line in pixels. Omit or 0 for no line."),
    roundness: z
      .number()
      .int()
      .min(DIVIDER_ROUNDNESS_RANGE.min)
      .max(DIVIDER_ROUNDNESS_RANGE.max)
      .optional()
      .describe("How full a curve is, 0 (soft arc) to 100 (half-ellipse dome). Curve only. Omit for the soft arc."),
    cutsInto: z
      .enum(DIVIDER_CUTS_INTO)
      .optional()
      .describe(
        'The neighbor whose background photo the edge cuts into: "above" or "below". That side is see-through and drawn over the photo, so the photo itself ends in the shape. Omit when both neighbors are flat colors.',
      ),
  })
  .describe(
    "Written by the section divider editor and the addSectionDivider action: the shape this image draws between two sections. The renderer derives the image from it, so leave src alone.",
  );

export type DividerSpec = z.infer<typeof dividerSpecSchema>;

export const DEFAULT_DIVIDER_SPEC: DividerSpec = {
  shape: "slant",
  direction: "down",
  depth: 40,
  count: 6,
  topColor: "#111827",
  bottomColor: "#ffffff",
};

/*
  The depth each shape starts at when it is picked without one: deep enough
  to read as a shape, shallow enough not to eat the email.
*/
export const DEFAULT_DIVIDER_DEPTH_BY_SHAPE: Readonly<Record<DividerShape, number>> = {
  straight: 8,
  slant: 40,
  curve: 36,
  wave: 24,
  zigzag: 16,
};

export const DEFAULT_DIVIDER_COUNT_BY_SHAPE: Readonly<Record<DividerShape, number>> = {
  straight: 1,
  slant: 1,
  curve: 1,
  wave: 4,
  zigzag: 20,
};

/*
  Any CSS-ish hex ("#ABC", "#aabbcc", "aabbcc") → "#aabbcc", or null when it
  is not a hex color at all (named colors, rgb(), transparent).
*/
export function normalizeHexColor(color: string | undefined): string | null {
  if (color === undefined) {
    return null;
  }
  const trimmed = color.trim().toLowerCase().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/.test(trimmed)) {
    return `#${trimmed
      .split("")
      .map((digit) => digit + digit)
      .join("")}`;
  }
  if (/^[0-9a-f]{6}$/.test(trimmed)) {
    return `#${trimmed}`;
  }
  if (/^[0-9a-f]{8}$/.test(trimmed)) {
    return `#${trimmed.slice(0, 6)}`;
  }
  return null;
}

/*
  The slant's angle in whole tenths of a degree, for the editor's angle
  readout and slider.
*/
export function getDividerAngleDegrees(depth: number): number {
  return Math.round((Math.atan(depth / DIVIDER_BASE_WIDTH) * 180) / Math.PI * 10) / 10;
}

export function getDividerDepthForAngle(angleDegrees: number): number {
  const depth = Math.round(Math.tan((angleDegrees * Math.PI) / 180) * DIVIDER_BASE_WIDTH);
  return Math.min(DIVIDER_DEPTH_RANGE.max, Math.max(DIVIDER_DEPTH_RANGE.min, depth));
}

/*
  The divider's height in email pixels: its depth, plus room for half the
  accent line above and below so the stroke is never clipped.
*/
export function getDividerHeight(spec: DividerSpec): number {
  return spec.depth + getEffectiveLineWidth(spec);
}

export function getEffectiveLineWidth(spec: DividerSpec): number {
  return spec.lineColor === undefined ? 0 : (spec.lineWidth ?? 0);
}

/*
  Roundness only shapes a curve; every other shape ignores it.
*/
export function getEffectiveRoundness(spec: DividerSpec): number {
  return spec.shape === "curve" ? (spec.roundness ?? 0) : 0;
}

/*
  What shows on the cut side when there is no photo to cut into (the photo
  was removed, or a client blocks it): that side's own color.
*/
export function getDividerFallbackColor(spec: DividerSpec): string {
  return spec.cutsInto === "above" ? spec.topColor : spec.bottomColor;
}

/*
  ---------------------------------------------------------------------------
  URL encoding
  ---------------------------------------------------------------------------

  /d/v1/<shape>-<direction>-<depth>-<count>-<top>-<bottom>[-<line>-<lineWidth>][-r<roundness>].png

  A side that cuts into a photo is spelled "clear" in place of its color.

  Readable on purpose (a person looking at the email's HTML can tell what
  the image is), strict on purpose (one spec has exactly one spelling, so
  the CDN never caches the same picture twice).
*/

export const DIVIDER_IMAGE_PATH_PREFIX = "/d/v1/";

/*
  Where dividers in saved, exported and sent emails point. A sent email has
  to work wherever it is opened, so this is always the production site; the
  editor canvas swaps in its own origin for live previews.
*/
export const DIVIDER_IMAGE_ORIGIN = "https://flockto.email";

const CLEAR_SIDE = "clear";

/*
  A clear side has no color in the file name; the picture never shows this.
*/
const CLEAR_SIDE_PLACEHOLDER = "#000000";

export function encodeDividerFileName(spec: DividerSpec): string {
  const lineWidth = getEffectiveLineWidth(spec);
  const roundness = getEffectiveRoundness(spec);
  const parts = [
    spec.shape,
    spec.direction,
    String(spec.depth),
    String(spec.count),
    spec.cutsInto === "above" ? CLEAR_SIDE : spec.topColor.slice(1),
    spec.cutsInto === "below" ? CLEAR_SIDE : spec.bottomColor.slice(1),
    ...(lineWidth > 0 && spec.lineColor !== undefined ? [spec.lineColor.slice(1), String(lineWidth)] : []),
    ...(roundness > 0 ? [`r${roundness}`] : []),
  ];
  return `${parts.join("-")}.png`;
}

const FILE_NAME_PATTERN =
  /^([a-z]+)-(down|up)-(\d{1,3})-(\d{1,2})-([0-9a-f]{6}|clear)-([0-9a-f]{6}|clear)(?:-([0-9a-f]{6})-(\d{1,2}))?(?:-r(\d{1,3}))?\.png$/;

/*
  The inverse of encodeDividerFileName. Returns null for anything that is
  not exactly a canonical spelling, including a valid spec spelled another
  way (so every picture has one URL).
*/
export function decodeDividerFileName(fileName: string): DividerSpec | null {
  const match = FILE_NAME_PATTERN.exec(fileName);
  if (match === null) {
    return null;
  }
  const [, shape, direction, depth, count, top, bottom, line, lineWidth, roundness] = match;
  const candidate = {
    shape,
    direction,
    depth: Number(depth),
    count: Number(count),
    topColor: top === CLEAR_SIDE ? CLEAR_SIDE_PLACEHOLDER : `#${top}`,
    bottomColor: bottom === CLEAR_SIDE ? CLEAR_SIDE_PLACEHOLDER : `#${bottom}`,
    ...(top === CLEAR_SIDE ? { cutsInto: "above" } : bottom === CLEAR_SIDE ? { cutsInto: "below" } : {}),
    ...(line === undefined ? {} : { lineColor: `#${line}`, lineWidth: Number(lineWidth) }),
    ...(roundness === undefined ? {} : { roundness: Number(roundness) }),
  };
  const parsed = dividerSpecSchema.safeParse(candidate);
  if (!parsed.success) {
    return null;
  }
  return encodeDividerFileName(parsed.data) === fileName ? parsed.data : null;
}

export function buildDividerImageUrl(spec: DividerSpec, origin: string = DIVIDER_IMAGE_ORIGIN): string {
  return `${origin.replace(/\/+$/, "")}${DIVIDER_IMAGE_PATH_PREFIX}${encodeDividerFileName(spec)}`;
}

const SHAPE_LABELS: Readonly<Record<DividerShape, string>> = {
  straight: "Straight",
  slant: "Slant",
  curve: "Curve",
  wave: "Wave",
  zigzag: "Zigzag",
};

/*
  A short human name, e.g. "Slant divider, 3.8°" or "Wave divider, 4 waves".
*/
export function describeDivider(spec: DividerSpec): string {
  const label = `${SHAPE_LABELS[spec.shape]} divider`;
  switch (spec.shape) {
    case "slant":
      return `${label}, ${getDividerAngleDegrees(spec.depth)}°`;
    case "wave":
      return `${label}, ${spec.count} ${spec.count === 1 ? "wave" : "waves"}`;
    case "zigzag":
      return `${label}, ${spec.count} ${spec.count === 1 ? "tooth" : "teeth"}`;
    default:
      return label;
  }
}
