import { describe, expect, it } from "vitest";
import { DISPLAY_HEADLINE_FONT_SIZE, displayHeadlineLeaf } from "./build-helpers";
import {
  DISPLAY_HEADLINE_FLOOR_FONT_SIZE,
  DISPLAY_HEADLINE_GLYPH_WIDTH,
  estimateHeadlineLineCount,
  fitDisplayHeadlineFontSize,
} from "./headline-fit";

/*
  The measure most display headlines sit in: the 600px column less 48px of
  padding each side.
*/
const MEASURE = 504;

describe("estimateHeadlineLineCount", () => {
  it("wraps by whole words, so a word that would straddle the edge starts a new line", () => {
    /*
      "aaaa bbbb" is 9 glyphs wide; one pixel less and "bbbb" moves down.
    */
    const oneLineWidth = 9 * 50 * DISPLAY_HEADLINE_GLYPH_WIDTH;
    expect(estimateHeadlineLineCount({ text: "aaaa bbbb", fontSize: 50, measure: oneLineWidth })).toBe(1);
    expect(estimateHeadlineLineCount({ text: "aaaa bbbb", fontSize: 50, measure: oneLineWidth - 1 })).toBe(2);
  });
});

describe("fitDisplayHeadlineFontSize", () => {
  it("keeps the requested display size for a short headline", () => {
    expect(fitDisplayHeadlineFontSize({ text: "The Season Sale", maxFontSize: 64, measure: 536 })).toBe(64);
    expect(fitDisplayHeadlineFontSize({ text: "Made for the long way round", maxFontSize: 52, measure: MEASURE })).toBe(52);
  });

  it("steps a long headline down until it holds three lines", () => {
    const text = "The making of Lightweight Synchilla® Snap-T® Pullover";
    const fontSize = fitDisplayHeadlineFontSize({ text, maxFontSize: 48, measure: MEASURE });
    expect(fontSize).toBeLessThan(48);
    expect(estimateHeadlineLineCount({ text, fontSize, measure: MEASURE })).toBeLessThanOrEqual(3);
  });

  it("steps down only as far as it needs to", () => {
    /*
      Too long for 64px in three lines, short enough for 52px.
    */
    const text = "Everything you need for the coldest days ahead";
    expect(estimateHeadlineLineCount({ text, fontSize: 64, measure: 536 })).toBeGreaterThan(3);
    expect(fitDisplayHeadlineFontSize({ text, maxFontSize: 64, measure: 536 })).toBe(52);
  });

  it("honours a tighter line budget", () => {
    const text = "Give them what they really want this year";
    const fontSize = fitDisplayHeadlineFontSize({ text, maxFontSize: 64, measure: MEASURE, maxLines: 2 });
    expect(estimateHeadlineLineCount({ text, fontSize, measure: MEASURE })).toBeLessThanOrEqual(2);
    expect(fitDisplayHeadlineFontSize({ text, maxFontSize: 64, measure: MEASURE, maxLines: 3 })).toBeGreaterThan(fontSize);
  });

  it("never steps a long headline below the floor", () => {
    const text =
      "A very long headline that goes on and on about every single feature of the product and then some more besides";
    expect(fitDisplayHeadlineFontSize({ text, maxFontSize: 64, measure: MEASURE })).toBe(DISPLAY_HEADLINE_FLOOR_FONT_SIZE);
  });

  it("sizes a single very long word to fit the column whole", () => {
    const word = "Pneumonoultramicroscopicsilicovolcanoconiosis";
    const fontSize = fitDisplayHeadlineFontSize({ text: word, maxFontSize: 64, measure: MEASURE });
    expect(Array.from(word).length * fontSize * DISPLAY_HEADLINE_GLYPH_WIDTH).toBeLessThanOrEqual(MEASURE);
    expect(estimateHeadlineLineCount({ text: word, fontSize, measure: MEASURE })).toBe(1);
  });

  it("shrinks for a long word even when the line budget alone would allow the full size", () => {
    /*
      Two lines either way, but "Supercalifragilistic" is wider than the
      column at 64px.
    */
    const text = "Supercalifragilistic sale";
    const fontSize = fitDisplayHeadlineFontSize({ text, maxFontSize: 64, measure: MEASURE });
    expect(fontSize).toBeLessThan(64);
    expect("Supercalifragilistic".length * fontSize * DISPLAY_HEADLINE_GLYPH_WIDTH).toBeLessThanOrEqual(MEASURE);
  });
});

describe("displayHeadlineLeaf", () => {
  function fontSizeOf(leaf: ReturnType<typeof displayHeadlineLeaf>): string | undefined {
    if (leaf.kind !== "text") {
      return undefined;
    }
    const inline = leaf.text.content[0]?.content?.[0];
    if (inline?.type !== "text") {
      return undefined;
    }
    const mark = inline.marks?.find((candidate) => candidate.type === "textStyle");
    return mark?.type === "textStyle" ? mark.attrs.fontSize : undefined;
  }

  it("sets a short headline at the full display size", () => {
    expect(fontSizeOf(displayHeadlineLeaf({ content: "Made for the long way round" }))).toBe(
      `${DISPLAY_HEADLINE_FONT_SIZE}px`,
    );
  });

  it("fits a long scraped product name instead of letting it run to four lines", () => {
    const leaf = displayHeadlineLeaf({ content: "The making of Lightweight Synchilla® Snap-T® Pullover" });
    expect(fontSizeOf(leaf)).not.toBe(`${DISPLAY_HEADLINE_FONT_SIZE}px`);
  });
});
