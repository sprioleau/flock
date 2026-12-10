import { MAX_FILL_ROW_RATIO, MIN_FILL_ROW_RATIO, type ImageBlock } from "../schema/blocks";
import type { GlobalStyles } from "../schema/globals";
import type { InlineNode, TextBlockNode } from "../schema/text";
import type { EmailDocument } from "../store/document";
import { stripEmptyColumnSlots } from "../store/empty-slots";
import { checkDocumentIntegrity } from "../store/integrity";
import { inflate, type EmailTreeNode } from "../store/tree";
import { HEADING_FONT_SIZES } from "./blocks/shared";
import { getShapeCropAspect } from "./shape-crop";
import {
  resolveBlockStyles,
  resolveColumnStylesInRow,
  resolveGlobalStyles,
  resolveSectionStylesInFlow,
  type ResolvedPadding,
} from "./styles";

/*
  Server-side estimate of a fill-row image's ratio.

  A fill-row image (`fillRow`) crops to the height of the tallest
  neighbouring column. The editor canvas measures that row in a real layout
  and stores `fillRow.ratio`, but an agent that turns fill row on (MCP
  edit_email, the in-app AI) leaves the ratio out, and until a person opens
  the email nobody has measured it. Without a ratio, export, send and
  previews would show the image whole.

  So wherever the document is rendered for delivery, a missing ratio is
  estimated from the document itself, with the same model the canvas uses
  (see apps/web image-fill-row): the image's column must reach the tallest
  neighbouring column, everything else in its own column keeps its height,
  and the image takes up the difference:

    ratio = fill width / (tallest neighbour height - rest of own column)

  Widths follow the renderer exactly (content width, section and row
  padding, the column's share, its padding and gutter). Heights are
  estimated per block: text by greedy word wrap with an average glyph
  width for the font size, buttons, links, images whose proportion is
  known, spacers, dividers and code, each with its resolved vertical
  padding. Real fonts differ, so this is close, not exact.

  WHY AT RENDER TIME, NOT STORED. The estimate is filled into a copy of the
  document as it is rendered, never written back. A stored guess would go
  stale the moment an agent edits the copy beside the image, while a
  render-time estimate always follows the current copy. A measured ratio
  in the document always wins, so the canvas measurement replaces the
  estimate the first time a person opens the email.

  Pure and deterministic: no fonts, no DOM, the same answer every time.
*/

/*
  Average advance width of a glyph, as a fraction of the font size, for
  mixed-case running text in the default sans-serif stacks. Bold headings
  run wider; capitals (textTransform uppercase) wider still.

  CALIBRATION. Measured in Chromium at 600px on split heroes (Helvetica,
  the default stack): 14px paragraphs wrap at about 0.47 of the font size
  a glyph, spaces included; bold headings at 0.52, the factor the display
  headline fit uses (../sections/headline-fit). With these, a heading plus
  three paragraphs plus a link, and a heading plus a paragraph plus a
  button, both landed within 0.1% of the measured ratio. A brand font
  wider or narrower than Helvetica moves the estimate by about as much.
*/
const REGULAR_GLYPH_WIDTH = 0.47;
const BOLD_GLYPH_WIDTH = 0.52;
const UPPERCASE_GLYPH_FACTOR = 1.2;

/*
  The renderer's fixed typography: paragraphs come from React Email's
  <Text> (14px on a 24px line), headings set a 1.3 line height, links
  default to 14px at the browser's normal line height, and a button label
  inherits the body's 16px.
*/
const PARAGRAPH_FONT_SIZE = 14;
const PARAGRAPH_LINE_HEIGHT = 24;
const HEADING_LINE_HEIGHT = 1.3;
const NORMAL_LINE_HEIGHT = 1.15;
const BUTTON_FONT_SIZE = 16;
const BUTTON_LINE_HEIGHT = 1.2;
const CODE_LINE_HEIGHT = 21;
const CODE_INSET = 32;

/*
  The proportion assumed for an image whose own proportion the document
  does not record (the server never downloads it). Square sits between the
  landscape and portrait photos these rows usually carry.
*/
const UNKNOWN_IMAGE_RATIO = 1;

interface TextMetrics {
  fontSize: number;
  lineHeight: number;
  glyphWidth: number;
  letterSpacing: number;
}

function parsePixels(value: string): number {
  return Number.parseInt(value, 10);
}

