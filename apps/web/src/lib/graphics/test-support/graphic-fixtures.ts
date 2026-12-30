import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createGraphicFontFace } from "../font-face";
import type { GraphicFonts, GraphicProduct } from "../layout";
import type { GraphicBrand, GraphicLogo } from "../recipe";

const WHOLE = { x: 0, y: 0, width: 1, height: 1 };

/*
  A real font that ships with Next, so widths are the widths a reader sees.
*/
export function loadTestFonts(): GraphicFonts {
  const path = createRequire(import.meta.url).resolve("next/dist/compiled/@vercel/og/Geist-Regular.ttf");
  const bytes = readFileSync(path);
  const face = createGraphicFontFace(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return { headline: face, text: face };
}

export const DARK_LOGO: GraphicLogo = { url: "https://brand.test/logo.png", width: 400, height: 100, crop: WHOLE, color: "#13112b", isOpaque: false };

export function createTestBrand(overrides: Partial<GraphicBrand> = {}): GraphicBrand {
  return {
    name: "Harborlight",
    colors: { brand: "#4f39f6", dark: "#13112b", light: "#f3f1ff", tint: "#c9c1ff", ink: "#13112b", accents: ["#c9c1ff", "#4f39f6"] },
    font: { family: "Geist" },
    logos: [DARK_LOGO],
    ...overrides,
  };
}

export const SCREENSHOT: GraphicProduct = { url: "https://files.test/app.png", width: 1600, height: 1000, isCutout: false, crop: WHOLE };
