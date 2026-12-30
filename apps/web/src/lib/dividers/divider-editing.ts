import {
  buildDividerImageUrl,
  buildDividerSvg,
  buildInsertDividerOperation,
  getDividerFallbackColor,
  getDividerImage,
  getIsDividerSection,
  getSeamColors,
  ROOT_BLOCK_ID,
  type AddSectionOperation,
  type DividerCutsInto,
  type DividerSpec,
  type DividerStyle,
  type EmailDocument,
  type GlobalStyles,
  type ImageBlock,
  type Operation,
  type SectionBlock,
} from "@flock/email-sdk";

/*
  The editor's side of section dividers: finding a divider's seam, matching
  its colors to the sections around it, keeping every divider in an email
  in one style and the canvas's instant preview. Pure, so the panel and the
  canvas seam buttons share one tested set of rules.
*/

function getSections(doc: EmailDocument): SectionBlock[] {
  const root = doc[ROOT_BLOCK_ID];
  if (root === undefined || root.type !== "root") {
    return [];
  }
  return root.childrenIds.flatMap((id) => {
    const block = doc[id];
    return block !== undefined && block.type === "section" ? [block] : [];
  });
}

function getGlobals(doc: EmailDocument): GlobalStyles | undefined {
  const root = doc[ROOT_BLOCK_ID];
  return root !== undefined && root.type === "root" ? root.properties.globals : undefined;
}

export interface DividerSeam {
  section: SectionBlock;
  image: ImageBlock;
  above: SectionBlock | undefined;
  below: SectionBlock | undefined;
}

/*
  The divider a selection belongs to: the divider image itself, or the
  divider section around it. Null for anything else.
*/
export function findDividerSeam(doc: EmailDocument, blockId: string): DividerSeam | null {
  const block = doc[blockId];
  if (block === undefined) {
    return null;
  }
  const sectionId = block.type === "section" ? block.id : block.type === "image" ? block.parentId : null;
  const sections = getSections(doc);
  const index = sections.findIndex((section) => section.id === sectionId);
  if (index === -1) {
    return null;
  }
  const section = sections[index]!;
  const image = getDividerImage(doc, section);
  if (image === null) {
    return null;
  }
  return { section, image, above: sections[index - 1], below: sections[index + 1] };
}

/*
  The spec with its colors taken from the sections it sits between.
*/
export function matchDividerToSeam(doc: EmailDocument, seam: DividerSeam): DividerSpec {
  const colors = getSeamColors({ globals: getGlobals(doc), above: seam.above, below: seam.below });
  return {
    ...withCutsInto(seam.image.properties.divider!, colors.photoSide),
    topColor: colors.topColor,
    bottomColor: colors.bottomColor,
  };
}

/*
  The neighbor with a background photo this divider could cut into, if any.
*/
export function getDividerPhotoSide(doc: EmailDocument, seam: DividerSeam): DividerCutsInto | undefined {
  return getSeamColors({ globals: getGlobals(doc), above: seam.above, below: seam.below }).photoSide;
}

export function withCutsInto(spec: DividerSpec, cutsInto: DividerCutsInto | undefined): DividerSpec {
  const next: DividerSpec = { ...spec };
  delete next.cutsInto;
  return cutsInto === undefined ? next : { ...next, cutsInto };
}

/*
  Every op that writes one spec onto a divider: the image's spec (and its
  src, kept in step for anything that reads src directly) and the section's
  content background, which shows if the image is blocked (and behind a
  side that cuts into a photo, if that photo goes away).
*/
export function buildWriteDividerOps({ seam, spec }: { seam: DividerSeam; spec: DividerSpec }): Operation[] {
  const ops: Operation[] = [
    {
      name: "updateBlockProperties",
      blockId: seam.image.id,
      properties: { divider: spec, src: buildDividerImageUrl(spec) },
    },
  ];
  const fallbackColor = getDividerFallbackColor(spec);
  if (seam.section.properties.innerBackgroundColor !== fallbackColor) {
    ops.push({
      name: "updateBlockProperties",
      blockId: seam.section.id,
      properties: { innerBackgroundColor: fallbackColor },
    });
  }
  return ops;
}

function toStyle(spec: DividerSpec): DividerStyle {
  return {
    shape: spec.shape,
    direction: spec.direction,
    depth: spec.depth,
    count: spec.count,
    ...(spec.lineColor === undefined ? {} : { lineColor: spec.lineColor }),
    ...(spec.lineWidth === undefined ? {} : { lineWidth: spec.lineWidth }),
    ...(spec.roundness === undefined ? {} : { roundness: spec.roundness }),
  };
}

/*
  "Use this style everywhere": every OTHER divider takes this one's shape,
  direction, depth, count and line, and keeps its own colors, so the slants
  in an email run parallel.
*/
export function buildApplyStyleEverywhereOps({
  doc,
  sourceImageId,
  spec,
}: {
  doc: EmailDocument;
  sourceImageId: string;
  spec: DividerSpec;
}): Operation[] {
  const style = toStyle(spec);
  return getSections(doc).flatMap((section) => {
    const image = getDividerImage(doc, section);
    if (image === null || image.id === sourceImageId) {
      return [];
    }
    const current = image.properties.divider!;
    const next: DividerSpec = {
      shape: style.shape,
      direction: style.direction,
      depth: spec.depth,
      count: spec.count,
      topColor: current.topColor,
      bottomColor: current.bottomColor,
      ...(spec.lineColor === undefined ? {} : { lineColor: spec.lineColor }),
      ...(spec.lineWidth === undefined ? {} : { lineWidth: spec.lineWidth }),
      ...(spec.roundness === undefined ? {} : { roundness: spec.roundness }),
      ...(current.cutsInto === undefined ? {} : { cutsInto: current.cutsInto }),
    };
    return [
      {
        name: "updateBlockProperties",
        blockId: image.id,
        properties: { divider: next, src: buildDividerImageUrl(next) },
      } satisfies Operation,
    ];
  });
}

export function countDividers(doc: EmailDocument): number {
  return getSections(doc).filter((section) => getIsDividerSection(doc, section)).length;
}

/*
  A new divider follows the ones already in the email, so they stay
  consistent without the user having to match them; the first one is a
  gentle downward slant.
*/
export function pickNewDividerStyle(doc: EmailDocument): DividerStyle {
  for (const section of getSections(doc)) {
    const image = getDividerImage(doc, section);
    if (image !== null) {
      return toStyle(image.properties.divider!);
    }
  }
  return { shape: "slant", direction: "down" };
}

/*
  Seams a divider can go into: between two sections, neither of which is
  a divider already. Keyed by the section above.
*/
export function getDividableSeamIds(doc: EmailDocument): Set<string> {
  const sections = getSections(doc);
  const ids = new Set<string>();
  for (let index = 0; index < sections.length - 1; index += 1) {
    const above = sections[index]!;
    const below = sections[index + 1]!;
    if (!getIsDividerSection(doc, above) && !getIsDividerSection(doc, below)) {
      ids.add(above.id);
    }
  }
  return ids;
}

export function buildCanvasInsertDividerOperation({
  doc,
  afterSectionId,
}: {
  doc: EmailDocument;
  afterSectionId: string;
}): AddSectionOperation | null {
  const result = buildInsertDividerOperation({ doc, afterSectionId, style: pickNewDividerStyle(doc) });
  return result.isOk ? result.op : null;
}

/*
  The canvas paints a divider from its SVG directly: instant while a slider
  is dragged, and the server's PNG is drawn from the very same SVG.
*/
export function buildDividerSvgDataUri(spec: DividerSpec): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildDividerSvg(spec))}`;
}
