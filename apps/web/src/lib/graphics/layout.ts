import { getWcagContrastRatio } from "@/lib/brand-kit-extraction/color-utils";
import type { GraphicFontFace } from "./font-face";
import { GRAPHIC_SIZES, type GraphicLogo, type GraphicRecipe } from "./recipe";

/*
  From a recipe to exact positions. Pure: the browser preview, the server
  bake and the checks all read this one result, so what a person sees while
  dragging is what the email gets.

  The look comes from three rules the layouts share:
  - the logo, the headline and the supporting line start on one left edge
    (or share one center line);
  - the product is large and runs off the edge of the picture, so it reads
    as a window onto something bigger;
  - the words get their room first and the product takes what is left.
*/

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GraphicProduct {
  url: string;
  width: number;
  height: number;
  /*
    A product on a transparent background. It keeps its own outline instead
    of getting rounded corners.
  */
  isCutout: boolean;
  /*
    The part with something in it, in fractions of the file.
  */
  crop: Box;
}

export interface PlacedText {
  role: "headline" | "sub" | "tag" | "cta";
  path: string;
  color: string;
  opacity: number;
}

export interface PlacedProduct extends Box {
  source: GraphicProduct;
  rotation: number;
  radius: number;
}

export interface GraphicLayout {
  canvas: { width: number; height: number };
  ground: string;
  ink: string;
  isDark: boolean;
  field: (Box & { color: string; opacity: number }) | null;
  product: PlacedProduct | null;
  panel: (Box & { color: string; radius: number }) | null;
  logo: (Box & { source: GraphicLogo; tint: string | null }) | null;
  tag: (Box & { color: string }) | null;
  cta: (Box & { color: string }) | null;
  texts: PlacedText[];
  /*
    The measurements the checks read.
  */
  metrics: {
    wordsBox: Box;
    headlineBox: Box;
    headlineSize: number;
    subSize: number;
    isHeadlineClipped: boolean;
    shouldBleed: boolean;
  };
}

export interface GraphicFonts {
  headline: GraphicFontFace;
  text: GraphicFontFace;
}

const WHITE = "#ffffff";
const HEADLINE_TRACKING = -0.035;
const HEADLINE_LINE_HEIGHT = 1.03;
const SUB_LINE_HEIGHT = 1.34;
/*
  White is the first choice on any ground it reads on at headline size.
*/
const MIN_WHITE_CONTRAST = 3.4;
const MIN_LOGO_CONTRAST = 3;
/*
  Taller than this and a screenshot is a phone screen, not a desktop one.
*/
const PHONE_ASPECT = 1.25;

export function contrastBetween(first: string, second: string): number {
  return getWcagContrastRatio({ foreground: first, background: second }) ?? 1;
}

function pickInk(ground: string, ink: string): string {
  return contrastBetween(WHITE, ground) >= MIN_WHITE_CONTRAST || contrastBetween(WHITE, ground) > contrastBetween(ink, ground) ? WHITE : ink;
}

function pickAccent({ recipe, ground, ink }: { recipe: GraphicRecipe; ground: string; ink: string }): string {
  return recipe.brand.colors.accents.find((accent) => contrastBetween(accent, ground) >= 3 && contrastBetween(accent, ink) >= 1.25) ?? ink;
}

/*
  Which logo file to use and whether to recolor it. "auto" keeps the brand's
  own colors when they read on the ground, tries the other versions of the
  logo next and only then draws it in one solid color.
*/
export function resolveLogo({ recipe, ground, ink }: { recipe: GraphicRecipe; ground: string; ink: string }): { source: GraphicLogo; tint: string | null } | null {
  const [primary, ...others] = recipe.brand.logos;
  if (!recipe.hasLogo || primary === undefined) {
    return null;
  }
  const recolorable = [primary, ...others].find((logo) => !logo.isOpaque);
  if (recipe.logoTone === "original" || recolorable === undefined) {
    return { source: primary, tint: null };
  }
  if (recipe.logoTone === "white" || recipe.logoTone === "dark") {
    return { source: recolorable, tint: recipe.logoTone === "white" ? WHITE : recipe.brand.colors.ink };
  }
  const readable = [primary, ...others].find((logo) => !logo.isOpaque && contrastBetween(logo.color, ground) >= MIN_LOGO_CONTRAST);
  return readable === undefined ? { source: recolorable, tint: ink } : { source: readable, tint: null };
}