/*
  The largest font size a node's runs set, or the node's own size.
*/
function largestRunFontSize(content: InlineNode[] | undefined, fallback: number): number {
  return (content ?? []).reduce((largest, node) => {
    if (node.type !== "text") {
      return largest;
    }
    const sizeMark = node.marks?.find((mark) => mark.type === "textStyle" && mark.attrs.fontSize !== undefined);
    const size = sizeMark?.type === "textStyle" && sizeMark.attrs.fontSize !== undefined ? parsePixels(sizeMark.attrs.fontSize) : fallback;
    return Math.max(largest, size);
  }, fallback);
}

/*
  The text of a node split at its hard breaks: each piece starts a line.
*/
function textSegments(content: InlineNode[] | undefined): string[] {
  const segments = [""];
  for (const node of content ?? []) {
    if (node.type === "hardBreak") {
      segments.push("");
    } else {
      segments[segments.length - 1] += node.text;
    }
  }
  return segments;
}

/*
  Lines a segment wraps to at `width`: words fill a line until the next
  would overflow; a word wider than the line breaks across lines.
*/
function countWrappedLines({ text, width, metrics }: { text: string; width: number; metrics: TextMetrics }): number {
  const glyph = metrics.fontSize * metrics.glyphWidth + metrics.letterSpacing;
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) {
    return 0;
  }
  const lineWidth = Math.max(width, glyph);
  let lines = 1;
  let used = 0;
  for (const word of words) {
    const wordWidth = word.length * glyph;
    const neededWidth = used === 0 ? wordWidth : used + glyph + wordWidth;
    if (neededWidth <= lineWidth) {
      used = neededWidth;
      continue;
    }
    if (used > 0) {
      lines += 1;
    }
    lines += Math.ceil(wordWidth / lineWidth) - 1;
    used = wordWidth - (Math.ceil(wordWidth / lineWidth) - 1) * lineWidth;
  }
  return lines;
}

function textNodeMetrics({
  node,
  blockLineHeight,
  letterSpacing,
  isUppercase,
}: {
  node: TextBlockNode;
  blockLineHeight: number | undefined;
  letterSpacing: number | undefined;
  isUppercase: boolean;
}): TextMetrics {
  const caseFactor = isUppercase ? UPPERCASE_GLYPH_FACTOR : 1;
  if (node.type === "heading") {
    const fontSize = largestRunFontSize(node.content, parsePixels(HEADING_FONT_SIZES[node.attrs.level]));
    return {
      fontSize,
      lineHeight: fontSize * (blockLineHeight ?? HEADING_LINE_HEIGHT),
      glyphWidth: BOLD_GLYPH_WIDTH * caseFactor,
      letterSpacing: letterSpacing ?? 0,
    };
  }
  const fontSize = largestRunFontSize(node.content, PARAGRAPH_FONT_SIZE);
  return {
    fontSize,
    lineHeight: blockLineHeight === undefined ? Math.max(PARAGRAPH_LINE_HEIGHT, fontSize * BUTTON_LINE_HEIGHT) : fontSize * blockLineHeight,
    glyphWidth: REGULAR_GLYPH_WIDTH * caseFactor,
    letterSpacing: letterSpacing ?? 0,
  };
}

function verticalPadding(padding: ResolvedPadding): number {
  return padding.paddingTop + padding.paddingBottom;
}

function horizontalPadding(padding: ResolvedPadding): number {
  return padding.paddingLeft + padding.paddingRight;
}

/*
  The height an image of this block shows at `width`, when its proportion
  is known (or assumed).
*/
function imageHeight(block: ImageBlock, width: number): number {
  const aspect = getShapeCropAspect(block.properties);
  const isUnmeasuredFill = block.properties.fillRow !== undefined && aspect === null;
  if (isUnmeasuredFill) {
    /*
      Another fill-row image still waiting for its own ratio: its height is
      what is being decided, so it does not set the row's height.
    */
    return 0;
  }
  const isFilling = aspect !== null && aspect.preset === null;
  const displayWidth = isFilling ? width : Math.min(block.properties.width ?? width, width);
  return displayWidth / (aspect?.ratio ?? UNKNOWN_IMAGE_RATIO);
}

interface LayoutContext {
  globals: GlobalStyles | undefined;
}

