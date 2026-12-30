import { parse, type Font } from "opentype.js";

/*
  Words as outlines. The same font file is parsed in the browser and on the
  server, so a line breaks at the same word and lands on the same pixel in
  the editor and in the baked picture, whatever fonts the machine has.
*/

export interface GraphicFontFace {
  measure: (input: { text: string; size: number; tracking: number }) => number;
  /*
    SVG path data for one run with its baseline at y and its origin at x.
  */
  draw: (input: { text: string; x: number; y: number; size: number; tracking: number }) => string;
  /*
    Empty space before the first letter's ink.
  */
  getLeadingSpace: (text: string, size: number) => number;
  /*
    Empty space after the last letter's ink.
  */
  getTrailingSpace: (text: string, size: number) => number;
  capHeight: number;
  canDraw: (text: string) => boolean;
}

const FALLBACK_CAP_HEIGHT = 0.7;

export function createGraphicFontFace(data: ArrayBuffer): GraphicFontFace {
  return fromFont(parse(data));
}

function fromFont(font: Font): GraphicFontFace {
  const unitsPerEm = font.unitsPerEm;

  function layOut({ text, size, tracking }: { text: string; size: number; tracking: number }) {
    const glyphs = font.stringToGlyphs(text);
    const scale = size / unitsPerEm;
    let x = 0;
    const placed = glyphs.map((glyph, index) => {
      const at = x;
      const next = glyphs[index + 1];
      const kerning = next === undefined ? 0 : font.getKerningValue(glyph, next);
      x += ((glyph.advanceWidth ?? 0) + kerning) * scale + (next === undefined ? 0 : tracking * size);
      return { glyph, x: at };
    });
    return { placed, width: x };
  }

  function getLeadingSpace(text: string, size: number): number {
    const glyph = font.stringToGlyphs(text.trimStart())[0];
    if (glyph === undefined) {
      return 0;
    }
    return (glyph.getBoundingBox().x1 * size) / unitsPerEm;
  }

  function getTrailingSpace(text: string, size: number): number {
    const glyph = font.stringToGlyphs(text.trimEnd()).at(-1);
    if (glyph === undefined) {
      return 0;
    }
    return (((glyph.advanceWidth ?? 0) - glyph.getBoundingBox().x2) * size) / unitsPerEm;
  }

  const os2 = font.tables.os2 as { sCapHeight?: number } | undefined;
  const capHeight = os2?.sCapHeight !== undefined && os2.sCapHeight > 0 ? os2.sCapHeight / unitsPerEm : FALLBACK_CAP_HEIGHT;

  return {
    capHeight,
    getLeadingSpace,
    getTrailingSpace,
    measure: (input) => layOut(input).width,
    draw: ({ text, x, y, size, tracking }) =>
      layOut({ text, size, tracking })
        .placed.map(({ glyph, x: offset }) => glyph.getPath(x + offset, y, size).toPathData(2))
        .filter((data) => data !== "")
        .join(""),
    canDraw: (text) => [...text.replace(/\s/g, "")].every((character) => font.charToGlyphIndex(character) !== 0),
  };
}
