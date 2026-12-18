import type { EmailTreeNode } from "../store/tree";
import { getIsFillingRow } from "./shape-crop";

/*
  PHONE RENDERING — the one place the renderer reaches for a <style> block.

  Everything else in the email is inline CSS. Two things cannot be expressed
  inline, because inline CSS has no idea how wide the screen is:

    1. A side-by-side row whose columns carry running text. At a 375px phone
       a two-column feature row leaves ~140px per column: long words break
       mid-word and a heading stacks one word per line. Those rows stack.
    2. Display-size text (40px and up). A headline that sets in three lines
       at 600px sets in six at 375px. Those sizes step down.

  WHY A MEDIA QUERY AND NOT FLUID HYBRID COLUMNS. Can I Email (last tested
  2023-12) lists width-based @media as supported or partially supported in
  every client Flock checks: Apple Mail (macOS, iOS), Gmail (web, iOS,
  Android, mobile web), Outlook (Windows, Mac, iOS, Android, Outlook.com),
  Yahoo and Samsung Email. The gaps are Gmail apps signed into a non-Google
  account and Samsung Email on a Hotmail account. Hybrid columns would cover
  those too, but would replace every row's table markup — and the desktop
  rendering with it — for the sake of that sliver, and would wrap three
  equal columns two-plus-one on a phone. So the media query is an
  enhancement on top of a base that is already safe:

    BASE (every client): columns are percentage-width table cells, images
    carry max-width:100%, and nothing in a row has a fixed pixel width (the
    divider inset is the one place that used to — see DividerBlockView). A
    client that ignores the <style> shows narrower side-by-side columns and
    full-size headlines, never a sideways scroll.

    ENHANCEMENT (clients that read the <style>): the rules below, keyed on
    classes, with !important so they beat the inline styles.

  DETERMINISTIC. Which rows stack and which sizes step down is decided from
  the document alone (no measuring, no model), so the same document always
  renders the same HTML, and a document with neither emits no <style> at all
  — byte-identical to the renderer before this existed.
*/

/*
  The phone breakpoint. 480px covers every phone in portrait and stays clear
  of the 600px desktop measure, where nothing should change.
*/
export const MOBILE_BREAKPOINT_PX = 480;

/*
  The opening of the renderer's phone rules, exactly as written into the
  head. The pre-send compatibility check looks for it to tell the
  renderer's own @media apart from anything else.
*/
export const MOBILE_MEDIA_QUERY = `@media only screen and (max-width:${MOBILE_BREAKPOINT_PX}px)`;

/*
  A column whose text runs at least this many characters reads as running
  copy rather than a label, so its row stacks on phones. Product cards and
  value props (a name, a price, "Shop now") sit well under it and keep their
  side-by-side grid, which reads fine at phone widths.
*/
export const STACKING_TEXT_LENGTH = 100;

/*
  Text at or above this size is display type and steps down on phones.
*/
export const DISPLAY_FONT_SIZE_PX = 40;

/*
  Phone sizes: five-eighths of the desktop size, never below 32px, so a 64px
  headline sets at 40px and a 44px one at 32px — still clearly the headline,
  about two-thirds of the lines it took before.
*/
const MOBILE_DISPLAY_SCALE = 0.625;
const MOBILE_DISPLAY_MIN_PX = 32;

export const MOBILE_STACK_CLASS = "flock-stack";
export const MOBILE_STACK_GAP_CLASS = "flock-stack-gap";
export const MOBILE_GUTTER_CLASS = "flock-gutter";
export const MOBILE_FILL_ROW_CLASS = "flock-fill-row";
/*
  A row's columns placed as a group (row `align`) shrink to fit on a
  desktop; once they stack, the group fills the width like any other row.
*/
export const MOBILE_STACK_GROUP_CLASS = "flock-stack-group";

/*
  FILL-ROW IMAGES ON PHONES. An image cropped to fill its row's height
  (image block `fillRow`) is cut to the proportion of that row: often a
  portrait, and as tall as 1:4 beside a long column of copy. Once the row
  stacks, the image spans the phone's width, and that proportion would make
  it a screen-tall sliver. Decision: cap its height at 420px, about a 4:5
  portrait at a phone's content width, and let its width give way
  (width:auto under max-width and max-height keeps the proportion in every
  client, with no object-fit, which Gmail lacks). Fill crops at 4:5 or
  wider are unaffected; taller ones show narrower, aligned as on desktop.
  A second, phone-proportioned file was the alternative, but it would
  double the image's downloads and markup for the sake of a rare case.
*/
export const MOBILE_FILL_ROW_MAX_HEIGHT_PX = 420;

