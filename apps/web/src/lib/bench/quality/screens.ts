import {
  ancestors,
  backgroundImageUrl,
  chainValue,
  describeImages,
  findSections,
  pxOf,
  styleOf,
  visibleTextNodes,
  type El,
  type Parsed,
} from "./html";
import { dividerShapeOf } from "./structure";

/*
  How long the email is, in "screens", without any pixels.

  The Email Love audit measured length in screens of 900px (median 3.4). The
  judge only has HTML, so it rebuilds the height from what the HTML declares:

    height = sum over content blocks of (block height / columns beside it)
           + SECTION_GAP_PX per section
           + BUTTON_PX per button-like link

  - An image counts its declared height (height attribute or inline height),
    else its width divided by its aspect ratio (aspect-ratio style or the
    width and height attributes), else its width divided by 1.5. Its width is
    its width attribute, capped at the column it sits in (the 600px email
    divided by the columns in every row above it).
  - A text node counts ceil(characters / charactersPerLine) lines at 1.5 times
    its font size, plus a 12px block margin. Characters per line is the column
    width less 40px of padding, divided by 0.5 of the font size (the average
    glyph width). The default font size is 16px.
  - Blocks in side-by-side columns run in parallel, so each block's height is
    divided by the number of columns in the rows around it.
  - A background-image element adds BACKGROUND_PHOTO_PX once (its photo's
    height is not declared).
  - screens = height / 900.

  Error: the estimate has no rendered ground truth in this repo. Known biases:
  web fonts and real line wrapping move text by about 15 to 25 percent;
  spacer blocks, block paddings and image heights with no declared size are
  approximated; a column that is much taller than its neighbour is under
  counted. Treat it as accurate to about 25 percent, which is why the image
  target below it has a margin and why it is only used for ratio rules, never
  for a hard cut at one exact length.
*/
export const SCREEN_PX = 900;
const EMAIL_WIDTH_PX = 600;
const TEXT_PADDING_PX = 40;
const DEFAULT_FONT_PX = 16;
const LINE_HEIGHT = 1.5;
const GLYPH_WIDTH = 0.5;
const BLOCK_MARGIN_PX = 12;
const SECTION_GAP_PX = 24;
const BUTTON_PX = 48;
const BACKGROUND_PHOTO_PX = 240;
const FALLBACK_ASPECT = 1.5;

function columnsAround(el: El): number {
  let product = 1;
  for (const ancestor of ancestors(el)) {
    if (ancestor.name !== "tr") continue;
    const columns = ancestor.children.filter(
      (child) =>
        "attribs" in child &&
        (child as El).attribs["data-id"] === "__react-email-column",
    ).length;
    if (columns > 1) product *= columns;
  }
  return product;
}

function numberOf(value: string | undefined): number | null {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isNaN(parsed) || parsed <= 0 ? null : parsed;
}

function imageHeightPx(img: El, columns: number): number {
  const columnWidth = EMAIL_WIDTH_PX / columns;
  const style = styleOf(img);
  const declaredHeight =
    pxOf(style.height) ?? numberOf(img.attribs.height) ?? null;
  const declaredWidth = pxOf(style.width) ?? numberOf(img.attribs.width);
  const width = Math.min(declaredWidth ?? columnWidth, columnWidth);
  if (declaredHeight !== null && declaredWidth !== null)
    return declaredHeight * (width / declaredWidth);
  if (declaredHeight !== null) return declaredHeight;
  const ratio = Number.parseFloat(style["aspect-ratio"] ?? "");
  const aspect = !Number.isNaN(ratio) && ratio > 0 ? ratio : FALLBACK_ASPECT;
  return width / aspect;
}

export function estimateHeightPx(parsed: Parsed): number {
  let total = findSections(parsed).length * SECTION_GAP_PX;
  for (const image of describeImages(parsed)) {
    if (image.isTrackingPixel || dividerShapeOf(image.src) !== null) continue;
    // A shape divider is a thin band; a logo is small but real height.
    total +=
      imageHeightPx(image.element, columnsAround(image.element)) /
      columnsAround(image.element);
  }
  for (const el of parsed.elements) {
    if (backgroundImageUrl(el) !== null) total += BACKGROUND_PHOTO_PX;
    if (el.name === "a" && isButtonShaped(el)) total += BUTTON_PX;
  }
  for (const { text, parent } of visibleTextNodes(parsed)) {
    const columns = columnsAround(parent);
    const size = pxOf(chainValue(parent, "font-size")) ?? DEFAULT_FONT_PX;
    const width = EMAIL_WIDTH_PX / columns - TEXT_PADDING_PX;
    const perLine = Math.max(8, width / (size * GLYPH_WIDTH));
    const lines = Math.max(1, Math.ceil(text.length / perLine));
    total += (lines * size * LINE_HEIGHT + BLOCK_MARGIN_PX) / columns;
  }
  return total;
}

function isButtonShaped(el: El): boolean {
  const style = styleOf(el);
  return (
    /padding/.test(el.attribs.style ?? "") &&
    ((style["background-color"] ?? "").length > 0 ||
      (style.border ?? "").length > 0)
  );
}

export function estimateScreens(parsed: Parsed): number {
  return estimateHeightPx(parsed) / SCREEN_PX;
}