/*
  Estimated height in pixels of a block laid out at `width` (the box it
  sits in), its own vertical padding included.
*/
function estimateBlockHeight({ node, width, context }: { node: EmailTreeNode; width: number; context: LayoutContext }): number {
  const { block } = node;
  const { globals } = context;
  switch (block.type) {
    case "text": {
      const styles = resolveBlockStyles(globals, block);
      const textWidth = width - horizontalPadding(styles);
      const content = block.properties.text.content.reduce((total, textNode) => {
        const metrics = textNodeMetrics({
          node: textNode,
          blockLineHeight: styles.typography.lineHeight,
          letterSpacing: styles.typography.letterSpacing,
          isUppercase: styles.typography.textTransform === "uppercase",
        });
        const lines = textSegments(textNode.content).reduce(
          (sum, text) => sum + Math.max(countWrappedLines({ text, width: textWidth, metrics }), text.length === 0 ? 0 : 1),
          0,
        );
        return total + lines * metrics.lineHeight;
      }, 0);
      return verticalPadding(styles) + content;
    }
    case "button": {
      const styles = resolveBlockStyles(globals, block);
      const border = styles.borderSize > 0 && styles.borderStyle !== "none" ? styles.borderSize * 2 : 0;
      return verticalPadding(styles) + BUTTON_FONT_SIZE * BUTTON_LINE_HEIGHT + styles.verticalPadding * 2 + border;
    }
    case "link": {
      const styles = resolveBlockStyles(globals, block);
      const metrics = { fontSize: styles.fontSize, lineHeight: styles.fontSize * NORMAL_LINE_HEIGHT, glyphWidth: REGULAR_GLYPH_WIDTH, letterSpacing: 0 };
      const lines = Math.max(1, countWrappedLines({ text: block.properties.text, width: width - horizontalPadding(styles), metrics }));
      return verticalPadding(styles) + lines * metrics.lineHeight;
    }
    case "image": {
      const styles = resolveBlockStyles(globals, block);
      const border = styles.borderWidth > 0 && styles.borderStyle !== "none" ? styles.borderWidth * 2 : 0;
      return verticalPadding(styles) + imageHeight(block, width - horizontalPadding(styles)) + border;
    }
    case "divider": {
      const styles = resolveBlockStyles(globals, block);
      return verticalPadding(styles) + styles.thickness;
    }
    case "spacer":
      return block.properties.height;
    case "code": {
      const styles = resolveBlockStyles(globals, block);
      return verticalPadding(styles) + CODE_INSET + block.properties.code.split("\n").length * CODE_LINE_HEIGHT;
    }
    case "row":
      return estimateRowLayout({ node, width, context }).height;
    default:
      return 0;
  }
}

interface ColumnLayout {
  node: EmailTreeNode;
  padding: ResolvedPadding;
  /*
    Inside the column's own padding (and gutter).
  */
  innerWidth: number;
  /*
    Content plus the column's vertical padding.
  */
  height: number;
  isContent: boolean;
}

/*
  A column that holds content, not just a spacer gutter between columns
  (the same test the editor uses to offer fill row).
*/
function getIsContentColumn(node: EmailTreeNode): boolean {
  if (node.block.type !== "column") {
    return false;
  }
  const isPainted = node.block.properties.backgroundColor !== undefined || node.block.properties.backgroundImageUrl !== undefined;
  return isPainted || node.children.some((child) => child.block.type !== "spacer");
}

function estimateRowLayout({
  node,
  width,
  context,
}: {
  node: EmailTreeNode;
  width: number;
  context: LayoutContext;
}): { height: number; columns: ColumnLayout[] } {
  if (node.block.type !== "row") {
    return { height: 0, columns: [] };
  }
  const rowInnerWidth = width - horizontalPadding(resolveBlockStyles(context.globals, node.block));
  const columnNodes = node.children.filter((child) => child.block.type === "column");
  const columns = columnNodes.map((column): ColumnLayout => {
    const block = column.block;
    if (block.type !== "column") {
      throw new Error("unreachable: filtered to columns");
    }
    const share = block.properties.widthPercent ?? 100 / Math.max(columnNodes.length, 1);
    const padding = resolveColumnStylesInRow({ globals: context.globals, row: node, column: block });
    const innerWidth = (rowInnerWidth * share) / 100 - horizontalPadding(padding);
    const contentHeight = column.children.reduce(
      (total, child) => total + estimateBlockHeight({ node: child, width: innerWidth, context }),
      0,
    );
    return { node: column, padding, innerWidth, height: verticalPadding(padding) + contentHeight, isContent: getIsContentColumn(column) };
  });
  const rowPadding = verticalPadding(resolveBlockStyles(context.globals, node.block));
  return { height: rowPadding + Math.max(0, ...columns.map((column) => column.height)), columns };
}