/*
  The space between two columns once they sit one above the other.
*/
export const MOBILE_STACK_GAP_PX = 24;

/*
  How a column of a stacking row behaves on a phone:
    "gutter"  a column holding nothing but spacers — the desktop gap between
              columns. Stacked it would only add an arbitrary strip, so it
              is hidden and the gap class spaces the columns instead.
    "gap"     a content column with more content below it: full width, with
              a fixed gap underneath. The gap is a margin, not padding, so
              a column painted with a photo does not paint over it.
    "flush"   a content column with more content below it whose own last
              block already ends with at least the gap's worth of bottom
              padding: full width, no extra gap. Adding one would double the
              space (a button's 24px inset plus a 24px gap read as a hole).
    "last"    the final content column: full width, its own padding.
*/
export type MobileColumnRole = "gutter" | "gap" | "flush" | "last" | "tight";

/*
  A stacked mosaic spaces its pieces by the one gap the mosaic uses on a
  desktop (the template's gutter), so the lead sits the same distance above
  the tiles as the tiles sit from each other. Role "tight".
*/
export const MOBILE_MOSAIC_GAP_PX = 10;
export const MOBILE_STACK_TIGHT_CLASS = "flock-stack-tight";

/*
  Spacers alone do not make a gutter: a column can paint a photo (or a color)
  behind a spacer that only gives it height — that is a picture, and it stays.
  The desktop gutter (see resolveColumnStylesInRow in ./styles) skips these
  too: a row that already spaces its columns with one needs no second gap.
*/
export function isGutterColumn(column: EmailTreeNode): boolean {
  const { block } = column;
  const isPainted =
    block.type === "column" &&
    (block.properties.backgroundImageUrl !== undefined || block.properties.backgroundColor !== undefined);
  /*
    An empty column is a drop zone waiting for content (only the canvas sees
    one; export strips it), not a gutter.
  */
  return (
    !isPainted &&
    column.children.length > 0 &&
    column.children.every((child) => child.block.type === "spacer")
  );
}

/*
  `trailingInsetOf` gives the bottom padding a column already closes on, in
  pixels (its own plus its last block's). The renderer supplies it, because
  only it resolves styles against the theme.
*/
export function mobileColumnRoles(
  row: EmailTreeNode,
  trailingInsetOf: (column: EmailTreeNode) => number = () => 0,
): Map<string, MobileColumnRole> {
  const columns = row.children.filter((child) => child.block.type === "column");
  const contentColumns = columns.filter((column) => !isGutterColumn(column));
  const lastContentId = contentColumns.at(-1)?.block.id;
  function roleOf(column: EmailTreeNode): MobileColumnRole {
    if (isGutterColumn(column)) {
      return "gutter";
    }
    if (column.block.id === lastContentId) {
      return "last";
    }
    if (getIsMosaicRow(columns)) {
      return "tight";
    }
    return trailingInsetOf(column) >= MOBILE_STACK_GAP_PX ? "flush" : "gap";
  }
  return new Map(columns.map((column) => [column.block.id, roleOf(column)]));
}

export function mobileColumnClass(role: MobileColumnRole): string {
  switch (role) {
    case "gutter":
      return MOBILE_GUTTER_CLASS;
    case "gap":
      return `${MOBILE_STACK_CLASS} ${MOBILE_STACK_GAP_CLASS}`;
    case "tight":
      return `${MOBILE_STACK_CLASS} ${MOBILE_STACK_TIGHT_CLASS}`;
    case "flush":
    case "last":
      return MOBILE_STACK_CLASS;
  }
}

export function mobileDisplayFontSize(fontSizePx: number): number {
  return Math.max(MOBILE_DISPLAY_MIN_PX, Math.round(fontSizePx * MOBILE_DISPLAY_SCALE));
}

/*
  "64px" → 64, or undefined for anything that is not a whole pixel value.
*/
function parsePixels(fontSize: string): number | undefined {
  const match = /^(\d+)px$/.exec(fontSize);
  return match === null ? undefined : Number(match[1]);
}

/*
  The class a text run of this size carries, or undefined below display size.
  One class per size, so each steps down by its own amount.
*/
export function displayFontClass(fontSize: string): string | undefined {
  const pixels = parsePixels(fontSize);
  return pixels !== undefined && pixels >= DISPLAY_FONT_SIZE_PX ? `flock-display-${pixels}` : undefined;
}