interface HeadlineRun {
  text: string;
  isAccent: boolean;
}

type HeadlineWord = HeadlineRun[];

/*
  "Every draft on *one canvas.*" into words that each carry their own runs,
  one list per hard line.
*/
function readHeadline(headline: string): HeadlineWord[][] {
  let isAccent = false;
  return headline.split("\n").map((line) => {
    const words: HeadlineWord[] = [];
    let word: HeadlineWord = [];
    let run = "";
    function endRun() {
      if (run !== "") {
        word.push({ text: run, isAccent });
        run = "";
      }
    }
    function endWord() {
      endRun();
      if (word.length > 0) {
        words.push(word);
        word = [];
      }
    }
    for (const character of line) {
      if (character === "*") {
        endRun();
        isAccent = !isAccent;
      } else if (/\s/.test(character)) {
        endWord();
      } else {
        run += character;
      }
    }
    endWord();
    return words;
  });
}

function wordText(word: HeadlineWord): string {
  return word.map((run) => run.text).join("");
}

function lineText(line: HeadlineWord[]): string {
  return line.map(wordText).join(" ");
}

function wrapWords<Word>({
  words,
  width,
  measure,
}: {
  words: Word[];
  width: number;
  measure: (line: Word[]) => number;
}): Word[][] {
  const lines: Word[][] = [];
  let line: Word[] = [];
  for (const word of words) {
    if (line.length > 0 && measure([...line, word]) > width) {
      lines.push(line);
      line = [];
    }
    line.push(word);
  }
  if (line.length > 0) {
    lines.push(line);
  }
  return lines;
}

/*
  Wrap, then pull the lines to an even length without adding one, so a
  headline never ends on a single stray word.
*/
function wrapEvenly<Word>(input: { words: Word[]; width: number; measure: (line: Word[]) => number }): Word[][] {
  const lines = wrapWords(input);
  if (lines.length < 2) {
    return lines;
  }
  let low = 0;
  let high = input.width;
  for (let step = 0; step < 12; step += 1) {
    const middle = (low + high) / 2;
    if (wrapWords({ ...input, width: middle }).length <= lines.length && input.words.every((word) => input.measure([word]) <= middle)) {
      high = middle;
    } else {
      low = middle;
    }
  }
  return wrapWords({ ...input, width: high });
}

interface FittedHeadline {
  lines: HeadlineWord[][];
  size: number;
  width: number;
  isClipped: boolean;
}

function fitHeadline({
  headline,
  font,
  width,
  maxSize,
  minSize,
  maxLines,
  maxHeight,
  textScale,
}: {
  headline: string;
  font: GraphicFontFace;
  width: number;
  maxSize: number;
  minSize: number;
  maxLines: number;
  maxHeight: number;
  textScale: number;
}): FittedHeadline {
  const hardLines = readHeadline(headline).filter((line) => line.length > 0);
  function attempt(size: number) {
    function measure(line: HeadlineWord[]) {
      return font.measure({ text: lineText(line), size, tracking: HEADLINE_TRACKING });
    }
    const lines = hardLines.flatMap((words) => wrapEvenly({ words, width, measure }));
    const widest = Math.max(0, ...lines.map(measure));
    return { lines, widest, height: headlineHeight({ lineCount: lines.length, size, font }) };
  }
  let size = maxSize;
  let fitted = attempt(size);
  const lineLimit = Math.max(maxLines, hardLines.length);
  while (size > minSize && (fitted.widest > width || fitted.lines.length > lineLimit || fitted.height > maxHeight)) {
    size *= 0.97;
    fitted = attempt(size);
  }
  if (textScale !== 1) {
    size *= textScale;
    fitted = attempt(size);
  }
  return { lines: fitted.lines, size, width: fitted.widest, isClipped: fitted.widest > width * 1.005 || fitted.height > maxHeight * 1.06 };
}

