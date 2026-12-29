import type { AddSectionOperation, UpdateBlockPropertiesOperation } from "../operations/ops";
import { resolveBlockStyles } from "../render/styles";
import { isSafeBackgroundImageUrl, type Block, type ImageBlock, type SectionBlock } from "../schema/blocks";
import { DEFAULT_GLOBAL_STYLES, type GlobalStyles } from "../schema/globals";
import { generateBlockId, ROOT_BLOCK_ID, type RandomFn } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import {
  buildDividerImageUrl,
  DEFAULT_DIVIDER_COUNT_BY_SHAPE,
  DEFAULT_DIVIDER_DEPTH_BY_SHAPE,
  getDividerFallbackColor,
  normalizeHexColor,
  type DividerCutsInto,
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
  /*
    The neighbor with a background photo, which the edge can cut into. The
    one above wins when both are photos.
  */
  photoSide?: DividerCutsInto;
}

export function getHasBackgroundPhoto(section: SectionBlock | undefined): boolean {
  const url = section?.properties.backgroundImageUrl;
  return url !== undefined && isSafeBackgroundImageUrl(url);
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
    ...(getHasBackgroundPhoto(above) ? { photoSide: "above" } : getHasBackgroundPhoto(below) ? { photoSide: "below" } : {}),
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
  roundness?: number;
  /*
    false keeps a flat color beside a photo neighbor. Unset or true cuts the
    edge into the photo when the seam has one.
  */
  shouldCutIntoPhoto?: boolean;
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
    ...(style.roundness === undefined || style.shape !== "curve" ? {} : { roundness: style.roundness }),
    ...(colors.photoSide === undefined || style.shouldCutIntoPhoto === false ? {} : { cutsInto: colors.photoSide }),
  };
}

/*
  The divider section: no padding anywhere, so the picture meets the
  sections above and below edge to edge, and a content background of the
  bottom color (or the cut side's color, which the clear part shows), so nothing shows if the image loads late or is blocked.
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
      innerBackgroundColor: getDividerFallbackColor(spec),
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
  ---------------------------------------------------------------------------
  Seams
  ---------------------------------------------------------------------------

  A divider is not a property of a section: it is its own zero-padding
  section that sits in the SEAM between two content sections. "The top of
  section X" and "the bottom of the section above X" are the same seam, and
  any divider sections already in it belong to that seam, not to either
  neighbor. Every question about a divider (where does a new one go, is
  there one already, which one do I change) is answered against a seam
  found here, so a divider on the band's bottom edge is never mistaken for
  one on its top edge.
*/

export const DIVIDER_EDGES = ["top", "bottom"] as const;

export type DividerEdge = (typeof DIVIDER_EDGES)[number];

export interface SectionSeam {
  /*
    The content section above the seam (undefined at the top of the email).
  */
  above: SectionBlock | undefined;
  /*
    The content section below the seam (undefined at the bottom of the email).
  */
  below: SectionBlock | undefined;
  /*
    Divider sections already in this seam, top to bottom (normally none or one).
  */
  dividers: SectionBlock[];
  /*
    The root index a new divider takes: directly below `above`.
  */
  insertIndex: number;
}

export type FindSectionSeamResult =
  | { isOk: true; seam: SectionSeam }
  | { isOk: false; code: "target_not_found"; message: string };

/*
  The seam on one edge of a top-level section. When `sectionId` is itself a
  divider section, the seam is the one that divider sits in and `edge` is
  ignored.
*/
export function findSectionSeam({
  doc,
  sectionId,
  edge,
}: {
  doc: EmailDocument;
  sectionId: string;
  edge: DividerEdge;
}): FindSectionSeamResult {
  const sections = getTopLevelSections(doc);
  const index = sections.findIndex((section) => section.id === sectionId);
  if (index === -1) {
    return { isOk: false, code: "target_not_found", message: `No top-level section has the id "${sectionId}".` };
  }
  const isDivider = (at: number): boolean => {
    const section = sections[at];
    return section !== undefined && getIsDividerSection(doc, section);
  };
  let first = index;
  let last = index;
  if (isDivider(index)) {
    while (isDivider(first - 1)) first -= 1;
    while (isDivider(last + 1)) last += 1;
  } else if (edge === "bottom") {
    first = index + 1;
    last = index;
    while (isDivider(last + 1)) last += 1;
  } else {
    last = index - 1;
    first = index;
    while (isDivider(first - 1)) first -= 1;
  }
  return {
    isOk: true,
    seam: {
      above: sections[first - 1],
      below: sections[last + 1],
      dividers: sections.slice(first, last + 1),
      insertIndex: first,
    },
  };
}

function describeSeam(seam: SectionSeam): string {
  if (seam.above !== undefined && seam.below !== undefined) {
    return `between section "${seam.above.id}" and section "${seam.below.id}"`;
  }
  if (seam.below !== undefined) {
    return `at the top of section "${seam.below.id}"`;
  }
  return seam.above === undefined ? "in this email" : `at the bottom of section "${seam.above.id}"`;
}

type BuildDividerOpFailure = { isOk: false; code: "target_not_found" | "op_validation_failed"; message: string };

