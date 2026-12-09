/*
  DISPLAY HEADLINE FIT — a deterministic size for a headline of any length.

  Display headlines are set at 44 to 64px with tight leading. That is right
  for "The Season Sale" and wrong for a scraped product name like "The making
  of Lightweight Synchilla® Snap-T® Pullover", which runs to four lines at
  48px. Nothing downstream sizes type to its copy, so this does: it estimates
  the rendered line count from the character count, the font size and the
  column width, and steps the size down a fixed ladder until the headline
  holds the line budget. No model, no layout engine, same answer every time.

  CALIBRATION. Measured in Chromium against the rendered demo drafts (bold
  Helvetica, -1px tracking, the drafts' real headlines), the average glyph
  ran 0.41 to 0.51 of the font size: low for lowercase prose, high for
  title-cased and capital-heavy copy ("The Season Sale" was the widest).
  The estimate uses 0.52, just above the widest measured, so the error falls
  on the safe side (Arial, the usual fallback, shares Helvetica's metrics);
  a headline it calls three lines renders in three or fewer. A wider factor
  cost real headlines a whole step for nothing: at 0.55 the Patagonia
  journal title fell from 48px to 36px although it holds three lines at 44.

  MOBILE. The renderer has no responsive type: no <style> block, no media
  queries, every size is an inline px value. On a 375px phone the column
  shrinks while the size does not, so a fitted headline wraps to more lines
  there than here. It never overflows: TextBlockView sets word-wrap and
  word-break on every text node, so an unbroken run breaks inside the column
  instead of pushing past it. A mobile override would need a head <style>
  with an @media rule, classes on the display spans and !important to beat
  the inline sizes, and every email carrying it would gain a compatibility
  finding (Outlook desktop and several webmail clients drop @media) that the
  user cannot act on. That is deliberately not done here; the fit is the
  desktop guard, and the step ladder keeps phone wraps to a few lines.
*/

/*
  The ladder a headline steps down: the requested size first, then each
  smaller rung down to the floor.
*/
export const DISPLAY_HEADLINE_SIZE_STEPS = [64, 52, 44, 36, 30] as const;
export const DISPLAY_HEADLINE_FLOOR_FONT_SIZE = 30;
export const DISPLAY_HEADLINE_MAX_LINES = 3;

/*
  Average advance of one bold sans glyph, as a fraction of the font size.
  See CALIBRATION above.
*/
export const DISPLAY_HEADLINE_GLYPH_WIDTH = 0.52;

/*
  The width a display headline gets when the caller does not know better:
  the 600px column less the renderer's default 24px section padding a side.
*/
export const DEFAULT_DISPLAY_HEADLINE_MEASURE = 552;

/*
  Below this a single unbreakable word is left to the renderer's word-break
  rather than shrunk further: smaller than body copy is no longer a headline.
*/
const MIN_WORD_FIT_FONT_SIZE = 16;

function glyphCount(text: string): number {
  return Array.from(text).length;
}

function splitWords(text: string): string[] {
  return text.split(/\s+/).filter((word) => word.length > 0);
}

function longestWordGlyphs(text: string): number {
  return splitWords(text).reduce((longest, word) => Math.max(longest, glyphCount(word)), 0);
}

/*
  Greedy word wrap with every glyph, spaces included, at the average advance.
  A word wider than the measure on its own still takes one line here; the
  fit shrinks the size until no word is.
*/
export function estimateHeadlineLineCount({
  text,
  fontSize,
  measure,
}: {
  text: string;
  fontSize: number;
  measure: number;
}): number {
  const glyphWidth = fontSize * DISPLAY_HEADLINE_GLYPH_WIDTH;
  const words = splitWords(text);
  if (words.length === 0) {
    return 0;
  }
  let lineCount = 1;
  let lineGlyphs = 0;
  for (const word of words) {
    const wordGlyphs = glyphCount(word);
    const candidateGlyphs = lineGlyphs === 0 ? wordGlyphs : lineGlyphs + 1 + wordGlyphs;
    if (lineGlyphs > 0 && candidateGlyphs * glyphWidth > measure) {
      lineCount += 1;
      lineGlyphs = wordGlyphs;
    } else {
      lineGlyphs = candidateGlyphs;
    }
  }
  return lineCount;
}

function hasWordWiderThanMeasure({ text, fontSize, measure }: { text: string; fontSize: number; measure: number }) {
  return longestWordGlyphs(text) * fontSize * DISPLAY_HEADLINE_GLYPH_WIDTH > measure;
}

/*
  The largest size on the ladder, starting at maxFontSize, at which the
  headline holds maxLines and its longest word fits the column whole.

  The floor holds for length: a headline too long for maxLines even at the
  floor is set at the floor and simply runs longer. The one exception is a
  single word wider than the column at the floor, which is shrunk below it
  until it fits, so it never breaks mid-word on desktop.
*/
export function fitDisplayHeadlineFontSize({
  text,
  maxFontSize,
  measure = DEFAULT_DISPLAY_HEADLINE_MEASURE,
  maxLines = DISPLAY_HEADLINE_MAX_LINES,
  minFontSize = DISPLAY_HEADLINE_FLOOR_FONT_SIZE,
}: {
  text: string;
  maxFontSize: number;
  measure?: number;
  maxLines?: number;
  minFontSize?: number;
}): number {
  const candidates = [
    maxFontSize,
    ...DISPLAY_HEADLINE_SIZE_STEPS.filter((step) => step < maxFontSize && step >= minFontSize),
  ];
  for (const fontSize of candidates) {
    const isWithinLines = estimateHeadlineLineCount({ text, fontSize, measure }) <= maxLines;
    if (isWithinLines && !hasWordWiderThanMeasure({ text, fontSize, measure })) {
      return fontSize;
    }
  }
  const floorFontSize = candidates[candidates.length - 1] ?? maxFontSize;
  if (!hasWordWiderThanMeasure({ text, fontSize: floorFontSize, measure })) {
    return floorFontSize;
  }
  const wordFitFontSize = Math.floor(measure / (longestWordGlyphs(text) * DISPLAY_HEADLINE_GLYPH_WIDTH));
  return Math.max(MIN_WORD_FIT_FONT_SIZE, Math.min(floorFontSize, wordFitFontSize));
}