function textLengthOf(node: EmailTreeNode): number {
  const { block } = node;
  const ownLength =
    block.type === "text"
      ? block.properties.text.content.reduce(
          (total, textNode) =>
            total +
            (textNode.content ?? []).reduce(
              (nodeTotal, inline) => nodeTotal + (inline.type === "text" ? inline.text.length : 0),
              0,
            ),
          0,
        )
      : 0;
  return node.children.reduce((total, child) => total + textLengthOf(child), ownLength);
}

/*
  WORDS WIDER THAN A PHONE COLUMN. Three tiles side by side leave each about
  a third of a 375px phone: batch 04's Allbirds tiles broke "Eucalyptus"
  mid-word at heading size. A row of three or more columns stacks when any
  word in it is estimated wider than its column would be on a phone.
  Estimated from the document alone, like the rest of this file: a word's
  width is its length times a share of its font size (wide for headings,
  which are bold), the font size its own textStyle mark or the heading
  level's usual size.
*/
const PHONE_REFERENCE_CONTENT_PX = 375 - 48;
const HEADING_GLYPH_EM = 0.6;
const BODY_GLYPH_EM = 0.5;
const HEADING_SIZE_BY_LEVEL: Readonly<Record<number, number>> = { 1: 32, 2: 26, 3: 20, 4: 18, 5: 16, 6: 16 };
const BODY_SIZE_PX = 16;

function widestWordPx(node: EmailTreeNode): number {
  const { block } = node;
  let widest = 0;
  if (block.type === "text") {
    for (const textNode of block.properties.text.content) {
      const level = textNode.type === "heading" ? Number((textNode.attrs as { level?: number } | undefined)?.level ?? 2) : null;
      for (const inline of textNode.content ?? []) {
        if (inline.type !== "text") continue;
        const markSize = (inline.marks ?? [])
          .map((mark) => (mark.type === "textStyle" ? parsePixels(mark.attrs.fontSize ?? "") : undefined))
          .find((size) => size !== undefined);
        const size = markSize ?? (level === null ? BODY_SIZE_PX : (HEADING_SIZE_BY_LEVEL[level] ?? BODY_SIZE_PX));
        const em = level === null ? BODY_GLYPH_EM : HEADING_GLYPH_EM;
        for (const word of inline.text.split(/\s+/)) {
          /*
            Punctuation may hang past the edge; only the letters must fit.
          */
          const letters = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
          widest = Math.max(widest, letters.length * size * em);
        }
      }
    }
  }
  return node.children.reduce((max, child) => Math.max(max, widestWordPx(child)), widest);
}

/*
  The width a fit column takes on one line: its longest paragraph (fit
  cells do not wrap) or its button, plus its side padding.
*/
function fitWidthPx(node: EmailTreeNode): number {
  const { block } = node;
  let widest = 0;
  if (block.type === "text") {
    for (const textNode of block.properties.text.content) {
      let line = 0;
      for (const inline of textNode.content ?? []) {
        if (inline.type !== "text") continue;
        const markSize = (inline.marks ?? [])
          .map((mark) => (mark.type === "textStyle" ? parsePixels(mark.attrs.fontSize ?? "") : undefined))
          .find((size) => size !== undefined);
        line += inline.text.length * (markSize ?? BODY_SIZE_PX) * BODY_GLYPH_EM;
      }
      widest = Math.max(widest, line);
    }
  } else if (block.type === "button") {
    widest = block.properties.label.length * BODY_SIZE_PX * BODY_GLYPH_EM + 2 * (block.properties.horizontalPadding ?? 24);
  }
  const ownPadding =
    block.type === "column" ? Number(block.properties.paddingLeft ?? 0) + Number(block.properties.paddingRight ?? 0) : 0;
  return ownPadding + node.children.reduce((max, child) => Math.max(max, fitWidthPx(child)), widest);
}

/*
  Fixed and fit cells keep their width on a phone, so the open cells share
  what is left. When that share is narrower than an open cell's longest
  word, side by side would break words: the row stacks instead.
*/
/*
  A row's width on a phone: the side insets around it stay the same in
  pixels while the email narrows from 600 to 375. Unknown means the phone
  reference width, the content width of a plain section.
*/
const DESKTOP_EMAIL_PX = 600;
const PHONE_EMAIL_PX = 375;

export function phoneRowWidthPx(desktopAvailablePx: number | undefined): number {
  return desktopAvailablePx === undefined ? PHONE_REFERENCE_CONTENT_PX : PHONE_EMAIL_PX - (DESKTOP_EMAIL_PX - desktopAvailablePx);
}