function clampRatio(ratio: number): number {
  return Math.min(Math.max(ratio, MIN_FILL_ROW_RATIO), MAX_FILL_ROW_RATIO);
}

/*
  The estimated ratio for every fill-row image in `row` that has none.
*/
function estimateRowRatios({
  row,
  width,
  context,
  ratios,
}: {
  row: EmailTreeNode;
  width: number;
  context: LayoutContext;
  ratios: Map<string, number>;
}): void {
  const { columns } = estimateRowLayout({ node: row, width, context });
  for (const column of columns) {
    const neighbours = columns.filter((other) => other !== column && other.isContent);
    if (neighbours.length === 0) {
      continue;
    }
    const tallestNeighbour = Math.max(...neighbours.map((other) => other.height));
    for (const child of column.node.children) {
      const image = child.block;
      if (image.type !== "image" || image.properties.fillRow === undefined || image.properties.fillRow.ratio !== undefined) {
        continue;
      }
      const imageStyles = resolveBlockStyles(context.globals, image);
      const fillWidth = column.innerWidth - horizontalPadding(imageStyles);
      const restOfColumn =
        verticalPadding(column.padding) +
        verticalPadding(imageStyles) +
        column.node.children
          .filter((other) => other !== child)
          .reduce((total, other) => total + estimateBlockHeight({ node: other, width: column.innerWidth, context }), 0);
      const targetHeight = tallestNeighbour - restOfColumn;
      if (fillWidth <= 0) {
        continue;
      }
      const ratio = targetHeight <= 0 ? MAX_FILL_ROW_RATIO : clampRatio(fillWidth / targetHeight);
      ratios.set(image.id, Math.round(ratio * 10_000) / 10_000);
    }
  }
}

function hasUnmeasuredFillRow(document: EmailDocument): boolean {
  return Object.values(document).some(
    (block) => block.type === "image" && block.properties.fillRow !== undefined && block.properties.fillRow.ratio === undefined,
  );
}

/*
  Estimated ratios, by image id, for every fill-row image with no ratio of
  its own that sits in a row with a neighbouring content column. Empty
  when there are none, or when the document is not whole (the renderer
  reports that itself).
*/
export function estimateFillRowRatios(document: EmailDocument): Map<string, number> {
  const ratios = new Map<string, number>();
  if (!hasUnmeasuredFillRow(document) || !checkDocumentIntegrity(document).isValid) {
    return ratios;
  }
  const tree = inflate(stripEmptyColumnSlots(document));
  const globals = tree.block.properties.globals;
  const context: LayoutContext = { globals };
  const contentWidth = resolveGlobalStyles(globals).contentWidth;

  for (const sectionNode of tree.children) {
    if (sectionNode.block.type !== "section") {
      continue;
    }
    /*
      The section above only changes this one's top padding, never its
      width, so it is not needed here.
    */
    const styles = resolveSectionStylesInFlow({ globals, section: sectionNode.block, previousSection: undefined });
    const sectionWidth = contentWidth - horizontalPadding(styles);
    for (const child of sectionNode.children) {
      if (child.block.type === "row") {
        estimateRowRatios({ row: child, width: sectionWidth, context, ratios });
      }
    }
  }
  return ratios;
}

/*
  A copy of the document in which every fill-row image that has no
  measured ratio carries the estimate (see the top of this file). Returns
  the document itself when nothing needs one; blocks without an estimate
  are shared, not copied. A measured ratio is never replaced.
*/
export function withEstimatedFillRowRatios(document: EmailDocument): EmailDocument {
  const ratios = estimateFillRowRatios(document);
  if (ratios.size === 0) {
    return document;
  }
  const next: EmailDocument = { ...document };
  for (const [imageId, ratio] of ratios) {
    const block = document[imageId as keyof EmailDocument];
    if (block?.type === "image" && block.properties.fillRow !== undefined) {
      next[block.id] = { ...block, properties: { ...block.properties, fillRow: { ...block.properties.fillRow, ratio } } };
    }
  }
  return next;
}
