import {
  ancestors,
  chainValue,
  findSections,
  pxOf,
  styleOf,
  textOf,
  visibleTextNodes,
  type El,
  type Parsed,
} from "./html";
import {
  aspectOf,
  columnCells,
  innerWidth,
  pad,
  sectionColors,
  isSameColor,
} from "./structure";

/*
  Layout reads behind the rhythm, mask and text-row rules: image mask shapes,
  how full a text column is next to its picture, the alignment of each band
  and the vertical gap between sections. Inline styles only, like the rest of
  the judge, so every number here is an estimate from declared sizes.
*/

/*
  ---------------------------------------------------------------------------
  Image mask shapes
  ---------------------------------------------------------------------------
*/

/*
  A non-rectangular cut. A uniform radius (a rounded rectangle, "soft") is a
  rectangle with softened corners, not a mask.
*/
export type MaskShape = "circle" | "pill" | "arch" | "leaf" | "tab" | "drop";

/*
  A corner counts as "cut" when its radius is at least half of the largest
  one and the largest is clearly more than a softened corner.
*/
const MIN_CUT_RADIUS_PX = 20;

function cornerValues(radius: string): { value: number; unit: string }[] {
  const tokens = (radius.split("/")[0] ?? "")
    .trim()
    .split(/\s+/)
    .map((token) => /^(\d+(?:\.\d+)?)(px|%)?$/.exec(token))
    .map((match) =>
      match?.[1] === undefined
        ? { value: 0, unit: "px" }
        : { value: Number.parseFloat(match[1]), unit: match[2] ?? "px" },
    );
  const [a, b, c, d] = tokens;
  if (a === undefined) return [];
  return [a, b ?? a, c ?? a, d ?? b ?? a];
}

/*
  The renderer draws every shape as four corner radii in CSS order (top-left,
  top-right, bottom-right, bottom-left): circle 50%, pill 9999px, arches two
  adjacent large corners, leaf two opposite ones, tab one and drop three.
  Turned shapes are the same family.
*/
export function classifyBorderRadius(radius: string): MaskShape | null {
  const corners = cornerValues(radius);
  if (corners.length !== 4) return null;
  const isUniform = corners.every(
    (corner) =>
      corner.value === corners[0]!.value && corner.unit === corners[0]!.unit,
  );
  if (isUniform) {
    const first = corners[0]!;
    if (first.unit === "%" && first.value >= 50) return "circle";
    if (first.unit === "px" && first.value >= 999) return "pill";
    return null;
  }
  const pixels = corners.map((corner) =>
    corner.unit === "%" ? corner.value * 4 : corner.value,
  );
  const largest = Math.max(...pixels);
  if (largest < MIN_CUT_RADIUS_PX) return null;
  const cut = pixels.map((value) => value >= largest / 2);
  const count = cut.filter(Boolean).length;
  if (count === 1) return "tab";
  if (count === 3) return "drop";
  if (count === 2) return cut[0] === cut[2] ? "leaf" : "arch";
  return null;
}

/*
  The mask on an image: its own border-radius, else the link or cell around it
  (up to two wrappers up).
*/
export function maskShapeOf(image: El): MaskShape | null {
  for (const el of [image, ...ancestors(image).slice(0, 2)]) {
    const radius = styleOf(el)["border-radius"];
    if (radius === undefined) continue;
    const shape = classifyBorderRadius(radius);
    if (shape !== null) return shape;
  }
  return null;
}

/*
  The place an image sits: its row of side-by-side columns, else its section.
  Three arches in one grid row are one treatment; the same leaf on three
  stacked rows is the same trick three times.
*/
export function placeOf(parsed: Parsed, image: El): El {
  const row = ancestors(image).find(
    (el) => el.name === "tr" && columnCells(el).length >= 2,
  );
  if (row !== undefined) return row;
  const sections = findSections(parsed);
  return (
    ancestors(image).find((el) => sections.includes(el)) ?? image
  );
}

/*
  A STACKED LIST is one place too. circle-list sets a small circle beside
  each item's copy, one row per item: the circles run down one side of one
  section the way a grid's tiles run across one row. An image counts as a
  list thumbnail when its column is narrow (at most LIST_THUMBNAIL_PERCENT
  of the row) and it is not the only one of its shape in that column
  position of the section. A zigzag of wide pictures (left, right, left)
  stays one place per row.
*/
const LIST_THUMBNAIL_PERCENT = 40;

