import {
  COMPOSE_LINE_HEIGHT,
  COMPOSE_TEXT_WIDTH,
  type ComposeAnchor,
  type ComposeNodeData,
} from "./model";

/*
  Where Compose puts the logo and how big it draws the headline. Shared by
  the server (sharp renders the final image) and the browser (the live
  preview), so what you see while dragging is what Apply makes.
*/

export type ComposeLogoCorner = ComposeAnchor;

export function splitAnchor(anchor: ComposeAnchor): {
  row: "top" | "middle" | "bottom";
  column: "left" | "center" | "right";
} {
  if (anchor === "center") {
    return { row: "middle", column: "center" };
  }
  const [row, column] = anchor.split("-") as ["top" | "middle" | "bottom", "left" | "center" | "right"];
  return { row, column };
}

export function composeMargin(canvas: { width: number; height: number }): number {
  return Math.round(Math.min(canvas.width, canvas.height) * 0.06);
}

export function placeComposeLogo({
  canvas,
  logo,
  corner,
  size,
  offsetX,
  offsetY,
}: {
  canvas: { width: number; height: number };
  logo: { width: number; height: number };
  corner: ComposeLogoCorner;
  /*
    Percent of the image's width. Left out, the logo keeps its old fit: at
    most a fifth of the width and an eighth of the height, never enlarged.
  */
  size?: number;
  /*
    Percents of the shorter side, in from the corner. Left out, both are
    the standard margin.
  */
  offsetX?: number;
  offsetY?: number;
}): { left: number; top: number; width: number; height: number } {
  const shorter = Math.min(canvas.width, canvas.height);
  const marginX = offsetX === undefined ? composeMargin(canvas) : Math.round((shorter * offsetX) / 100);
  const marginY = offsetY === undefined ? composeMargin(canvas) : Math.round((shorter * offsetY) / 100);
  const scale =
    size === undefined
      ? Math.min((canvas.width * 0.2) / logo.width, (canvas.height * 0.125) / logo.height, 1)
      : Math.min((canvas.width * size) / 100 / logo.width, (canvas.height * 0.6) / logo.height);
  const width = Math.max(1, Math.min(canvas.width, Math.round(logo.width * scale)));
  const height = Math.max(1, Math.min(canvas.height, Math.round(logo.height * scale)));
  const { row, column } = splitAnchor(corner);
  const left =
    column === "left" ? marginX : column === "right" ? canvas.width - marginX - width : (canvas.width - width) / 2;
  const top = row === "top" ? marginY : row === "bottom" ? canvas.height - marginY - height : (canvas.height - height) / 2;
  return {
    left: Math.round(Math.max(0, Math.min(canvas.width - width, left))),
    top: Math.round(Math.max(0, Math.min(canvas.height - height, top))),
    width,
    height,
  };
}

/*
  The headline's font size in pixels of the full-size image.
*/
export function composeFontSize(canvas: { width: number; height: number }): number {
  return Math.round(Math.min(canvas.width * 0.055, canvas.height * 0.11));
}

/*
  The line of copy is capped so it fits on two or three lines.
*/
export const MAX_COMPOSE_TEXT_LENGTH = 120;

export function trimComposeText(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= MAX_COMPOSE_TEXT_LENGTH ? flat : `${flat.slice(0, MAX_COMPOSE_TEXT_LENGTH - 1).trimEnd()}…`;
}

/*
  Text color for Compose. "brand" is the kit's primary color, or white
  when the kit has none.
*/
export function resolveComposeTextColor({
  textColor = "white",
  brandColors,
}: {
  textColor?: ComposeNodeData["textColor"];
  brandColors: { hex: string; category?: string }[];
}): string {
  if (textColor === "black") {
    return "#111111";
  }
  if (textColor === "brand") {
    const primary = brandColors.find((color) => color.category === "primary") ?? brandColors[0];
    if (primary !== undefined && /^#[0-9a-f]{6}$/i.test(primary.hex)) {
      return primary.hex;
    }
  }
  return "#ffffff";
}

