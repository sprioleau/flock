import type { AddSectionOperation } from "../operations/ops";
import { resolveBlockStyles } from "../render/styles";
import type { Block, ImageBlock, SectionBlock } from "../schema/blocks";
import { DEFAULT_GLOBAL_STYLES, type GlobalStyles } from "../schema/globals";
import { generateBlockId, ROOT_BLOCK_ID, type RandomFn } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import {
  buildDividerImageUrl,
  DEFAULT_DIVIDER_COUNT_BY_SHAPE,
  DEFAULT_DIVIDER_DEPTH_BY_SHAPE,
  normalizeHexColor,
  type DividerDirection,
  type DividerShape,
  type DividerSpec,
} from "./divider-spec";

/*
  Building a divider into a document: the colors of the seam it sits on, the
  zero-padding section that holds it, and the questions the editor and the
  agent ask about an existing one.
*/

export interface DividerSectionBuild {
  section: SectionBlock;
  children: Block[];
}

export interface SeamColors {
  topColor: string;
  bottomColor: string;
  /*
    The full-bleed band color both neighbors share, when they share one, so
    the divider's band matches them on wide screens.
  */
  outerBackgroundColor?: string;
}

/*
  The color a section's content area shows, as a hex the PNG can use. A
  section whose color is not a plain hex (a named color, rgb()) falls back
  to the content background, then to white.
*/
export function getSectionFillColor({
  globals,
  section,
}: {
  globals: GlobalStyles | undefined;
  section: SectionBlock;
}): string {
  const resolved = resolveBlockStyles(globals, section);
  return (
    normalizeHexColor(resolved.innerBackgroundColor) ??
    normalizeHexColor(globals?.contentBackgroundColor) ??
    normalizeHexColor(DEFAULT_GLOBAL_STYLES.contentBackgroundColor) ??
    "#ffffff"
  );
}

function getSectionOuterColor({
  globals,
  section,
}: {
  globals: GlobalStyles | undefined;
  section: SectionBlock;
}): string {
  return resolveBlockStyles(globals, section).outerBackgroundColor;
}

/*
  The colors of the seam between two sections (either may be missing at the
  top or bottom of the email; the missing side takes the other's color).
*/
export function getSeamColors({
  globals,
  above,
  below,
}: {
  globals: GlobalStyles | undefined;
  above: SectionBlock | undefined;
  below: SectionBlock | undefined;
}): SeamColors {
  const topColor = above === undefined ? undefined : getSectionFillColor({ globals, section: above });
  const bottomColor = below === undefined ? undefined : getSectionFillColor({ globals, section: below });
  const fallback = normalizeHexColor(globals?.contentBackgroundColor) ?? "#ffffff";
  const aboveOuter = above === undefined ? undefined : getSectionOuterColor({ globals, section: above });
  const belowOuter = below === undefined ? undefined : getSectionOuterColor({ globals, section: below });
  const sharedOuter =
    aboveOuter !== undefined && belowOuter !== undefined && aboveOuter === belowOuter ? aboveOuter : undefined;
  return {
    topColor: topColor ?? bottomColor ?? fallback,
    bottomColor: bottomColor ?? topColor ?? fallback,
    ...(sharedOuter === undefined ? {} : { outerBackgroundColor: sharedOuter }),
  };
}

export function getRootGlobals(doc: EmailDocument): GlobalStyles | undefined {
  const root = doc[ROOT_BLOCK_ID];
  return root !== undefined && root.type === "root" ? root.properties.globals : undefined;
}

export function getTopLevelSections(doc: EmailDocument): SectionBlock[] {
  const root = doc[ROOT_BLOCK_ID];
  if (root === undefined || root.type !== "root") {
    return [];
  }
  return root.childrenIds.flatMap((id) => {
    const block = doc[id];
    return block !== undefined && block.type === "section" ? [block] : [];
  });
}

/*
  The divider image a section holds, when the section is a divider section
  (exactly one child, an image carrying a divider spec).
*/
export function getDividerImage(doc: EmailDocument, section: SectionBlock): ImageBlock | null {
  if (section.childrenIds.length !== 1) {
    return null;
  }
  const child = doc[section.childrenIds[0]!];
  return child !== undefined && child.type === "image" && child.properties.divider !== undefined ? child : null;
}

export function getIsDividerSection(doc: EmailDocument, section: SectionBlock): boolean {
  return getDividerImage(doc, section) !== null;
}

export interface DividerStyle {
  shape: DividerShape;
  direction: DividerDirection;
  depth?: number;
  count?: number;
  lineColor?: string;
  lineWidth?: number;
}