function listPlaceKey({ parsed, image, place }: { parsed: Parsed; image: El; place: El }): string | null {
  if (place.name !== "tr") return null;
  const cells = columnCells(place);
  const cell = cells.find((candidate) => candidate === image || ancestors(image).includes(candidate));
  if (cell === undefined) return null;
  const width = Number.parseFloat(styleOf(cell)["width"] ?? "");
  if (Number.isNaN(width) || width > LIST_THUMBNAIL_PERCENT) return null;
  const section = ancestors(place).find((el) => findSections(parsed).includes(el));
  if (section === undefined) return null;
  return `${parsed.elements.indexOf(section)}:${cells.indexOf(cell)}`;
}

export interface MaskUse {
  shape: MaskShape;
  images: El[];
  places: number;
}

export function maskUses(parsed: Parsed, images: readonly El[]): MaskUse[] {
  const byShape = new Map<MaskShape, El[]>();
  for (const image of images) {
    const shape = maskShapeOf(image);
    if (shape === null) continue;
    byShape.set(shape, [...(byShape.get(shape) ?? []), image]);
  }
  return [...byShape].map(([shape, shaped]) => {
    const places = shaped.map((image) => placeOf(parsed, image));
    const listKeys = shaped.map((image, index) => listPlaceKey({ parsed, image, place: places[index]! }));
    const keys = shaped.map((_, index) => {
      const listKey = listKeys[index];
      const isList = listKey !== null && listKeys.filter((key) => key === listKey).length >= 2;
      return isList ? `list:${listKey}` : places[index]!;
    });
    return { shape, images: shaped, places: new Set(keys).size };
  });
}

/*
  ---------------------------------------------------------------------------
  Text rows
  ---------------------------------------------------------------------------
*/

const GLYPH_WIDTH = 0.5;
const DEFAULT_FONT_PX = 16;
const DEFAULT_LINE_HEIGHT = 1.5;
const BUTTON_PX = 48;
const DEFAULT_PHOTO_ASPECT = 4 / 3;

function lineHeightPx(el: El, size: number): number {
  const value = chainValue(el, "line-height");
  const px = pxOf(value);
  if (px !== null) return px;
  const multiplier = Number.parseFloat(value ?? "");
  return Number.isNaN(multiplier) || multiplier <= 0 || multiplier > 4
    ? size * DEFAULT_LINE_HEIGHT
    : size * multiplier;
}

/*
  Estimated height of the text in a column of the given width: wrapped lines
  of every visible text node at its own size and line height, plus a button.
*/
export function textHeightPx(column: El, widthPx: number): number {
  let total = 0;
  for (const { text, parent } of visibleTextNodes(column)) {
    const size = pxOf(chainValue(parent, "font-size")) ?? DEFAULT_FONT_PX;
    const perLine = Math.max(8, widthPx / (size * GLYPH_WIDTH));
    total += Math.ceil(text.length / perLine) * lineHeightPx(parent, size);
  }
  const hasButton = [column, ...descendants(column)].some(
    (el) =>
      el.name === "a" &&
      /padding/.test(el.attribs.style ?? "") &&
      (styleOf(el)["background-color"] ?? "").length > 0,
  );
  return total + (hasButton ? BUTTON_PX : 0);
}

function descendants(root: El): El[] {
  const out: El[] = [];
  function visit(node: El): void {
    for (const child of node.children)
      if ("attribs" in child) {
        out.push(child as El);
        visit(child as El);
      }
  }
  visit(root);
  return out;
}

export interface SparseRow {
  row: El;
  fill: number;
}

