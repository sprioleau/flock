import { parseColor, toHex, type Rgba } from "./color";
import {
  ancestors,
  backgroundImageUrl,
  describeImages,
  findSections,
  isHidden,
  maxWidthPx,
  styleOf,
  visibleTextNodes,
  type El,
  type Node,
  type Parsed,
} from "./html";

/*
  Structural reads shared by the variety, divider, grid and color rules. All of
  them come from inline styles and attributes; nothing here needs pixels.
*/

/*
  ---------------------------------------------------------------------------
  Images
  ---------------------------------------------------------------------------
*/

const DIVIDER_IMAGE =
  /\/d\/v1\/([a-z]+)-(?:down|up)-\d{1,3}-\d{1,2}-[0-9a-f]{6}-[0-9a-f]{6}/i;

/*
  The shape of a section-divider picture (the renderer points them at
  <origin>/d/v1/<shape>-<direction>-<depth>-<count>-<top>-<bottom>.png), or
  null when the src is not one.
*/
export function dividerShapeOf(src: string): string | null {
  return DIVIDER_IMAGE.exec(src)?.[1]?.toLowerCase() ?? null;
}

/*
  Flock serves resized photos from <origin>/i/<base64url JSON>/<hash>, where
  the JSON's "s" is the stored original. Two crops of one photo therefore have
  different URLs but the same "s", so the identity of an image is its source.
*/
export function imageIdentity(src: string): string {
  const match = /\/i\/([A-Za-z0-9_-]{16,})\//.exec(src);
  if (match?.[1] !== undefined) {
    try {
      const json = JSON.parse(
        Buffer.from(match[1], "base64url").toString("utf8"),
      ) as { s?: unknown };
      if (typeof json.s === "string" && json.s.length > 0) return json.s;
    } catch {
      /* not a Flock proxy URL after all */
    }
  }
  return src.trim();
}

export interface ContentImage {
  element: El;
  /*
    Same value for the same picture, even at another crop.
  */
  identity: string;
}

/*
  Pictures that carry the email's imagery: not logos, tracking pixels, section
  divider shapes, sample placeholders or pictures a pixel sidecar marked as
  flat color. Background images count too.
*/
export function contentImages(
  parsed: Parsed,
  isSample: (src: string) => boolean,
): ContentImage[] {
  const out: ContentImage[] = [];
  for (const image of describeImages(parsed)) {
    if (
      image.isTrackingPixel ||
      image.isLogo ||
      isSample(image.src) ||
      parsed.flatImages.has(image.src) ||
      dividerShapeOf(image.src) !== null
    )
      continue;
    out.push({ element: image.element, identity: imageIdentity(image.src) });
  }
  for (const el of parsed.elements) {
    const url = backgroundImageUrl(el);
    if (url !== null && !isSample(url) && !parsed.flatImages.has(url))
      out.push({ element: el, identity: imageIdentity(url) });
  }
  return out;
}

/*
  ---------------------------------------------------------------------------
  Section colors
  ---------------------------------------------------------------------------
*/

function colorOfElement(el: El): Rgba | null {
  const style = styleOf(el);
  const color = parseColor(
    style["background-color"] ??
      (/^#|^rgb/i.test(style.background ?? "") ? style.background : undefined),
  );
  if (color !== null && color.a > 0) return color;
  const attribute = parseColor(el.attribs.bgcolor);
  return attribute !== null && attribute.a > 0 ? attribute : null;
}

export interface SectionColors {
  /*
    The band the content sits on (the section table's own background).
  */
  inner: Rgba | null;
  /*
    The full-bleed color around it, from the nearest wrapper that sets one.
  */
  outer: Rgba | null;
  hasBackgroundImage: boolean;
}

export function sectionColors(section: El): SectionColors {
  const outerEl = ancestors(section).find((el) => colorOfElement(el) !== null);
  return {
    inner: colorOfElement(section),
    outer: outerEl === undefined ? null : colorOfElement(outerEl),
    hasBackgroundImage: backgroundImageUrl(section) !== null,
  };
}

/*
  Two colors a reader would call the same (a few levels of difference per
  channel are not a visible band).
*/
export function isSameColor(a: Rgba, b: Rgba): boolean {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) <= 18;
}

export function describeColor(color: Rgba | null): string {
  return color === null ? "none" : toHex(color);
}

/*
  ---------------------------------------------------------------------------
  Leaves in reading order (used for the divider sandwich)
  ---------------------------------------------------------------------------
*/

