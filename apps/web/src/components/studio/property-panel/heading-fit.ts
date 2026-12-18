import {
  estimateHeadlineLineCount,
  fitDisplayHeadlineFontSize,
  HEADING_FONT_SIZES,
  resolveBlockStyles,
  type Block,
  type EmailDocument,
  type GlobalStyles,
  type HeadingNode,
  type InlineNode,
  type TextBlock,
  type TextDoc,
  type TextMark,
} from "@flock/email-sdk";

/*
  HEADING FIT — the text panel's "Fit to N lines" action, as pure functions.

  The owner chose not to force headline sizes on every heading; this is the
  opt-in. The panel reads the block's first heading (h1 to h3), its plain
  text and its current size, works out the column the heading sits in, and
  asks the SDK's display headline fit (sections/headline-fit) for the largest
  size on its ladder that holds the line budget. Applying it writes that size
  as a textStyle fontSize mark on every run of the heading, through the
  ordinary updateText operation, so it is one undo step.

  Approximations, all deliberate:
  - The measure ignores letter spacing and the block's letter case. The fit's
    glyph factor is calibrated on title-cased bold display type with -1px
    tracking, which is what these headings usually are.
  - A hard break inside the heading counts as a space. The estimate then
    undercounts lines for a heading broken by hand, which only makes the
    action more conservative about shrinking it.
  - Columns are taken at their percentage of the row (equal split when
    unset); the renderer adds no gutters between columns.
*/

export type HeadingFitLines = 2 | 3;

export const HEADING_FIT_LINE_OPTIONS: readonly HeadingFitLines[] = [2, 3];

/*
  The first heading in the doc, with its index among the doc's top-level nodes.
*/
export function findFirstHeading(text: TextDoc): { index: number; heading: HeadingNode } | undefined {
  const index = text.content.findIndex((node) => node.type === "heading");
  const node = text.content[index];
  return node !== undefined && node.type === "heading" ? { index, heading: node } : undefined;
}

export function headingPlainText(heading: HeadingNode): string {
  return (heading.content ?? [])
    .map((inline) => (inline.type === "text" ? inline.text : " "))
    .join("")
    .trim();
}

function pixelValue(fontSize: string): number {
  return Number.parseInt(fontSize, 10);
}

function runFontSize(inline: InlineNode): number | undefined {
  if (inline.type !== "text") {
    return undefined;
  }
  const textStyle = inline.marks?.find((mark) => mark.type === "textStyle");
  const fontSize = textStyle?.type === "textStyle" ? textStyle.attrs.fontSize : undefined;
  return fontSize === undefined ? undefined : pixelValue(fontSize);
}

/*
  The heading's displayed size: the largest fontSize mark on its runs, or the
  renderer's size for its level when no run carries one. The largest run
  decides because it is the one that wraps first.
*/
export function headingFontSize(heading: HeadingNode): number {
  const levelDefault = pixelValue(HEADING_FONT_SIZES[heading.attrs.level]);
  const runSizes = (heading.content ?? []).map((inline) => runFontSize(inline) ?? levelDefault);
  return runSizes.length === 0 ? levelDefault : Math.max(...runSizes);
}

function horizontalPadding(padding: { paddingLeft: number; paddingRight: number }): number {
  return padding.paddingLeft + padding.paddingRight;
}

/*
  The inner width of a container (section or column) its children are laid
  out in, in px, or null when the chain up to a section is broken. A
  section gives its content width less its side padding. A column takes its
  share of its row's inner width (the row's own side padding off, and its
  gap between columns) less its own padding. Rows may nest inside columns,
  so a column's row is measured inside whatever container holds it.
*/
function getContainerInnerWidth({
  document,
  container,
  globals,
}: {
  document: EmailDocument;
  container: Block;
  globals: GlobalStyles | undefined;
}): number | null {
  if (container.type === "section") {
    const section = resolveBlockStyles(globals, container);
    return section.contentWidth - horizontalPadding(section);
  }
  if (container.type !== "column" || container.parentId === null) {
    return null;
  }
  const row: Block | undefined = document[container.parentId];
  if (row?.type !== "row" || row.parentId === null) {
    return null;
  }
  const rowHost: Block | undefined = document[row.parentId];
  const hostWidth = rowHost === undefined ? null : getContainerInnerWidth({ document, container: rowHost, globals });
  if (hostWidth === null) {
    return null;
  }
  const rowStyles = resolveBlockStyles(globals, row);
  const columnCount = Math.max(1, row.childrenIds.length);
  const rowWidth = hostWidth - horizontalPadding(rowStyles) - (rowStyles.gap ?? 0) * (columnCount - 1);
  const { width, widthPercent } = container.properties;
  const columnOuterWidth =
    typeof width === "number" ? Math.min(width, rowWidth) : (rowWidth * (widthPercent ?? 100 / columnCount)) / 100;
  return columnOuterWidth - horizontalPadding(resolveBlockStyles(globals, container));
}