/*
  Rows of a picture beside text whose text covers well under the picture's
  height: a short caption in a tall half-empty row. Fill is the estimated text
  height over the picture's height. A thumbnail (a picture column narrower
  than minPhotoShare of the row) is skipped: short copy beside a small photo
  reads as a list item, not a half-empty row.
*/
export function sparseImageTextRows(
  parsed: Parsed,
  {
    isCounted,
    maxFill,
    minPhotoShare = 0,
  }: {
    isCounted: (img: El) => boolean;
    maxFill: number;
    minPhotoShare?: number;
  },
): SparseRow[] {
  const out: SparseRow[] = [];
  for (const row of parsed.elements) {
    if (row.name !== "tr") continue;
    const columns = columnCells(row);
    if (columns.length !== 2) continue;
    const imagesOf = (column: El) =>
      descendants(column).filter((el) => el.name === "img" && isCounted(el));
    const photoColumn = columns.find(
      (column) =>
        imagesOf(column).length === 1 &&
        visibleTextNodes(column).length === 0,
    );
    const copyColumn = columns.find(
      (column) =>
        column !== photoColumn &&
        imagesOf(column).length === 0 &&
        visibleTextNodes(column).length > 0,
    );
    if (photoColumn === undefined || copyColumn === undefined) continue;
    const image = imagesOf(photoColumn)[0]!;
    const photoWidth = innerWidth(photoColumn);
    const copyWidth = innerWidth(copyColumn);
    if (photoWidth < minPhotoShare * (photoWidth + copyWidth)) continue;
    const photoHeight = photoWidth / (aspectOf(image) ?? DEFAULT_PHOTO_ASPECT);
    if (photoHeight <= 0) continue;
    const fill = textHeightPx(copyColumn, copyWidth) / photoHeight;
    if (fill < maxFill) out.push({ row, fill });
  }
  return out;
}

function isLeafCell(el: El): boolean {
  return (
    el.name === "td" &&
    el.attribs["data-id"] === "__react-email-column" &&
    !descendants(el).some(
      (child) =>
        child.name === "td" &&
        child.attribs["data-id"] === "__react-email-column",
    )
  );
}

function isInColumns(el: El): boolean {
  return ancestors(el).some(
    (ancestor) => ancestor.name === "tr" && columnCells(ancestor).length >= 2,
  );
}

/*
  Runs of full-width items stacked one under another, each a heading and a
  line of text that fills under maxLineShare of the row: a list that would
  read better as columns. Plain rules and spacing between items do not break
  a run.
*/
export function shortStackedItems(
  parsed: Parsed,
  maxLineShare: number,
): El[][] {
  const runs: El[][] = [];
  for (const section of findSections(parsed)) {
    let run: El[] = [];
    const cells = parsed.elements.filter(
      (el) =>
        isLeafCell(el) && ancestors(el).includes(section) && !isInColumns(el),
    );
    for (const cell of cells) {
      const nodes = visibleTextNodes(cell);
      if (nodes.length === 0) {
        const isRuleOrSpacer = descendants(cell).every(
          (el) => el.name === "hr" || el.name === "p" || el.name === "br",
        );
        if (isRuleOrSpacer) continue;
        if (run.length > 0) runs.push(run);
        run = [];
        continue;
      }
      const isHeadingNode = (parent: El) =>
        [parent, ...ancestors(parent)].some((el) => /^h[2-6]$/.test(el.name));
      const hasHeading = nodes.some(({ parent }) => isHeadingNode(parent));
      const hasBody = nodes.some(({ parent }) => !isHeadingNode(parent));
      const width = innerWidth(cell);
      const isShort = nodes.every(({ text, parent }) => {
        const size = pxOf(chainValue(parent, "font-size")) ?? DEFAULT_FONT_PX;
        const perLine = width / (size * GLYPH_WIDTH);
        return text.length < perLine * maxLineShare;
      });
      if (hasHeading && hasBody && isShort) run.push(cell);
      else {
        if (run.length > 0) runs.push(run);
        run = [];
      }
    }
    if (run.length > 0) runs.push(run);
  }
  return runs;
}

/*
  ---------------------------------------------------------------------------
  Alignment
  ---------------------------------------------------------------------------
*/

export type Alignment = "left" | "center" | "right";

function alignmentOfText(parent: El): Alignment {
  const value = (chainValue(parent, "text-align") ?? "left").toLowerCase();
  if (value === "center") return "center";
  if (value === "right" || value === "end") return "right";
  return "left";
}