export type LeafKind = "hr" | "image" | "text";

export function leafSequence(parsed: Parsed, root: El): LeafKind[] {
  const order = new Map<El, number>();
  parsed.elements.forEach((el, index) => order.set(el, index));
  const leaves: { at: number; kind: LeafKind }[] = [];
  for (const el of parsed.elements) {
    if (el !== root && !ancestors(el).includes(root)) continue;
    if (el.name === "hr") leaves.push({ at: order.get(el) ?? 0, kind: "hr" });
    else if (el.name === "img" && !isHidden(el))
      leaves.push({ at: order.get(el) ?? 0, kind: "image" });
  }
  for (const { parent } of visibleTextNodes(root))
    leaves.push({ at: order.get(parent) ?? 0, kind: "text" });
  return leaves.sort((a, b) => a.at - b.at).map((leaf) => leaf.kind);
}

/*
  ---------------------------------------------------------------------------
  Section signatures (the "shape" of a section)
  ---------------------------------------------------------------------------
*/

export interface SectionSignature {
  columns: number;
  hasImage: boolean;
  hasButton: boolean;
  hasHeading: boolean;
  /*
    "base" is the email's most common band color, "color" any other band,
    "photo" a background image, "scrim" a background image with an overlay.
  */
  surface: "base" | "color" | "photo" | "scrim";
  isDivider: boolean;
}

export function signatureKey(signature: SectionSignature): string {
  if (signature.isDivider) return "divider";
  return [
    `${signature.columns}col`,
    signature.hasImage ? "img" : "noimg",
    signature.hasButton ? "btn" : "nobtn",
    signature.hasHeading ? "head" : "nohead",
    signature.surface,
  ].join(".");
}

export function columnCells(row: El): El[] {
  return row.children.filter(
    (child): child is El =>
      "attribs" in child &&
      (child as El).name === "td" &&
      (child as El).attribs["data-id"] === "__react-email-column",
  );
}

/*
  The widest row of columns in the section. A one-column section is the
  renderer's default, since each block sits in a column cell of its own.
*/
function columnCount(parsed: Parsed, section: El): number {
  let widest = 1;
  for (const el of parsed.elements) {
    if (el.name !== "tr" || !ancestors(el).includes(section)) continue;
    widest = Math.max(widest, columnCells(el).length);
  }
  return widest;
}

export interface ShapeProbes {
  isSample: (src: string) => boolean;
  isButtonLike: (el: El) => boolean;
}

export function describeSection(
  {
    parsed,
    isSample,
    isButtonLike,
    baseColor,
  }: ShapeProbes & {
    parsed: Parsed;
    baseColor: Rgba | null;
  },
  section: El,
): SectionSignature {
  const inside = parsed.elements.filter((el) =>
    ancestors(el).includes(section),
  );
  const images = contentImages(
    { ...parsed, elements: [section, ...inside] },
    isSample,
  );
  const dividerImages = inside.filter(
    (el) => el.name === "img" && dividerShapeOf(el.attribs.src ?? "") !== null,
  );
  const hasBackgroundImage = backgroundImageUrl(section) !== null;
  const hasBackgroundBehind = inside.some(
    (el) => backgroundImageUrl(el) !== null,
  );
  const hasScrim = inside.some((el) => {
    const color = parseColor(styleOf(el)["background-color"]);
    return color !== null && color.a > 0.1 && color.a < 1;
  });
  const colors = sectionColors(section);
  let surface: SectionSignature["surface"] = "base";
  if (hasBackgroundImage || hasBackgroundBehind)
    surface = hasScrim ? "scrim" : "photo";
  else if (
    colors.inner !== null &&
    baseColor !== null &&
    !isSameColor(colors.inner, baseColor)
  )
    surface = "color";
  return {
    columns: columnCount(parsed, section),
    hasImage: images.length > 0,
    hasButton: inside.some(isButtonLike),
    hasHeading: inside.some((el) => /^h[1-6]$/.test(el.name)),
    surface,
    isDivider:
      dividerImages.length > 0 &&
      images.length === 0 &&
      visibleTextNodes(section).length === 0,
  };
}

/*
  The most common inner band color of the email (what a reader sees as "the
  background"), ignoring photo sections.
*/
export function baseBandColor(sections: El[]): Rgba | null {
  const tally: { color: Rgba; count: number }[] = [];
  for (const section of sections) {
    const colors = sectionColors(section);
    if (colors.hasBackgroundImage || colors.inner === null) continue;
    const bucket = tally.find((item) => isSameColor(item.color, colors.inner!));
    if (bucket === undefined) tally.push({ color: colors.inner, count: 1 });
    else bucket.count += 1;
  }
  tally.sort((a, b) => b.count - a.count);
  return tally[0]?.color ?? null;
}