function headlineHeight({ lineCount, size, font }: { lineCount: number; size: number; font: GraphicFontFace }): number {
  return lineCount === 0 ? 0 : (lineCount - 1) * size * HEADLINE_LINE_HEIGHT + size * font.capHeight;
}

/*
  The words as one block, measured from its own top left corner.
*/
interface WordsBlock {
  width: number;
  height: number;
  headline: FittedHeadline;
  place: (origin: { x: number; y: number }) => Pick<GraphicLayout, "texts" | "cta"> & { headlineBox: Box };
}

export function computeGraphicLayout({
  recipe,
  product,
  fonts,
}: {
  recipe: GraphicRecipe;
  product: GraphicProduct | null;
  fonts: GraphicFonts;
}): GraphicLayout {
  const { width: W, height: H } = GRAPHIC_SIZES[recipe.size];
  const isBanner = W / H > 2.2;
  const isWide = W / H > 1.1;
  const unit = (Math.min(W, H * 1.25) / 1080) * (isBanner ? 1.2 : 1);
  const margin = Math.round((isBanner ? 76 : 80) * unit);
  const { colors } = recipe.brand;
  const ground = colors[recipe.ground];
  const ink = pickInk(ground, colors.ink);
  const isDark = ink === WHITE;
  const accent = pickAccent({ recipe, ground, ink });
  const layoutId = product === null ? "type" : recipe.layout;
  const isPhone = product !== null && !product.isCutout && productAspect(product) > PHONE_ASPECT;
  const isRow =
    product !== null &&
    layoutId !== "type" &&
    layoutId !== "closeup" &&
    (isBanner ||
      (isWide && (layoutId === "side" || layoutId === "tilt" || layoutId === "split")) ||
      (isWide && (product.isCutout || isPhone) && layoutId !== "rise" && layoutId !== "drop"));
  const isCentered = layoutId === "rise" && !isRow;

  /*
    Sized so the supporting line stays readable when a 600px email is shown
    on a phone, and a little smaller where it sits in a narrow column.
  */
  const subSize = isRow ? Math.max(34 * unit, W * 0.029) : Math.max(38 * unit, W * 0.034);
  const labelSize = Math.max(26 * unit, W * 0.024);
  const ctaSize = Math.max(30 * unit, W * 0.028);
  const logoHeight = 54 * unit;
  function measureText(text: string, size: number) {
    return fonts.text.measure({ text, size, tracking: 0 });
  }

  function buildWords({ width, maxLines, maxHeight, maxSize }: { width: number; maxLines: number; maxHeight: number; maxSize: number }): WordsBlock {
    const subLines =
      recipe.sub === ""
        ? []
        : wrapEvenly({
            words: recipe.sub.split(/\s+/).filter((word) => word !== ""),
            width,
            measure: (line) => measureText(line.join(" "), subSize),
          });
    function gapBelowHeadline(size: number) {
      return subLines.length === 0 ? 0 : 26 * unit + size * 0.24;
    }
    const subHeight = subLines.length === 0 ? 0 : (subLines.length - 1) * subSize * SUB_LINE_HEIGHT + subSize * fonts.text.capHeight;
    const ctaPadding = { x: ctaSize * 1.05, y: ctaSize * 0.78 };
    const ctaHeight = recipe.cta === "" ? 0 : ctaSize * fonts.text.capHeight + ctaPadding.y * 2;
    const ctaGap = recipe.cta === "" ? 0 : 38 * unit;
    const headline = fitHeadline({
      headline: recipe.headline,
      font: fonts.headline,
      width,
      maxSize,
      minSize: W * 0.042,
      maxLines,
      maxHeight: maxHeight - gapBelowHeadline(maxSize) - subHeight - ctaGap - ctaHeight,
      textScale: recipe.textScale,
    });
    const subGap = gapBelowHeadline(headline.size);
    const headHeight = headlineHeight({ lineCount: headline.lines.length, size: headline.size, font: fonts.headline });
    const subWidth = Math.max(0, ...subLines.map((line) => measureText(line.join(" "), subSize)));
    const ctaTextWidth = recipe.cta === "" ? 0 : measureText(recipe.cta, ctaSize);
    const ctaWidth = recipe.cta === "" ? 0 : ctaTextWidth + ctaPadding.x * 2;
    const height = headHeight + subGap + subHeight + ctaGap + ctaHeight;

    function place({ x, y }: { x: number; y: number }) {
      const texts: PlacedText[] = [];
      function measureHeadline(text: string) {
        return fonts.headline.measure({ text, size: headline.size, tracking: HEADLINE_TRACKING });
      }
      function startOf(lineWidth: number) {
        return isCentered ? x + (width - lineWidth) / 2 : x;
      }
      headline.lines.forEach((line, index) => {
        const baseline = y + headline.size * fonts.headline.capHeight + index * headline.size * HEADLINE_LINE_HEIGHT;
        const text = lineText(line);
        const lineWidth = measureHeadline(text);
        const start = startOf(lineWidth) - (isCentered ? 0 : fonts.headline.getLeadingSpace(text, headline.size));
        let consumed = "";
        line.forEach((word, wordIndex) => {
          consumed += wordIndex === 0 ? "" : " ";
          for (const run of word) {
            const offset = consumed === "" ? 0 : measureHeadline(`${consumed}${run.text}`) - measureHeadline(run.text);
            texts.push({
              role: "headline",
              path: fonts.headline.draw({ text: run.text, x: start + offset, y: baseline, size: headline.size, tracking: HEADLINE_TRACKING }),
              color: run.isAccent ? accent : ink,
              opacity: 1,
            });
            consumed += run.text;
          }
        });
      });
      const subTop = y + headHeight + subGap;
      subLines.forEach((line, index) => {
        const text = line.join(" ");
        const start = startOf(measureText(text, subSize)) - (isCentered ? 0 : fonts.text.getLeadingSpace(text, subSize));
        texts.push({
          role: "sub",
          path: fonts.text.draw({ text, x: start, y: subTop + subSize * fonts.text.capHeight + index * subSize * SUB_LINE_HEIGHT, size: subSize, tracking: 0 }),
          color: ink,
          opacity: 0.86,
        });
      });
      let cta: GraphicLayout["cta"] = null;
      if (recipe.cta !== "") {
        const box = { x: startOf(ctaWidth), y: subTop + subHeight + ctaGap, width: ctaWidth, height: ctaHeight };
        cta = { ...box, color: ink };
        texts.push({
          role: "cta",
          path: fonts.text.draw({ text: recipe.cta, x: box.x + ctaPadding.x, y: box.y + ctaPadding.y + ctaSize * fonts.text.capHeight, size: ctaSize, tracking: 0 }),
          color: ground,
          opacity: 1,
        });
      }
      const headlineBox = { x: startOf(headline.width), y, width: headline.width, height: headHeight };
      return { texts, cta, headlineBox };
    }
    return { width: Math.max(headline.width, subWidth, ctaWidth), height, headline, place };
  }

  /*
    The logo and the tag on one line. Null when there is neither.
  */
  const logoChoice = resolveLogo({ recipe, ground, ink });
  const logoAspect = logoChoice === null ? 0 : (logoChoice.source.width * logoChoice.source.crop.width) / (logoChoice.source.height * logoChoice.source.crop.height);
  /*
    A square mark reads smaller than a wordmark of the same height, and a
    very long wordmark larger.
  */
  const logoBox = (() => {
    if (logoChoice === null) {
      return null;
    }
    const height = logoHeight * (logoAspect < 1.6 ? 1.5 : logoAspect > 7 ? 0.8 : 1);
    const width = Math.min(height * logoAspect, W * 0.4);
    return { width, height: width / logoAspect };
  })();
  const tagPadding = { x: labelSize * 0.8, y: labelSize * 0.55 };
  const tagBox = recipe.tag === "" ? null : { width: measureText(recipe.tag, labelSize) + tagPadding.x * 2, height: labelSize * fonts.text.capHeight + tagPadding.y * 2 };
  const headerGap = 24 * unit;
  const header =
    logoBox === null && tagBox === null
      ? null
      : {
          width: (logoBox?.width ?? 0) + (tagBox?.width ?? 0) + (logoBox !== null && tagBox !== null ? headerGap : 0),
          height: Math.max(logoBox?.height ?? 0, tagBox?.height ?? 0),
        };

  function placeHeader({ x, y, width }: { x: number; y: number; width: number }): Pick<GraphicLayout, "logo" | "tag" | "texts"> {
    if (header === null) {
      return { logo: null, tag: null, texts: [] };
    }
    const start = isCentered ? x + (width - header.width) / 2 : x;
    const middle = y + header.height / 2;
    const logo =
      logoBox === null || logoChoice === null ? null : { x: start, y: middle - logoBox.height / 2, ...logoBox, source: logoChoice.source, tint: logoChoice.tint };
    if (tagBox === null) {
      return { logo, tag: null, texts: [] };
    }
    const tag = { x: start + (logoBox === null ? 0 : logoBox.width + headerGap), y: middle - tagBox.height / 2, ...tagBox, color: ink };
    return {
      logo,
      tag,
      texts: [
        {
          role: "tag",
          path: fonts.text.draw({ text: recipe.tag, x: tag.x + tagPadding.x, y: tag.y + tagPadding.y + labelSize * fonts.text.capHeight, size: labelSize, tracking: 0 }),
          color: ink,
          opacity: 1,
        },
      ],
    };
  }

  const headerHeight = header?.height ?? 0;
  const headlineMax = 116 * unit;

  function finish({
    words,
    wordsAt,
    headerAt,
    productBox,
    field = null,
    panel = null,
    shouldBleed = false,
  }: {
    words: WordsBlock;
    wordsAt: { x: number; y: number };
    headerAt: { x: number; y: number; width: number };
    productBox: (Box & { rotation?: number; radius?: number }) | null;
    field?: GraphicLayout["field"];
    panel?: GraphicLayout["panel"];
    shouldBleed?: boolean;
  }): GraphicLayout {
    const placedHeader = placeHeader(headerAt);
    const placedWords = words.place(wordsAt);
    const isOnPanel = panel !== null;
    return {
      canvas: { width: W, height: H },
      ground: isOnPanel ? (recipe.ground === "light" ? colors.tint : colors.light) : ground,
      ink,
      isDark,
      field,
      product: productBox === null || product === null ? null : adjustProduct({ box: productBox, product, recipe, width: W, radius: productBox.radius ?? 24 * unit }),
      panel,
      logo: placedHeader.logo,
      tag: placedHeader.tag,
      cta: placedWords.cta,
      texts: [...placedHeader.texts, ...placedWords.texts],
      metrics: {
        wordsBox: {
          x: isCentered ? wordsAt.x + (W - 2 * wordsAt.x - words.width) / 2 : wordsAt.x,
          y: wordsAt.y,
          width: words.width,
          height: words.height,
        },
        headlineBox: placedWords.headlineBox,
        headlineSize: words.headline.size,
        subSize,
        isHeadlineClipped: words.headline.isClipped,
        shouldBleed,
      },
    };
  }

  if (product === null || layoutId === "type") {
    const top = margin + headerHeight;
    const words = buildWords({ width: W - 2 * margin, maxLines: isWide ? 3 : 6, maxHeight: H - top - margin - 72 * unit, maxSize: Math.min(W * 0.2, H * 0.34) });
    return finish({
      words,
      wordsAt: { x: margin, y: H - margin - words.height },
      headerAt: { x: margin, y: margin, width: W - 2 * margin },
      productBox: null,
    });
  }

  const aspect = productAspect(product);

  if (layoutId === "closeup") {
    const inset = Math.round(margin * 0.6);
    const padding = 46 * unit;
    const panelWidth = isWide ? W * (isBanner ? 0.5 : 0.56) : W - 2 * inset;
    const innerGap = header === null ? 0 : 40 * unit;
    const words = buildWords({
      width: panelWidth - 2 * padding,
      maxLines: isWide ? 2 : 3,
      maxHeight: H * (isBanner ? 0.8 : 0.5) - headerHeight - innerGap,
      maxSize: headlineMax * (isWide ? 0.66 : 0.8),
    });
    const panelHeight = words.height + headerHeight + innerGap + 2 * padding;
    const panel = { x: inset, y: H - inset - panelHeight, width: panelWidth, height: panelHeight, color: ground, radius: 26 * unit };
    /*
      A screen fills the picture from its top left, where its content starts.
      A cut-out is pushed up so the panel covers its base, not its label.
    */
    const coverWidth = Math.max(W * 1.16, (H * 1.16) / aspect);
    const cutWidth = Math.min(W * 0.92, (H * 1.2) / aspect);
    const productBox = product.isCutout
      ? { x: isWide ? W - cutWidth - margin * 0.5 : (W - cutWidth) / 2, y: -0.06 * H, width: cutWidth, height: cutWidth * aspect }
      : { x: -0.02 * W, y: -0.02 * H, width: coverWidth, height: coverWidth * aspect, radius: 0 };
    return finish({
      words,
      wordsAt: { x: panel.x + padding, y: panel.y + padding + headerHeight + innerGap },
      headerAt: { x: panel.x + padding, y: panel.y + padding, width: panelWidth - 2 * padding },
      productBox,
      panel,
    });
  }

  if (isRow) {
    const textWidth = W * (isBanner ? 0.42 : 0.4);
    const regionX = margin + textWidth + 52 * unit;
    const regionWidth = W - regionX;
    const maxHeight = H - 2 * margin - headerHeight - (header === null ? 0 : 40 * unit);
    const words = buildWords({ width: textWidth, maxLines: isBanner ? 2 : 3, maxHeight, maxSize: headlineMax * (isBanner ? 0.82 : 0.9) });
    const base = { words, wordsAt: { x: margin, y: H - margin - words.height }, headerAt: { x: margin, y: margin, width: textWidth }, shouldBleed: layoutId !== "split" };
    const fieldX = regionX + regionWidth * (product.isCutout || isPhone ? 0.18 : 0.3);
    const field = layoutId === "split" ? { x: fieldX, y: 0, width: W - fieldX, height: H, ...fieldPaint({ recipe, isDark }) } : null;

    if (product.isCutout) {
      const box = placeCutoutInRow({ layoutId, aspect, region: { x: regionX, y: 0, width: regionWidth, height: H } });
      return finish({ ...base, productBox: box, field });
    }
    if (isPhone) {
      const y = layoutId === "side" ? -0.1 * H : layoutId === "drop" ? -0.2 * H : 0.13 * H;
      const width = Math.min(regionWidth * 0.82, Math.max(regionWidth * 0.6, ((H - y) * 1.04) / aspect));
      return finish({
        ...base,
        field,
        productBox: { x: regionX + (regionWidth - width) / 2, y, width, height: width * aspect, rotation: layoutId === "tilt" ? 8 : 0 },
      });
    }
    const spots: Record<string, { x: number; y: number; width: number; rotation?: number }> = {
      corner: { x: 0, y: 0.16 * H, width: 1.2 },
      side: { x: 0, y: -0.1 * H, width: 1.5 },
      rise: { x: 0, y: 0.3 * H, width: 0.92 },
      tilt: { x: 0.07, y: 0.17 * H, width: 1.45, rotation: -8 },
      drop: { x: 0, y: -0.24 * H, width: 1.15 },
      split: { x: 0.02, y: 0.16 * H, width: 1.16 },
    };
    const spot = spots[layoutId] ?? spots.corner!;
    /*
      Wide enough to leave the right edge, tall enough to leave the bottom.
    */
    const reach = layoutId === "drop" ? 0 : ((H - spot.y) * 1.05) / aspect;
    const width = Math.max(regionWidth * spot.width, Math.min(reach, regionWidth * 2.4));
    return finish({
      ...base,
      field,
      productBox: { x: regionX + regionWidth * spot.x, y: spot.y, width, height: width * aspect, rotation: spot.rotation ?? 0 },
    });
  }

  /*
    Words across the full width, the product above or below them.
  */
  const contentWidth = W - 2 * margin;
  const headerGapBelow = header === null ? 0 : (isWide ? 46 : 60) * unit;
  const productGap = (isWide ? 46 : 60) * unit;
  const minProductHeight = H * (isWide ? 0.42 : 0.44);
  const words = buildWords({
    width: contentWidth,
    maxLines: isWide ? 2 : H / W > 1.6 ? 4 : 3,
    maxHeight: H - margin - headerHeight - headerGapBelow - productGap - minProductHeight,
    maxSize: headlineMax,
  });
  const stackHeight = headerHeight + headerGapBelow + words.height;

  if (layoutId === "drop") {
    const top = H - margin - stackHeight;
    const regionHeight = top - productGap;
    const width = product.isCutout ? Math.min(W * 0.8, (regionHeight * 1.28) / aspect) : Math.max(isPhone ? 0.56 * W : 1.08 * (W - margin), Math.min((regionHeight * 1.04) / aspect, 2 * W));
    const height = width * aspect;
    const isHung = product.isCutout || isPhone;
    return finish({
      words,
      wordsAt: { x: margin, y: top + headerHeight + headerGapBelow },
      headerAt: { x: margin, y: top, width: contentWidth },
      productBox: { x: isHung ? (W - width) / 2 : margin, y: regionHeight - height, width, height },
      shouldBleed: true,
    });
  }

  const regionY = margin + stackHeight + productGap;
  const regionHeight = H - regionY;
  const fieldHeight = H - regionY - regionHeight * 0.34;
  const field = layoutId === "split" ? { x: 0, y: H - fieldHeight, width: W, height: fieldHeight, ...fieldPaint({ recipe, isDark }) } : null;
  const base = {
    words,
    wordsAt: { x: margin, y: margin + headerHeight + headerGapBelow },
    headerAt: { x: margin, y: margin, width: contentWidth },
    field,
    /*
      Two fields shows the product whole, standing across both colors.
    */
    shouldBleed: layoutId !== "split",
  };

  if (product.isCutout) {
    const tall = { corner: 1.22, side: 1.22, rise: 1.2, tilt: 1.16, split: 0.94 }[layoutId as "corner"] ?? 1.1;
    const width = Math.min(W * 0.86, (regionHeight * tall) / aspect);
    const x = layoutId === "corner" ? W - width * 0.86 - margin * 0.4 : layoutId === "side" ? margin * 0.4 - width * 0.14 : (W - width) / 2;
    return finish({
      ...base,
      shouldBleed: layoutId !== "split",
      productBox: { x, y: regionY, width, height: width * aspect, rotation: layoutId === "tilt" ? 12 : 0 },
    });
  }

  if (isPhone) {
    const width = Math.min(W * 0.78, Math.max(W * 0.56, (regionHeight * 1.04) / aspect));
    return finish({
      ...base,
      productBox: { x: (W - width) / 2, y: regionY, width, height: width * aspect, rotation: layoutId === "tilt" ? 8 : 0 },
    });
  }

  const reach = (regionHeight * 1.05) / aspect;
  if (layoutId === "rise" || layoutId === "split") {
    const width = Math.min(W - margin, Math.max(contentWidth, reach));
    const height = width * aspect;
    return finish({ ...base, productBox: { x: (W - width) / 2, y: Math.max(regionY, height < regionHeight && layoutId === "rise" ? H - height * 0.98 : regionY), width, height } });
  }
  const isTilted = layoutId === "tilt";
  const width = Math.max((isTilted ? 1.28 : 1.1) * (W - margin), Math.min(reach, 2.2 * W));
  return finish({
    ...base,
    productBox: {
      x: layoutId === "side" ? W - margin - width : margin,
      y: regionY + (isTilted ? 0.06 * H : 0),
      width,
      height: width * aspect,
      rotation: isTilted ? -8 : 0,
    },
  });
}