/*
  A full spec from a style and the seam it sits on, filling the shape's
  default depth and count.
*/
export function buildDividerSpec({ style, colors }: { style: DividerStyle; colors: SeamColors }): DividerSpec {
  const lineColor = normalizeHexColor(style.lineColor);
  const lineWidth = style.lineWidth ?? (lineColor === null ? undefined : 2);
  return {
    shape: style.shape,
    direction: style.direction,
    depth: style.depth ?? DEFAULT_DIVIDER_DEPTH_BY_SHAPE[style.shape],
    count: style.count ?? DEFAULT_DIVIDER_COUNT_BY_SHAPE[style.shape],
    topColor: colors.topColor,
    bottomColor: colors.bottomColor,
    ...(lineColor === null || lineWidth === undefined || lineWidth === 0 ? {} : { lineColor, lineWidth }),
  };
}

/*
  The divider section: no padding anywhere, so the picture meets the
  sections above and below edge to edge, and a content background of the
  bottom color, so nothing shows if the image loads late or is blocked.
*/
export function buildDividerSection({
  spec,
  contentWidth,
  outerBackgroundColor,
  random = Math.random,
}: {
  spec: DividerSpec;
  contentWidth: number;
  outerBackgroundColor?: string;
  random?: RandomFn;
}): DividerSectionBuild {
  const sectionId = generateBlockId("section", random);
  const imageId = generateBlockId("image", random);
  const image: ImageBlock = {
    id: imageId as ImageBlock["id"],
    type: "image",
    parentId: sectionId as ImageBlock["parentId"],
    childrenIds: [],
    properties: {
      src: buildDividerImageUrl(spec),
      alt: "",
      width: contentWidth,
      divider: spec,
      paddingTop: 0,
      paddingBottom: 0,
      paddingLeft: 0,
      paddingRight: 0,
    },
  };
  const section: SectionBlock = {
    id: sectionId as SectionBlock["id"],
    type: "section",
    parentId: ROOT_BLOCK_ID,
    childrenIds: [imageId as SectionBlock["childrenIds"][number]],
    properties: {
      innerBackgroundColor: spec.bottomColor,
      ...(outerBackgroundColor === undefined ? {} : { outerBackgroundColor }),
      paddingTop: 0,
      paddingBottom: 0,
      paddingLeft: 0,
      paddingRight: 0,
    },
  };
  return { section, children: [image] };
}

/*
  The addSection operation that puts a divider in the seam directly below
  `afterSectionId`, colored from the two sections it separates. Explicit
  colors win over the seam's.
*/
export function buildInsertDividerOperation({
  doc,
  afterSectionId,
  style,
  topColor,
  bottomColor,
  random = Math.random,
}: {
  doc: EmailDocument;
  afterSectionId: string;
  style: DividerStyle;
  topColor?: string;
  bottomColor?: string;
  random?: RandomFn;
}): { isOk: true; op: AddSectionOperation; spec: DividerSpec } | { isOk: false; code: "target_not_found" | "op_validation_failed"; message: string } {
  const sections = getTopLevelSections(doc);
  const aboveIndex = sections.findIndex((section) => section.id === afterSectionId);
  if (aboveIndex === -1) {
    return { isOk: false, code: "target_not_found", message: `No top-level section has the id "${afterSectionId}".` };
  }
  const above = sections[aboveIndex]!;
  const below = sections[aboveIndex + 1];
  if (getIsDividerSection(doc, above) || (below !== undefined && getIsDividerSection(doc, below))) {
    return {
      isOk: false,
      code: "op_validation_failed",
      message: `There is already a divider next to section "${afterSectionId}". Change or remove that one instead of stacking another.`,
    };
  }
  const globals = getRootGlobals(doc);
  const seam = getSeamColors({ globals, above, below });
  const colors: SeamColors = {
    ...seam,
    topColor: normalizeHexColor(topColor) ?? seam.topColor,
    bottomColor: normalizeHexColor(bottomColor) ?? seam.bottomColor,
  };
  const spec = buildDividerSpec({ style, colors });
  const contentWidth = globals?.contentWidth ?? DEFAULT_GLOBAL_STYLES.contentWidth;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const built = buildDividerSection({
      spec,
      contentWidth,
      ...(colors.outerBackgroundColor === undefined ? {} : { outerBackgroundColor: colors.outerBackgroundColor }),
      random,
    });
    const isFresh = [built.section.id, ...built.children.map((block) => block.id)].every((id) => doc[id] === undefined);
    if (isFresh) {
      return {
        isOk: true,
        spec,
        op: { name: "addSection", section: built.section, index: aboveIndex + 1, children: built.children },
      };
    }
  }
  return { isOk: false, code: "op_validation_failed", message: "Could not mint fresh block ids for the divider. Try again." };
}

/*
  Two colors that read as the same band: a divider between them would be
  invisible, so automatic placement skips the seam.
*/
export function getIsContrastingSeam(topColor: string, bottomColor: string): boolean {
  const top = hexToRgb(topColor);
  const bottom = hexToRgb(bottomColor);
  if (top === null || bottom === null) {
    return false;
  }
  const distance = Math.hypot(top[0] - bottom[0], top[1] - bottom[1], top[2] - bottom[2]);
  return distance >= 48;
}

function hexToRgb(color: string): [number, number, number] | null {
  const hex = normalizeHexColor(color);
  if (hex === null) {
    return null;
  }
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