/*
  The alignment of each band a reader scans, top to bottom, header and footer
  excluded: a picture beside text anchors to the picture's side, a grid of
  pictures to the center, a full-width block of text to its text-align.
  Full-width pictures, rules and spacers are neutral. Repeats collapse.
*/
export function alignmentSequence(
  parsed: Parsed,
  isCounted: (img: El) => boolean,
): Alignment[] {
  const sections = findSections(parsed).slice(1, -1);
  const out: Alignment[] = [];
  const push = (alignment: Alignment) => {
    if (out.at(-1) !== alignment) out.push(alignment);
  };
  for (const section of sections) {
    const seenRows = new Set<El>();
    for (const el of parsed.elements) {
      if (!ancestors(el).includes(section)) continue;
      if (el.name === "tr" && columnCells(el).length >= 2) {
        if (ancestors(el).some((ancestor) => seenRows.has(ancestor))) continue;
        seenRows.add(el);
        const columns = columnCells(el);
        const withImage = columns.map((column) =>
          descendants(column).some(
            (child) => child.name === "img" && isCounted(child),
          ),
        );
        const withText = columns.map(
          (column) => visibleTextNodes(column).length > 0,
        );
        const imageCount = withImage.filter(Boolean).length;
        if (imageCount >= 2) push("center");
        else if (imageCount === 1 && withText.some(Boolean))
          push(withImage[0] === true ? "left" : "right");
        continue;
      }
      if (!isLeafCell(el) || isInColumns(el)) continue;
      const nodes = visibleTextNodes(el);
      const first = nodes[0];
      if (first !== undefined) push(alignmentOfText(first.parent));
    }
  }
  return out;
}

/*
  Places where three bands in a row each sit on a different side: left,
  center and right in some order.
*/
export function alignmentZigzags(sequence: readonly Alignment[]): number {
  let count = 0;
  for (let index = 0; index + 2 < sequence.length; index += 1)
    if (new Set(sequence.slice(index, index + 3)).size === 3) count += 1;
  return count;
}

/*
  ---------------------------------------------------------------------------
  Vertical rhythm
  ---------------------------------------------------------------------------
*/

function sectionCell(section: El): El | null {
  const row = section.children
    .flatMap((child) => ("children" in child ? (child.children as El[]) : []))
    .find((child) => "attribs" in child && child.name === "tr");
  const cell = row?.children.find(
    (child) => "attribs" in child && (child as El).name === "td",
  );
  return cell === undefined ? null : (cell as El);
}

function isSpacerCell(cell: El): boolean {
  return (
    visibleTextNodes(cell).length === 0 &&
    !descendants(cell).some((el) => el.name === "img" || el.name === "hr")
  );
}

/*
  White space at one end of a run of block cells: the spacer cells there
  (their declared height) plus the padding of the first content cell met.
*/
function edgeSpace(cells: readonly El[], side: "top" | "bottom"): number {
  const ordered = side === "bottom" ? [...cells].reverse() : cells;
  let total = 0;
  for (const cell of ordered) {
    if (isSpacerCell(cell)) {
      total += pxOf(styleOf(cell).height) ?? 0;
      continue;
    }
    return total + pad(cell, side);
  }
  return total;
}

/*
  The white space at the top or bottom edge of a section's content. Where the
  edge is a row of columns, the column that reaches the edge (the least
  space) sets it: a picture that fills the row sits flush with the edge.
*/
function sectionEdgeSpace(
  section: El,
  { parsed, side }: { parsed: Parsed; side: "top" | "bottom" },
): number | null {
  const cells = parsed.elements.filter(
    (el) => isLeafCell(el) && ancestors(el).includes(section),
  );
  const content = cells.filter((cell) => !isSpacerCell(cell));
  const edge = side === "bottom" ? content.at(-1) : content[0];
  if (edge === undefined) return null;
  const row = ancestors(edge).find(
    (el) =>
      el.name === "tr" &&
      columnCells(el).length >= 2 &&
      ancestors(el).includes(section),
  );
  if (row === undefined) {
    const index = cells.indexOf(edge);
    const run =
      side === "bottom" ? cells.slice(index) : cells.slice(0, index + 1);
    return edgeSpace(run, side);
  }
  const perColumn = columnCells(row).map((column) =>
    edgeSpace(
      cells.filter((cell) => ancestors(cell).includes(column)),
      side,
    ),
  );
  const below =
    side === "bottom"
      ? cells.slice(cells.indexOf(edge) + 1).filter(
          (cell) => !ancestors(cell).includes(row),
        )
      : [];
  return (
    Math.min(...perColumn) +
    below.reduce((total, cell) => total + (pxOf(styleOf(cell).height) ?? 0), 0)
  );
}

export interface SectionGap {
  above: El;
  below: El;
  gapPx: number;
}

