import { DomUtils, parseDocument } from "htmlparser2";

/*
  A thin layer over htmlparser2 with the questions the rules ask: styles,
  inherited values, visible text, top-level sections, element locators.
*/

export type El = ReturnType<typeof DomUtils.getElementsByTagName>[number];
type Doc = ReturnType<typeof parseDocument>;
export type Node = Doc["children"][number];

export interface Parsed {
  html: string;
  root: Doc;
  /*
    Every element, in document order.
  */
  elements: El[];
  /*
    Image sources a pixel sidecar marked as flat color (see ImageFacts).
  */
  flatImages: ReadonlySet<string>;
}

/*
  Optional pixel facts about the email's pictures, keyed by the img src
  exactly as it appears in the HTML. The rules read HTML only, so they cannot
  tell a photo from a flat blob of color behind an opaque storage URL; a
  sidecar produced by any pixel tool can. A flat image is not counted as a
  photo. See bench/README.md for the format.
*/
export interface ImageFacts {
  images: Record<string, { isFlatColor?: boolean }>;
}

export function parseHtml(html: string, facts?: ImageFacts): Parsed {
  const root = parseDocument(html);
  const elements = DomUtils.findAll(() => true, root.children) as El[];
  const flatImages = new Set(
    Object.entries(facts?.images ?? {})
      .filter(([, fact]) => fact.isFlatColor === true)
      .map(([src]) => src),
  );
  return { html, root, elements, flatImages };
}

const styleCache = new WeakMap<object, Record<string, string>>();

