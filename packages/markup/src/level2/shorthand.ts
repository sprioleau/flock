/*
  Shorthand attributes for level 2 markup, both directions.

  pad="t r b l" stands for the four padding properties, in CSS order with
  CSS's short forms: one value for all sides, two for vertical and
  horizontal, three for top, horizontal and bottom.

  On the theme line, font= stands for every font family and headingColor=
  for the three heading colors, when they are all the same.
*/

/*
  CSS order: top, right, bottom, left.
*/
export const PADDING_NAMES = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"] as const;

export const PADDING_SHORTHAND = "pad";

export const THEME_GROUPS: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    "font",
    ["heading1FontFamily", "heading2FontFamily", "heading3FontFamily", "paragraphFontFamily", "buttonFontFamily"],
  ],
  ["headingColor", ["heading1TextColor", "heading2TextColor", "heading3TextColor"]],
];

export const BACKGROUND_IMAGE_SHORTHAND = "bgimg";
export const BACKGROUND_IMAGE_NAMES: readonly string[] = [
  "backgroundImageUrl",
  "backgroundSize",
  "backgroundPosition",
  "backgroundRepeat",
];
export const OVERLAY_SHORTHAND = "overlay";
export const GUTTER_SHORTHAND = "gutter";

const BACKGROUND_SIZE_WORDS: ReadonlySet<string> = new Set(["auto", "cover", "contain"]);
const BACKGROUND_REPEAT_WORDS: ReadonlySet<string> = new Set(["no-repeat", "repeat", "repeat-x", "repeat-y"]);

/*
  bgimg="<url> [size] [position] [repeat]" → the four background properties.
  Words are recognized by value, so their order after the URL is free.
*/
export function expandBackgroundImageShorthand(value: string): Record<string, string> | null {
  const [url, ...words] = value.trim().split(/\s+/);
  if (url === undefined || url === "") return null;
  const expanded: Record<string, string> = { backgroundImageUrl: url };
  const position: string[] = [];
  for (const word of words) {
    if (BACKGROUND_SIZE_WORDS.has(word)) expanded.backgroundSize = word;
    else if (BACKGROUND_REPEAT_WORDS.has(word)) expanded.backgroundRepeat = word;
    else position.push(word);
  }
  if (position.length > 0) expanded.backgroundPosition = position.join(" ");
  return expanded;
}

/*
  overlay="<hex> <opacity>" → backgroundOverlay as level 1 writes it (JSON).
*/
export function expandOverlayShorthand(value: string): string | null {
  const [color, opacity, ...rest] = value.trim().split(/\s+/);
  if (color === undefined || opacity === undefined || rest.length > 0) return null;
  const opacityNumber = Number(opacity);
  if (!Number.isFinite(opacityNumber)) return null;
  return JSON.stringify({ color, opacity: opacityNumber });
}

interface BlockLike {
  type: string;
  childrenIds: readonly string[];
  properties: unknown;
}

/*
  A gutter column: only a width, holding one spacer of height 1 and nothing
  else. Level 2 writes it on one line as <column … gutter=<spacer id> />.
*/
export function getGutterSpacerId({
  doc,
  block,
}: {
  doc: Readonly<Record<string, BlockLike>>;
  block: BlockLike;
}): string | null {
  if (block.type !== "column" || block.childrenIds.length !== 1) return null;
  const ownNames = Object.entries(block.properties as Record<string, unknown>)
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name);
  if (ownNames.some((name) => name !== "widthPercent")) return null;
  const spacerId = block.childrenIds[0]!;
  const spacer = doc[spacerId];
  if (spacer === undefined || spacer.type !== "spacer") return null;
  const spacerProperties = Object.entries(spacer.properties as Record<string, unknown>).filter(
    ([, value]) => value !== undefined,
  );
  return spacerProperties.length === 1 && spacerProperties[0]![0] === "height" && spacerProperties[0]![1] === 1
    ? spacerId
    : null;
}

export function formatBoxShorthand(values: readonly number[]): string {
  const [top, right, bottom, left] = values as [number, number, number, number];
  if (left === right) {
    if (top === bottom) return top === right ? `${top}` : `${top} ${right}`;
    return `${top} ${right} ${bottom}`;
  }
  return `${top} ${right} ${bottom} ${left}`;
}

/*
  "24 32" → { paddingTop: "24", paddingRight: "32", … }. Values stay text:
  the level 1 compiler types them. Null when the value is not 1 to 4 parts.
*/
export function expandBoxShorthand(value: string): Record<string, string> | null {
  const parts = value
    .trim()
    .split(/[\s,]+/)
    .filter((part) => part !== "")
    .map((part) => part.replace(/px$/i, ""));
  if (parts.length < 1 || parts.length > 4) return null;
  const [top, right = top, bottom = top, left = right] = parts as [string, string?, string?, string?];
  return {
    paddingTop: top,
    paddingRight: right!,
    paddingBottom: bottom!,
    paddingLeft: left!,
  };
}