/*
  The white space between two adjacent body sections that share a background
  (a band of another color separates by itself): the upper section's bottom
  padding and the space under its last block, plus the lower section's top
  padding and the space over its first block. Spacer blocks count. The header
  and footer, sections with no text and sections that open on a rule are
  skipped.
*/
export function sectionGaps(parsed: Parsed): SectionGap[] {
  const sections = findSections(parsed)
    .slice(1, -1)
    .filter((section) => textOf(section).length > 0);
  const out: SectionGap[] = [];
  for (let index = 0; index + 1 < sections.length; index += 1) {
    const above = sections[index]!;
    const below = sections[index + 1]!;
    const aboveColor = sectionColors(above).inner;
    const belowColor = sectionColors(below).inner;
    if (
      aboveColor !== null &&
      belowColor !== null &&
      !isSameColor(aboveColor, belowColor)
    )
      continue;
    const aboveCell = sectionCell(above);
    const belowCell = sectionCell(below);
    const aboveSpace = sectionEdgeSpace(above, { parsed, side: "bottom" });
    const belowSpace = sectionEdgeSpace(below, { parsed, side: "top" });
    if (
      aboveCell === null ||
      belowCell === null ||
      aboveSpace === null ||
      belowSpace === null
    )
      continue;
    const gapPx =
      pad(aboveCell, "bottom") +
      aboveSpace +
      pad(belowCell, "top") +
      belowSpace;
    out.push({ above, below, gapPx });
  }
  return out;
}

export interface RuleSpacing {
  rule: El;
  abovePx: number;
  belowPx: number;
}

function sectionOf(cell: El, sections: readonly El[]): El | undefined {
  return sections.find((section) => ancestors(cell).includes(section));
}

/*
  The white space on each side of every plain divider (an hr) that has copy
  above it and a heading right below it: the divider block's own padding,
  spacer blocks, the padding of the neighbouring block and, where the
  neighbour is in another section, both sections' paddings.
*/
export function ruleSpacing(parsed: Parsed): RuleSpacing[] {
  const sections = findSections(parsed);
  const cells = parsed.elements.filter(isLeafCell);
  const out: RuleSpacing[] = [];
  function spaceTo(
    from: number,
    step: 1 | -1,
  ): { space: number; cell: El } | null {
    const origin = cells[from]!;
    let space = 0;
    for (let index = from + step; index >= 0 && index < cells.length; index += step) {
      const cell = cells[index]!;
      if (isSpacerCell(cell)) {
        space += pxOf(styleOf(cell).height) ?? 0;
        continue;
      }
      space += pad(cell, step === 1 ? "top" : "bottom");
      const here = sectionOf(origin, sections);
      const there = sectionOf(cell, sections);
      if (here !== there) {
        const hereCell = here === undefined ? null : sectionCell(here);
        const thereCell = there === undefined ? null : sectionCell(there);
        space +=
          (hereCell === null ? 0 : pad(hereCell, step === 1 ? "bottom" : "top")) +
          (thereCell === null ? 0 : pad(thereCell, step === 1 ? "top" : "bottom"));
      }
      return { space, cell };
    }
    return null;
  }
  cells.forEach((cell, index) => {
    const rule = descendants(cell).find((el) => el.name === "hr");
    if (rule === undefined || visibleTextNodes(cell).length > 0) return;
    const above = spaceTo(index, -1);
    const below = spaceTo(index, 1);
    if (above === null || below === null) return;
    if (visibleTextNodes(above.cell).length === 0) return;
    const opensOnHeading = descendants(below.cell).some((el) =>
      /^h[1-6]$/.test(el.name),
    );
    if (!opensOnHeading) return;
    out.push({
      rule,
      abovePx: above.space + pad(cell, "top"),
      belowPx: below.space + pad(cell, "bottom"),
    });
  });
  return out;
}

/*
  The size of the largest visible heading and the most common size of body
  text (words in paragraphs and list items outside headings).
*/
export function headingAndBodySizes(parsed: Parsed): {
  headingPx: number | null;
  bodyPx: number | null;
} {
  let headingPx: number | null = null;
  const bodyWords = new Map<number, number>();
  for (const { text, parent } of visibleTextNodes(parsed)) {
    const chain = [parent, ...ancestors(parent)];
    const size = pxOf(chainValue(parent, "font-size"));
    if (size === null) continue;
    if (chain.some((el) => /^h[1-6]$/.test(el.name)))
      headingPx = Math.max(headingPx ?? 0, size);
    else if (chain.some((el) => el.name === "p" || el.name === "li")) {
      const words = text.split(/\s+/).length;
      bodyWords.set(size, (bodyWords.get(size) ?? 0) + words);
    }
  }
  const body = [...bodyWords].sort((a, b) => b[1] - a[1])[0];
  return { headingPx, bodyPx: body?.[0] ?? null };
}