/*
  The width the text block's content gets, in px: the inner width of the
  section or column it sits in (see getContainerInnerWidth), less the text
  block's own side padding.
*/
export function estimateTextBlockMeasure({
  document,
  block,
  globals,
}: {
  document: EmailDocument;
  block: TextBlock;
  globals: GlobalStyles | undefined;
}): number {
  const blockPadding = horizontalPadding(resolveBlockStyles(globals, block));
  const parent: Block | undefined = document[block.parentId];
  const containerWidth =
    parent === undefined ? null : getContainerInnerWidth({ document, container: parent, globals });
  if (containerWidth === null) {
    return 0;
  }
  return Math.max(0, Math.floor(containerWidth - blockPadding));
}

export interface HeadingFitPlan {
  currentFontSize: number;
  currentLineCount: number;
  fittedFontSize: number;
  /*
    True when the heading already holds the line budget at its current size.
    False with no nextText means it is too long to fit even at the ladder's
    floor, and the action has nothing to offer.
  */
  isFitting: boolean;
  /*
    The doc with the fitted size applied; undefined when nothing would change.
  */
  nextText: TextDoc | undefined;
}

function withFontSize(marks: TextMark[] | undefined, fontSize: number): TextMark[] {
  const size = `${fontSize}px`;
  const existing = marks ?? [];
  const hasTextStyle = existing.some((mark) => mark.type === "textStyle");
  if (!hasTextStyle) {
    return [...existing, { type: "textStyle", attrs: { fontSize: size } }];
  }
  return existing.map((mark) =>
    mark.type === "textStyle" ? { ...mark, attrs: { ...mark.attrs, fontSize: size } } : mark,
  );
}

/*
  The doc with every run of the heading at `index` set to `fontSize`.
*/
export function applyHeadingFontSize({
  text,
  index,
  fontSize,
}: {
  text: TextDoc;
  index: number;
  fontSize: number;
}): TextDoc {
  return {
    ...text,
    content: text.content.map((node, nodeIndex) => {
      if (nodeIndex !== index || node.type !== "heading") {
        return node;
      }
      return {
        ...node,
        content: node.content?.map((inline) =>
          inline.type === "text" ? { ...inline, marks: withFontSize(inline.marks, fontSize) } : inline,
        ),
      };
    }),
  };
}

/*
  What fitting the block's first heading to `maxLines` would do, or undefined
  when the block has no heading with text.
*/
export function planHeadingFit({
  text,
  measure,
  maxLines,
}: {
  text: TextDoc;
  measure: number;
  maxLines: HeadingFitLines;
}): HeadingFitPlan | undefined {
  const found = findFirstHeading(text);
  if (found === undefined || measure <= 0) {
    return undefined;
  }
  const plainText = headingPlainText(found.heading);
  if (plainText.length === 0) {
    return undefined;
  }
  const currentFontSize = headingFontSize(found.heading);
  const currentLineCount = estimateHeadlineLineCount({ text: plainText, fontSize: currentFontSize, measure });
  const fittedFontSize = fitDisplayHeadlineFontSize({
    text: plainText,
    maxFontSize: currentFontSize,
    measure,
    maxLines,
  });
  const isFitting = fittedFontSize === currentFontSize && currentLineCount <= maxLines;
  return {
    currentFontSize,
    currentLineCount,
    fittedFontSize,
    isFitting,
    nextText:
      fittedFontSize < currentFontSize
        ? applyHeadingFontSize({ text, index: found.index, fontSize: fittedFontSize })
        : undefined,
  };
}