function getHasSqueezedOpenColumn({ row, columns, phoneWidthPx }: { row: EmailTreeNode; columns: EmailTreeNode[]; phoneWidthPx: number }): boolean {
  const contentColumns = columns.filter((column) => !isGutterColumn(column));
  const widthOf = (column: EmailTreeNode) => (column.block.type === "column" ? column.block.properties.width : undefined);
  if (!contentColumns.some((column) => widthOf(column) !== undefined)) return false;
  const gap = row.block.type === "row" ? Number(row.block.properties.gap ?? 0) : 0;
  const settled = contentColumns.reduce((sum, column) => {
    const width = widthOf(column);
    return width === undefined ? sum : sum + (width === "fit" ? fitWidthPx(column) : width);
  }, gap * (contentColumns.length - 1));
  const openColumns = contentColumns.filter((column) => widthOf(column) === undefined);
  if (openColumns.length === 0) return settled > phoneWidthPx;
  const share = (phoneWidthPx - settled) / openColumns.length;
  return openColumns.some((column) => widestWordPx(column) > share);
}

function getHasWordWiderThanPhoneColumn(columns: EmailTreeNode[]): boolean {
  const contentColumns = columns.filter((column) => !isGutterColumn(column));
  if (contentColumns.length < 3) return false;
  return contentColumns.some((column) => {
    const percent =
      column.block.type === "column" && column.block.properties.widthPercent !== undefined
        ? column.block.properties.widthPercent
        : 100 / contentColumns.length;
    return widestWordPx(column) > (PHONE_REFERENCE_CONTENT_PX * percent) / 100;
  });
}

/*
  Does this row stack on phones? Only a row of two or more columns, and only
  when one of them carries running copy, a word too wide for a phone
  column, or a mosaic or arch layout.
*/
export function shouldStackRowOnMobile(row: EmailTreeNode, phoneWidthPx: number = PHONE_REFERENCE_CONTENT_PX): boolean {
  const columns = row.children.filter((child) => child.block.type === "column");
  return (
    columns.length > 1 &&
    (columns.some((column) => textLengthOf(column) >= STACKING_TEXT_LENGTH) ||
      getIsMosaicRow(columns) ||
      getIsArchedPhotoRow(columns) ||
      getHasWordWiderThanPhoneColumn(columns) ||
      getHasSqueezedOpenColumn({ row, columns, phoneWidthPx }))
  );
}

function isArchImage(node: EmailTreeNode): boolean {
  return (
    node.block.type === "image" &&
    (node.block.properties.shape === "arch-top" || node.block.properties.shape === "arch-bottom")
  );
}

function hasBlockOfType(node: EmailTreeNode, type: EmailTreeNode["block"]["type"]): boolean {
  return node.block.type === type || node.children.some((child) => hasBlockOfType(child, type));
}

/*
  Rows built around an arch-cut photo stack on phones whatever their copy
  length: short copy never reaches STACKING_TEXT_LENGTH, yet at phone width
  the pieces get too narrow to read.
    - An arch beside its copy and button (the hero-arch lead): side by side
      at 390px the headline breaks every word and the button label wraps
      inside a cramped button. Stacked, the photo leads and the copy gets
      the full width.
    - Three or more arch-topped photos, each over its caption (the
      image-trio row): a third of a phone leaves four-line captions about
      100px wide. Stacked, each photo keeps its own display width, centred,
      over a caption that reads in two lines.
  Photos with other shapes keep the general rule, so alternating photo rows
  (leaf shapes) and product grids stay side by side.
*/
function getIsArchedPhotoRow(columns: EmailTreeNode[]): boolean {
  const isArchBesideAction = columns.some(
    (column) =>
      column.children.length === 1 &&
      isArchImage(column.children[0]!) &&
      columns.some((other) => other !== column && hasBlockOfType(other, "button")),
  );
  const isArchTrio =
    columns.length >= 3 &&
    columns.every(
      (column) => column.children.some((child) => isArchImage(child)) && hasBlockOfType(column, "text"),
    );
  return isArchBesideAction || isArchTrio;
}

/*
  A mosaic: a column holding a fill-row picture beside a column of two or
  more pictures. The picture is cut to the height of the stack for ONE
  width, and the gaps between pieces are fixed pixels, so at any other
  width the two sides end at different heights. Stacked on a phone there is
  nothing left to misalign: the lead on top, then the tiles.
*/
function getIsMosaicRow(columns: EmailTreeNode[]): boolean {
  const imageCount = (node: EmailTreeNode): number =>
    node.children.filter((child) => child.block.type === "image").length;
  return columns.some(
    (column) =>
      hasFillRowImage(column) &&
      columns.some((other) => other !== column && imageCount(other) >= 2 && textLengthOf(other) === 0),
  );
}