export interface DocumentShape {
  sections: SectionSignature[];
  keys: string[];
  /*
    Index into sections of the hero: the first band with an h1, else the first
    band with a background photo, else the second band (the first is usually
    the header), else the first.
  */
  heroIndex: number;
}

export function documentShape(
  parsed: Parsed,
  probes: ShapeProbes,
): DocumentShape {
  const sections = findSections(parsed);
  const base = baseBandColor(sections);
  const signatures = sections.map((section) =>
    describeSection({ parsed, baseColor: base, ...probes }, section),
  );
  let heroIndex = sections.findIndex((section) =>
    parsed.elements.some(
      (el) => el.name === "h1" && ancestors(el).includes(section),
    ),
  );
  if (heroIndex < 0)
    heroIndex = sections.findIndex(
      (section) => backgroundImageUrl(section) !== null,
    );
  if (heroIndex < 0) heroIndex = sections.length > 1 ? 1 : 0;
  return {
    sections: signatures,
    keys: signatures.map(signatureKey),
    heroIndex: Math.max(0, heroIndex),
  };
}

/*
  ---------------------------------------------------------------------------
  Image grids
  ---------------------------------------------------------------------------
*/

export function pad(
  el: El,
  side: "left" | "right" | "top" | "bottom",
): number {
  const style = styleOf(el);
  const explicit = Number.parseFloat(style[`padding-${side}`] ?? "");
  if (!Number.isNaN(explicit)) return explicit;
  const shorthand = (style.padding ?? "").split(/\s+/).map(Number.parseFloat);
  const [first, second, third, fourth] = shorthand;
  if (first === undefined || Number.isNaN(first)) return 0;
  const values = {
    top: first,
    right: second ?? first,
    bottom: third ?? first,
    left: fourth ?? second ?? first,
  };
  return values[side];
}

/*
  The width of the box inside a cell, from percentage widths and paddings down
  from the section's max-width. Approximate by design: it is used to compare
  columns with each other, not to measure them.
*/
export function innerWidth(cell: El): number {
  return outerWidth(cell) - pad(cell, "left") - pad(cell, "right");
}

function outerWidth(cell: El): number {
  let parentInner: number | null = null;
  for (const el of ancestors(cell)) {
    const max = maxWidthPx(el);
    if (el.name === "table" && max !== null && max >= 400 && max <= 700) {
      parentInner = max;
      break;
    }
    if (el.name === "td") {
      parentInner = innerWidth(el);
      break;
    }
  }
  const base = parentInner ?? 600;
  const percent = /^(\d+(?:\.\d+)?)%$/.exec(styleOf(cell).width ?? "");
  return percent?.[1] === undefined
    ? base
    : (base * Number.parseFloat(percent[1])) / 100;
}

export function aspectOf(img: El): number | null {
  const style = styleOf(img);
  const ratio = Number.parseFloat(style["aspect-ratio"] ?? "");
  if (!Number.isNaN(ratio) && ratio > 0) return ratio;
  const w = Number.parseFloat(img.attribs.width ?? "");
  const h = Number.parseFloat(img.attribs.height ?? "");
  if (!Number.isNaN(w) && !Number.isNaN(h) && w > 0 && h > 0) return w / h;
  return null;
}

function declaredHeight(img: El): number | null {
  const style = Number.parseFloat(styleOf(img).height ?? "");
  const hasUnit = /^\s*\d+(?:\.\d+)?px/.test(styleOf(img).height ?? "");
  if (hasUnit && !Number.isNaN(style)) return style;
  return null;
}

export interface GridIssue {
  kind: "gap" | "height";
  message: string;
  element: El;
}

const GAP_TOLERANCE_PX = 2;
const HEIGHT_TOLERANCE = 0.1;

interface GridContext {
  parsed: Parsed;
  isCounted: (img: El) => boolean;
}

function imagesIn(el: El, { parsed, isCounted }: GridContext): El[] {
  return parsed.elements.filter(
    (child) =>
      child.name === "img" && ancestors(child).includes(el) && isCounted(child),
  );
}