/*
  Splits on ";" outside parentheses and quotes (url(...) values can hold ";").
*/
export function parseStyle(style: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (style === undefined) return out;
  let depth = 0;
  let quote = "";
  let current = "";
  const parts: string[] = [];
  for (const char of style) {
    if (quote !== "") {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (char === ";" && depth <= 0 && quote === "") {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  for (const part of parts) {
    const index = part.indexOf(":");
    if (index < 0) continue;
    const name = part.slice(0, index).trim().toLowerCase();
    if (name.length > 0) out[name] = part.slice(index + 1).trim();
  }
  return out;
}

export function styleOf(element: El): Record<string, string> {
  const cached = styleCache.get(element);
  if (cached !== undefined) return cached;
  const parsed = parseStyle(element.attribs.style);
  styleCache.set(element, parsed);
  return parsed;
}

export function parentElement(node: Node | El): El | null {
  const parent = node.parent;
  return parent !== null && parent !== undefined && "attribs" in parent
    ? (parent as El)
    : null;
}

export function ancestors(node: Node | El): El[] {
  const chain: El[] = [];
  let current = parentElement(node);
  while (current !== null) {
    chain.push(current);
    current = parentElement(current);
  }
  return chain;
}

export function isHidden(element: El): boolean {
  return [element, ...ancestors(element)].some((el) => {
    const style = styleOf(el);
    return (
      style.display?.toLowerCase() === "none" ||
      style.visibility?.toLowerCase() === "hidden" ||
      Number.parseFloat(style["max-height"] ?? "") === 0 ||
      Number.parseFloat(style["font-size"] ?? "") === 0 ||
      el.attribs.hidden !== undefined
    );
  });
}

export function backgroundImageUrl(element: El): string | null {
  const style = styleOf(element);
  const value = `${style["background-image"] ?? ""} ${style.background ?? ""}`;
  const match = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/i.exec(value);
  const url = match?.[1] ?? match?.[2] ?? match?.[3];
  return url !== undefined && url.trim().length > 0 ? url.trim() : null;
}

export function textOf(node: Node | El): string {
  return DomUtils.textContent(node as never)
    .replace(/[\s ​‌  ]+/g, " ")
    .trim();
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/*
  Text nodes a reader can see, with their parent element.
*/
export function visibleTextNodes(
  root: Parsed | Node | El,
): { text: string; parent: El }[] {
  const out: { text: string; parent: El }[] = [];
  function visit(node: Node | El): void {
    if (node.type === "text") {
      const parent = parentElement(node);
      const text = (node as { data: string }).data
        .replace(/[\s ​‌  ]+/g, " ")
        .trim();
      if (
        parent !== null &&
        text.length > 0 &&
        !["style", "script", "title"].includes(parent.name) &&
        !isHidden(parent)
      ) {
        out.push({ text, parent });
      }
      return;
    }
    if ("children" in node)
      for (const child of node.children as Node[]) visit(child);
  }
  const start = "root" in root ? root.root : root;
  visit(start as Node);
  return out;
}

export function visibleWordCount(root: Parsed | Node | El): number {
  return visibleTextNodes(root).reduce(
    (total, { text }) => total + countWords(text),
    0,
  );
}

/*
  A pixel width from the width attribute or style. A percentage ("width:100%")
  is not a size in pixels, so it reads as unknown; otherwise every full-width
  photo would look like a 100px logo.
*/
function pixelsOf(value: string | undefined): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(value ?? "");
  return match?.[1] === undefined ? null : Number.parseFloat(match[1]);
}

function widthOf(element: El): number | null {
  return pixelsOf(element.attribs.width) ?? pixelsOf(styleOf(element).width);
}

export function maxWidthPx(element: El): number | null {
  const value = Number.parseFloat(styleOf(element)["max-width"] ?? "");
  return Number.isNaN(value) ? null : value;
}

/*
  Top-level sections: the outermost tables that cap their width at 400 to
  700px (Flock writes one per section). Falls back to the whole body.
*/
export function findSections(parsed: Parsed): El[] {
  const candidates = parsed.elements.filter(
    (el) =>
      el.name === "table" &&
      (maxWidthPx(el) ?? 0) >= 400 &&
      (maxWidthPx(el) ?? 0) <= 700,
  );
  return candidates.filter(
    (el) => !ancestors(el).some((ancestor) => candidates.includes(ancestor)),
  );
}

export interface ImageInfo {
  element: El;
  src: string;
  width: number | null;
  isTrackingPixel: boolean;
  isLogo: boolean;
}

/*
  Smallest width at which a picture in a grid is a product tile rather than a
  social or feature icon.
*/
const GRID_TILE_MIN_PX = 80;

function isColumnCell(el: El): boolean {
  return el.name === "td" && el.attribs["data-id"] === "__react-email-column";
}

/*
  A picture in one of two or more side-by-side columns that each hold a
  picture at least GRID_TILE_MIN_PX wide: a product or story grid. A 160px
  tile in a three-column grid is content, not a logo, even though it is
  logo-sized.
*/
function isGridTile(
  element: El,
  { width, all }: { width: number | null; all: El[] },
): boolean {
  if (width === null || width < GRID_TILE_MIN_PX) return false;
  const row = ancestors(element).find(
    (el) => el.name === "tr" && el.children.filter((c) => "attribs" in c && isColumnCell(c as El)).length >= 2,
  );
  if (row === undefined) return false;
  const columns = row.children.filter(
    (child): child is El => "attribs" in child && isColumnCell(child as El),
  );
  const tiles = columns.filter((column) =>
    all.some(
      (img) =>
        img.name === "img" &&
        (widthOf(img) ?? 0) >= GRID_TILE_MIN_PX &&
        ancestors(img).includes(column),
    ),
  );
  return tiles.length >= 2;
}

export function describeImages(parsed: Parsed): ImageInfo[] {
  return parsed.elements
    .filter((el) => el.name === "img")
    .map((element) => {
      const width = widthOf(element);
      const height = Number.parseFloat(element.attribs.height ?? "");
      const isTrackingPixel =
        (width !== null && width <= 1) ||
        (!Number.isNaN(height) && height <= 1);
      const alt = element.attribs.alt ?? "";
      const src = element.attribs.src ?? "";
      const isLogo =
        /logo/i.test(alt) ||
        /logo/i.test(src) ||
        /280x80/.test(src) ||
        (width !== null &&
          width < 200 &&
          !isGridTile(element, { width, all: parsed.elements }));
      return { element, src, width, isTrackingPixel, isLogo };
    });
}

export function locate(element: El, limit = 140): string {
  const open = `<${element.name}${Object.entries(element.attribs)
    .filter(([name]) => ["src", "href", "alt", "style", "class"].includes(name))
    .map(
      ([name, value]) =>
        ` ${name}="${value.length > 60 ? `${value.slice(0, 57)}...` : value}"`,
    )
    .join("")}>`;
  const text = textOf(element).slice(0, 40);
  const snippet = text.length > 0 ? `${open}${text}` : open;
  return snippet.length > limit ? `${snippet.slice(0, limit - 3)}...` : snippet;
}

/*
  The nearest value of a CSS property on the element or its ancestors (inline
  styles only; this is the inheritance the email clients apply to text).
*/
export function chainValue(start: El, property: string): string | undefined {
  for (const el of [start, ...ancestors(start)]) {
    const value = styleOf(el)[property];
    if (value !== undefined) return value;
  }
  return undefined;
}

export function pxOf(value: string | undefined): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)px/.exec(value ?? "");
  return match?.[1] === undefined ? null : Number.parseFloat(match[1]);
}