function collectDisplaySizes(node: EmailTreeNode, sizes: Set<number>): void {
  const { block } = node;
  if (block.type === "text") {
    for (const textNode of block.properties.text.content) {
      for (const inline of textNode.content ?? []) {
        if (inline.type !== "text") {
          continue;
        }
        for (const mark of inline.marks ?? []) {
          if (mark.type === "textStyle" && mark.attrs.fontSize !== undefined) {
            const pixels = parsePixels(mark.attrs.fontSize);
            if (displayFontClass(mark.attrs.fontSize) !== undefined && pixels !== undefined) {
              sizes.add(pixels);
            }
          }
        }
      }
    }
  }
  for (const child of node.children) {
    collectDisplaySizes(child, sizes);
  }
}

function hasMosaicRow(node: EmailTreeNode): boolean {
  const columns = node.children.filter((child) => child.block.type === "column");
  return (node.block.type === "row" && getIsMosaicRow(columns)) || node.children.some((child) => hasMosaicRow(child));
}

/*
  Whether the phone rules are needed at all is decided without widths, so it
  assumes the narrowest phone row: a row that might stack gets its rules,
  and a document with no fixed or fit cells is decided exactly as before.
*/
const NARROWEST_PHONE_ROW_PX = 0;

function hasStackingRow(node: EmailTreeNode): boolean {
  return (
    (node.block.type === "row" && shouldStackRowOnMobile(node, NARROWEST_PHONE_ROW_PX)) ||
    node.children.some((child) => hasStackingRow(child))
  );
}

function hasStackingAlignedRow(node: EmailTreeNode): boolean {
  return (
    (node.block.type === "row" && node.block.properties.align !== undefined && shouldStackRowOnMobile(node, NARROWEST_PHONE_ROW_PX)) ||
    node.children.some((child) => hasStackingAlignedRow(child))
  );
}

function hasFillRowImage(node: EmailTreeNode): boolean {
  return (
    (node.block.type === "image" && getIsFillingRow(node.block.properties)) ||
    node.children.some((child) => hasFillRowImage(child))
  );
}

function hasStackingFillRowImage(node: EmailTreeNode): boolean {
  if (node.block.type === "row" && shouldStackRowOnMobile(node)) {
    return hasFillRowImage(node);
  }
  return node.children.some((child) => hasStackingFillRowImage(child));
}

/*
  The <style> body for this document, or undefined when nothing in it needs
  a phone rule — in which case the head stays exactly as it was.

  A stacked column drops its own horizontal padding (a desktop gutter between
  columns is meaningless once they sit one above the other, and would only
  inset each stacked part from the section's edges) and fills the width. Gutter columns are hidden and a fixed gap
  separates the stacked content columns instead.
*/
export function buildMobileStyles(root: EmailTreeNode): string | undefined {
  const rules: string[] = [];
  if (hasStackingRow(root)) {
    rules.push(
      `.${MOBILE_STACK_CLASS}{display:block!important;width:100%!important;box-sizing:border-box!important;padding-left:0!important;padding-right:0!important}`,
      `.${MOBILE_STACK_GAP_CLASS}{margin-bottom:${MOBILE_STACK_GAP_PX}px!important}`,
      `.${MOBILE_GUTTER_CLASS}{display:none!important}`,
    );
    if (hasStackingAlignedRow(root)) {
      rules.push(`.${MOBILE_STACK_GROUP_CLASS}{width:100%!important}`);
    }
    if (hasMosaicRow(root)) {
      rules.push(`.${MOBILE_STACK_TIGHT_CLASS}{margin-bottom:${MOBILE_MOSAIC_GAP_PX}px!important}`);
    }
  }
  if (hasStackingFillRowImage(root)) {
    rules.push(
      `.${MOBILE_STACK_CLASS} .${MOBILE_FILL_ROW_CLASS}{width:auto!important;max-width:100%!important;height:auto!important;max-height:${MOBILE_FILL_ROW_MAX_HEIGHT_PX}px!important}`,
    );
  }
  const sizes = new Set<number>();
  collectDisplaySizes(root, sizes);
  for (const size of [...sizes].sort((left, right) => right - left)) {
    rules.push(`.flock-display-${size}{font-size:${mobileDisplayFontSize(size)}px!important}`);
  }
  if (rules.length === 0) {
    return undefined;
  }
  return `${MOBILE_MEDIA_QUERY}{${rules.join("")}}`;
}