function productAspect(product: GraphicProduct): number {
  return (product.height * product.crop.height) / (product.width * product.crop.width);
}

function placeCutoutInRow({ layoutId, aspect, region }: { layoutId: string; aspect: number; region: Box }): Box & { rotation: number } {
  const spots: Record<string, { tall: number; y: number; right: number; rotation: number }> = {
    corner: { tall: 1.08, y: 0.12, right: 0, rotation: 0 },
    side: { tall: 1.28, y: -0.1, right: -0.16, rotation: 0 },
    rise: { tall: 1.1, y: 0.2, right: 0.06, rotation: 0 },
    tilt: { tall: 1.1, y: 0.02, right: 0.02, rotation: 12 },
    split: { tall: 0.8, y: 0.1, right: 0, rotation: 0 },
  };
  const spot = spots[layoutId] ?? spots.corner!;
  const width = Math.min(region.width * 0.98, (region.height * spot.tall) / aspect);
  const height = width * aspect;
  const x = region.x + (region.width - width) / 2 - spot.right * region.width;
  /*
    A wide, short object cannot reach top and bottom, so it sits centered.
  */
  const y = height < region.height * 0.8 ? (region.height - height) / 2 : spot.y * region.height;
  return { x: Math.max(x, region.x), y, width, height, rotation: spot.rotation };
}