/*
  Cells (one per stacked block) inside a column: the column's inner tables'
  column cells, top to bottom.
*/
function blockCells(column: El, parsed: Parsed): El[] {
  return parsed.elements.filter(
    (el) =>
      el.name === "td" &&
      el.attribs["data-id"] === "__react-email-column" &&
      nearestColumnAbove(el) === column,
  );
}

function nearestColumnAbove(el: El): El | null {
  return (
    ancestors(el).find(
      (a) => a.name === "td" && a.attribs["data-id"] === "__react-email-column",
    ) ?? null
  );
}

/*
  A grid is a row of two or more columns that each hold an image. Reads, from
  inline styles only: the gap between columns (the paddings facing each other),
  the gap between images stacked in one column or in the row below, and, when
  every block is an image with a known ratio, how tall each column is.
*/
export function findGridIssues(
  parsed: Parsed,
  isCounted: (img: El) => boolean,
): GridIssue[] {
  const issues: GridIssue[] = [];
  const context: GridContext = { parsed, isCounted };
  const rows = parsed.elements.filter((el) => el.name === "tr");
  const gridRows: { row: El; columns: El[] }[] = [];
  for (const row of rows) {
    const columns = columnCells(row);
    if (columns.length < 2) continue;
    const imageColumns = columns.filter(
      (column) => imagesIn(column, context).length > 0,
    );
    if (imageColumns.length >= 2) gridRows.push({ row, columns });
  }

  const sidePadding = (column: El, side: "left" | "right"): number => {
    const own = pad(column, side);
    const inner = blockCells(column, parsed)
      .filter((cell) => imagesIn(cell, context).length > 0)
      .map((cell) => pad(cell, side));
    return own + (inner.length > 0 ? Math.max(...inner) : 0);
  };

  for (const { row, columns } of gridRows) {
    const columnGaps: number[] = [];
    for (let index = 0; index + 1 < columns.length; index += 1)
      columnGaps.push(
        sidePadding(columns[index]!, "right") +
          sidePadding(columns[index + 1]!, "left"),
      );
    const columnGap = columnGaps[0] ?? 0;
    if (
      columnGaps.some((gap) => Math.abs(gap - columnGap) > GAP_TOLERANCE_PX)
    ) {
      issues.push({
        kind: "gap",
        message: `Image columns are spaced unevenly (${columnGaps.join("px, ")}px).`,
        element: row,
      });
      continue;
    }

    const rowGaps: number[] = [];
    for (const column of columns) {
      const cells = blockCells(column, parsed);
      for (let index = 0; index + 1 < cells.length; index += 1) {
        const upper = cells[index]!;
        const lower = cells[index + 1]!;
        if (
          imagesIn(upper, context).length > 0 &&
          imagesIn(lower, context).length > 0
        )
          rowGaps.push(pad(upper, "bottom") + pad(lower, "top"));
      }
    }
    const next = nextSiblingRow(row, gridRows);
    if (next !== null) {
      const cells = columns.flatMap((column) =>
        blockCells(column, parsed).filter(
          (cell) => imagesIn(cell, context).length > 0,
        ),
      );
      const bottoms = cells.map((cell) => pad(cell, "bottom"));
      if (bottoms.length > 0) rowGaps.push(Math.max(...bottoms));
    }
    const badRowGap = rowGaps.find(
      (gap) => Math.abs(gap - columnGap) > GAP_TOLERANCE_PX,
    );
    if (badRowGap !== undefined) {
      issues.push({
        kind: "gap",
        message: `Image grid has a ${columnGap}px column gap but a ${badRowGap}px row gap.`,
        element: row,
      });
      continue;
    }

    const heights = columns.map((column) => columnImageHeight(column, context));
    if (heights.every((height): height is number => height !== null)) {
      const tallest = Math.max(...heights);
      const shortest = Math.min(...heights);
      if (shortest > 0 && tallest / shortest - 1 > HEIGHT_TOLERANCE)
        issues.push({
          kind: "height",
          message: `Image columns differ in height (${heights.map(Math.round).join("px, ")}px).`,
          element: row,
        });
    }
  }
  return issues;
}

/*
  Another grid row directly below this one (the next sibling table in the same
  container), whose gap to this row is the upper row's bottom padding.
*/
function nextSiblingRow(
  row: El,
  gridRows: { row: El; columns: El[] }[],
): El | null {
  const table = ancestors(row).find((a) => a.name === "table");
  const container = table === undefined ? null : table.parent;
  if (table === undefined || container === null || container === undefined)
    return null;
  const siblings = (container.children as unknown[]).filter(
    (child): child is El =>
      typeof child === "object" &&
      child !== null &&
      "attribs" in child &&
      (child as El).name === "table",
  );
  const index = siblings.indexOf(table);
  const following = index >= 0 ? siblings[index + 1] : undefined;
  if (following === undefined) return null;
  const match = gridRows.find(({ row: other }) =>
    ancestors(other).includes(following),
  );
  return match?.row ?? null;
}