/*
  Light text gets a dark scrim behind it and dark text a light one, so the
  line stays readable on any picture.
*/
export function isLightColor(hex: string): boolean {
  const value = Number.parseInt(hex.slice(1), 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 150;
}

function hexToRgb(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `${(value >> 16) & 255},${(value >> 8) & 255},${value & 255}`;
}

function brandPrimary(brandColors: { hex: string; category?: string }[]): string | null {
  const primary = brandColors.find((color) => color.category === "primary") ?? brandColors[0];
  return primary !== undefined && /^#[0-9a-f]{6}$/i.test(primary.hex) ? primary.hex : null;
}

/*
  Older flows only set textPosition. It maps to the middle of that row.
*/
export function resolveTextAnchor(data: Pick<ComposeNodeData, "textAnchor" | "textPosition">): ComposeAnchor {
  if (data.textAnchor !== undefined) {
    return data.textAnchor;
  }
  const position = data.textPosition ?? "bottom";
  return position === "top" ? "top-center" : position === "center" ? "center" : "bottom-center";
}

export type ComposeTextLayout = {
  row: "top" | "middle" | "bottom";
  column: "left" | "center" | "right";
  align: "left" | "center" | "right";
  paddingX: number;
  paddingY: number;
  boxWidth: number;
  fontSize: number;
  lineHeight: number;
  color: string;
  font: "sans" | "serif" | "display";
  weight: 400 | 700;
  /*
    A CSS background for the layer between the picture and the text, or
    null for none.
  */
  overlay: string | null;
};

/*
  Everything both renderers need to draw the headline: where its box sits,
  how wide it is, the type and the overlay behind it. All sizes are pixels
  of the full-size image.
*/
export function layoutComposeText({
  canvas,
  data,
  brandColors,
}: {
  canvas: { width: number; height: number };
  data: ComposeNodeData;
  brandColors: { hex: string; category?: string }[];
}): ComposeTextLayout {
  const anchor = resolveTextAnchor(data);
  const { row, column } = splitAnchor(anchor);
  const shorter = Math.min(canvas.width, canvas.height);
  const margin = composeMargin(canvas);
  const paddingX = data.textOffsetX === undefined ? margin : Math.round((shorter * data.textOffsetX) / 100);
  const paddingY = data.textOffsetY === undefined ? margin : Math.round((shorter * data.textOffsetY) / 100);
  const innerWidth = Math.max(1, canvas.width - paddingX * 2);
  const boxWidth = Math.max(1, Math.round((innerWidth * (data.textWidth ?? COMPOSE_TEXT_WIDTH.default)) / 100));
  const fontSize =
    data.textSize === undefined ? composeFontSize(canvas) : Math.max(1, Math.round((canvas.width * data.textSize) / 100));
  const color = resolveComposeTextColor({ textColor: data.textColor, brandColors });
  const overlayKind = data.overlay ?? (row === "middle" ? "tint" : "gradient");
  const strength = (data.overlayStrength ?? (overlayKind === "tint" ? 35 : 60)) / 100;
  const overlayColorChoice = data.overlayColor ?? "auto";
  const overlayRgb =
    overlayColorChoice === "black"
      ? "0,0,0"
      : overlayColorChoice === "white"
        ? "255,255,255"
        : overlayColorChoice === "brand" && brandPrimary(brandColors) !== null
          ? hexToRgb(brandPrimary(brandColors) as string)
          : isLightColor(color)
            ? "0,0,0"
            : "255,255,255";
  const overlay =
    overlayKind === "none" || strength === 0
      ? null
      : overlayKind === "tint"
        ? `rgba(${overlayRgb},${strength})`
        : row === "middle"
          ? `linear-gradient(to right, rgba(${overlayRgb},${column === "right" ? 0 : strength}), rgba(${overlayRgb},${column === "right" ? strength : 0}))`
          : `linear-gradient(to ${row === "top" ? "bottom" : "top"}, rgba(${overlayRgb},${strength}) 0%, rgba(${overlayRgb},0) 65%)`;
  return {
    row,
    column,
    align: data.textAlign ?? (column === "center" ? "center" : column),
    paddingX,
    paddingY,
    boxWidth,
    fontSize,
    lineHeight: data.lineHeight ?? COMPOSE_LINE_HEIGHT.default,
    color,
    font: data.textFont ?? "sans",
    weight: data.textWeight === "bold" ? 700 : 400,
    overlay,
  };
}
