import type { ComposeNodeData } from "./model";

/*
  Where Compose puts the logo and how big it draws the headline. Shared by
  the server (sharp renders the final image) and the browser (the live
  preview), so what you see while dragging is what Apply makes.
*/

export type ComposeLogoCorner = Exclude<NonNullable<ComposeNodeData["logoCorner"]>, "none">;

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
  const isRight = corner === "top-right" || corner === "bottom-right";
  const isBottom = corner === "bottom-left" || corner === "bottom-right";
  const left = isRight ? canvas.width - marginX - width : marginX;
  const top = isBottom ? canvas.height - marginY - height : marginY;
  return {
    left: Math.max(0, Math.min(canvas.width - width, left)),
    top: Math.max(0, Math.min(canvas.height - height, top)),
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