/*
  The stacked height of a column made only of images with a known ratio (or a
  declared pixel height), or null when it holds anything else.
*/
function columnImageHeight(column: El, context: GridContext): number | null {
  const { parsed } = context;
  const cells = blockCells(column, parsed);
  if (cells.length === 0) return null;
  let total = 0;
  for (const cell of cells) {
    const images = imagesIn(cell, context);
    if (images.length !== 1 || visibleTextNodes(cell).length > 0) return null;
    const image = images[0]!;
    const declared = declaredHeight(image);
    const aspect = aspectOf(image);
    const width = innerWidth(cell);
    if (declared !== null) total += declared;
    else if (aspect !== null) total += width / aspect;
    else return null;
    total += pad(cell, "top") + pad(cell, "bottom");
  }
  return total;
}

/*
  ---------------------------------------------------------------------------
  Image shapes
  ---------------------------------------------------------------------------
*/

function hasRoundedStyle(el: El): boolean {
  const style = styleOf(el);
  const radius = style["border-radius"] ?? "";
  // Any non-zero length or percentage in the shorthand ("50%", "8px",
  // "0 0 12px 12px", "100px 100px 0 0").
  const hasRadius =
    /(?:^|[\s/])0*[1-9]\d*(?:\.\d+)?(?:px|%|em|rem)?(?=$|[\s/])/.test(radius);
  const hasCorner = Object.entries(style).some(
    ([name, value]) =>
      /^border-(?:top|bottom)-(?:left|right)-radius$/.test(name) &&
      /[1-9]/.test(value),
  );
  const hasMask = Object.entries(style).some(
    ([name, value]) =>
      /^(?:-webkit-)?(?:clip-path|mask(?:-image)?)$/.test(name) &&
      value !== "none",
  );
  return hasRadius || hasCorner || hasMask;
}

/*
  A shaped or rounded picture: border-radius (circle 50%, pill, arch, leaf,
  tab, drop, soft and a plain corner radius are all that declaration), a
  corner longhand, or a clip-path or mask, on the image itself, on the link
  around it or on the cell it sits in (up to two wrappers up).
*/
export function hasImageShape(element: El): boolean {
  return [element, ...ancestors(element).slice(0, 2)].some((el) =>
    hasRoundedStyle(el),
  );
}

/*
  ---------------------------------------------------------------------------
  Leaves in document order
  ---------------------------------------------------------------------------
*/

export type DocumentLeaf =
  | { kind: "hr"; element: El }
  | { kind: "image" | "text" | "link"; element: El };

/*
  What a reader would see, top to bottom: rules, pictures (not tracking
  pixels), text and links. Hidden content and spacing never appear, so two
  rules that are adjacent here have nothing but spacing between them.
*/
export function documentLeaves(from: Parsed | El): DocumentLeaf[] {
  const leaves: DocumentLeaf[] = [];
  function visit(node: Node | El): void {
    if (node.type === "text") {
      const parent = node.parent;
      const text = (node as { data: string }).data.trim();
      if (
        text.length > 0 &&
        parent !== null &&
        parent !== undefined &&
        "attribs" in parent &&
        !["style", "script", "title"].includes((parent as El).name) &&
        !isHidden(parent as El)
      )
        leaves.push({ kind: "text", element: parent as El });
      return;
    }
    if (!("attribs" in node)) {
      if ("children" in node) for (const c of node.children as Node[]) visit(c);
      return;
    }
    const el = node as El;
    if (el.name === "hr") {
      if (!isHidden(el)) leaves.push({ kind: "hr", element: el });
      return;
    }
    if (el.name === "img") {
      const width = Number.parseFloat(el.attribs.width ?? "");
      if (!isHidden(el) && !(Number.isFinite(width) && width <= 1))
        leaves.push({ kind: "image", element: el });
      return;
    }
    if (backgroundImageUrl(el) !== null && !isHidden(el))
      leaves.push({ kind: "image", element: el });
    for (const child of el.children as Node[]) visit(child);
  }
  visit("root" in from ? (from.root as unknown as Node) : from);
  return leaves;
}