function buildSeamColors({
  doc,
  seam,
  topColor,
  bottomColor,
}: {
  doc: EmailDocument;
  seam: SectionSeam;
  topColor?: string | undefined;
  bottomColor?: string | undefined;
}): SeamColors {
  const colors = getSeamColors({ globals: getRootGlobals(doc), above: seam.above, below: seam.below });
  return {
    ...colors,
    topColor: normalizeHexColor(topColor) ?? colors.topColor,
    bottomColor: normalizeHexColor(bottomColor) ?? colors.bottomColor,
  };
}

function buildAddDividerOperation({
  doc,
  seam,
  style,
  topColor,
  bottomColor,
  random,
}: {
  doc: EmailDocument;
  seam: SectionSeam;
  style: DividerStyle;
  topColor?: string | undefined;
  bottomColor?: string | undefined;
  random: RandomFn;
}): { isOk: true; op: AddSectionOperation; spec: DividerSpec } | BuildDividerOpFailure {
  const colors = buildSeamColors({ doc, seam, topColor, bottomColor });
  const spec = buildDividerSpec({ style, colors });
  const contentWidth = getRootGlobals(doc)?.contentWidth ?? DEFAULT_GLOBAL_STYLES.contentWidth;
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
        op: { name: "addSection", section: built.section, index: seam.insertIndex, children: built.children },
      };
    }
  }
  return { isOk: false, code: "op_validation_failed", message: "Could not mint fresh block ids for the divider. Try again." };
}

/*
  The addSection operation that puts a divider in the seam directly below
  `afterSectionId`, colored from the two sections it separates. Explicit
  colors win over the seam's. Insert-only (the canvas's seam button): a seam
  that already holds a divider is refused, and only THAT seam, so a divider
  on the other edge of the same section never blocks this one.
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
}): { isOk: true; op: AddSectionOperation; spec: DividerSpec } | BuildDividerOpFailure {
  const found = findSectionSeam({ doc, sectionId: afterSectionId, edge: "bottom" });
  if (!found.isOk) {
    return found;
  }
  const existing = found.seam.dividers[0];
  if (existing !== undefined) {
    return {
      isOk: false,
      code: "op_validation_failed",
      message: `The seam ${describeSeam(found.seam)} already has a divider (section "${existing.id}"). Call addSectionDivider for this seam again to change its shape or direction in place, or remove section "${existing.id}".`,
    };
  }
  return buildAddDividerOperation({ doc, seam: found.seam, style, topColor, bottomColor, random });
}

export type SetDividerResult =
  | { isOk: true; mode: "added"; op: AddSectionOperation; spec: DividerSpec }
  | { isOk: true; mode: "updated"; op: UpdateBlockPropertiesOperation; spec: DividerSpec; dividerSectionId: string }
  | BuildDividerOpFailure;

/*
  Put a divider of this style on one edge of a section: adds one when the
  seam is empty, and CHANGES the one already there (shape, direction, depth,
  line; colors re-matched to the seam) when it is not, so "make the top of
  the band a slant" works whether or not the seam already has a curve.
  Either way it is ONE operation, so one undo step.

  Changing in place keeps what the request did not mention: the old depth
  and count when the shape stays the same, and the accent line unless a new
  one is given.
*/
export function buildSetDividerOperation({
  doc,
  sectionId,
  edge,
  style,
  topColor,
  bottomColor,
  random = Math.random,
}: {
  doc: EmailDocument;
  sectionId: string;
  edge: DividerEdge;
  style: DividerStyle;
  topColor?: string | undefined;
  bottomColor?: string | undefined;
  random?: RandomFn;
}): SetDividerResult {
  const found = findSectionSeam({ doc, sectionId, edge });
  if (!found.isOk) {
    return found;
  }
  const { seam } = found;
  const existingSection = seam.dividers[0];
  const existingImage = existingSection === undefined ? null : getDividerImage(doc, existingSection);
  if (existingSection === undefined || existingImage === null) {
    const added = buildAddDividerOperation({ doc, seam, style, topColor, bottomColor, random });
    return added.isOk ? { ...added, mode: "added" } : added;
  }
  const current = existingImage.properties.divider!;
  const isSameShape = current.shape === style.shape;
  const mergedStyle: DividerStyle = {
    ...style,
    ...(style.depth === undefined && isSameShape ? { depth: current.depth } : {}),
    ...(style.count === undefined && isSameShape ? { count: current.count } : {}),
    ...(style.roundness === undefined && isSameShape && current.roundness !== undefined
      ? { roundness: current.roundness }
      : {}),
    ...(style.lineColor === undefined && current.lineColor !== undefined
      ? { lineColor: current.lineColor, lineWidth: style.lineWidth ?? current.lineWidth ?? 2 }
      : {}),
  };
  const colors = buildSeamColors({ doc, seam, topColor, bottomColor });
  const spec = buildDividerSpec({ style: mergedStyle, colors });
  return {
    isOk: true,
    mode: "updated",
    spec,
    dividerSectionId: existingSection.id,
    op: {
      name: "updateBlockProperties",
      blockId: existingImage.id,
      properties: { divider: spec, src: buildDividerImageUrl(spec) },
    },
  };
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