function fieldPaint({ recipe, isDark }: { recipe: GraphicRecipe; isDark: boolean }): { color: string; opacity: number } {
  if (isDark) {
    return { color: WHITE, opacity: 0.14 };
  }
  return recipe.ground === "light" ? { color: recipe.brand.colors.tint, opacity: 1 } : { color: WHITE, opacity: 0.45 };
}

/*
  The person's own nudge on top of the layout: a screen grows from its top
  left corner, so its edge stays on the headline's edge, and a cut-out from
  its center.
*/
function adjustProduct({
  box,
  product,
  recipe,
  width: canvasWidth,
  radius,
}: {
  box: Box & { rotation?: number };
  product: GraphicProduct;
  recipe: GraphicRecipe;
  width: number;
  radius: number;
}): PlacedProduct {
  const width = box.width * recipe.productScale;
  const height = box.height * recipe.productScale;
  const originShare = product.isCutout ? 0.5 : 0;
  return {
    x: box.x - (width - box.width) * originShare + (recipe.productX / 100) * canvasWidth,
    y: box.y - (height - box.height) * originShare + (recipe.productY / 100) * canvasWidth,
    width,
    height,
    rotation: box.rotation ?? 0,
    radius: product.isCutout ? 0 : radius,
    source: product,
  };
}
