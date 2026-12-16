import type { Operation } from "../operations/ops";
import type { Block, ImageBlock, ImageShape, TextBlock } from "../schema/blocks";
import type { RandomFn } from "../schema/ids";
import { assessImageFit, getIsOverlaySafe, getMaskVerdicts, type ImageSafeZone, type SuitabilityMask } from "../render/safe-zone";
import { getShapeCropAspect } from "../render/shape-crop";
import { heroOverlayTemplate } from "../sections/templates/hero-overlay";
import { SHORT_BODY_MAX_CHARS, SHORT_HEADLINE_MAX_CHARS } from "./composition-rules";
import { MAX_LEAD_IMAGE_ASPECT } from "./lead-image-proportion";
import { FALLBACK_CORNER_RADIUS } from "./safe-zone-guard";

/*
  PICTURE TREATMENT AFTER THE FILL. Composition decides layouts before it
  knows which photo lands where; these passes run once the fill has put real
  pictures in the slots and their safe zones (render/safe-zone) can be read.

  MASKS. Owner, calibration round 2: the leaf mask was "strange and
  overused", "shapes nice in moderation" and "mask shapes make sense for the
  image content". So a template's shape (an arch over a trio, circles down a
  list) is a candidate, not a decision:

  1. A mask stays only where the analysis says it suits every picture it
     cuts (getMaskVerdicts: an arch for a tall centred bottle, a circle for
     one compact subject). A picture with no analysis gets no mask.
  2. A template whose shape is the template (SHAPE_TEMPLATE_IDS: hero-arch,
     circle-list, quote-portrait) keeps its shape wherever it fits every
     picture, that is cuts no face, words or logo (assessImageFit), even
     when the shape is not the one the picture would suit best. Without
     its shape it is only a plainer copy of another template: batch 04's
     hero-arch and circle-list drafts never showed an arch or a circle.
  3. At most one section of the email keeps a mask, so one shape at most.
     The shape templates are offered it first, in reading order, then
     every other masked section.
  4. The brand's own picture treatment wins when one is known: see
     BrandImageTreatment.

  A picture that loses its mask keeps the proportion the mask cropped it to
  (a trio of arches stays a level row of 4:5 tiles) and shows with rounded
  corners.

  OVERLAY. Owner, Pistils: the lead "could be an overlay since nothing in
  the image is the main subject". A plain one-column photo lead becomes
  type on the photo when getIsOverlaySafe clears the photo (a photo, no
  words in it, no face or main subject under the text) and its copy is
  short. At most one draft of a set leads on a photo, so siblings still
  open on different layouts (composition rule 5).
*/

/*
  THE HOOK FOR A BRAND'S OWN PICTURE TREATMENT. No brand kit field records
  one yet (style transfer may learn it from past campaigns). When it does,
  pass it here: "none" keeps every picture rectangular, a mask name allows
  that mask only (still only where it suits the picture).
*/
export interface BrandImageTreatment {
  mask?: SuitabilityMask | "none";
}

const SHAPE_MASKS: Partial<Record<ImageShape, SuitabilityMask>> = {
  circle: "circle",
  pill: "pill",
  "arch-top": "arch",
  "arch-bottom": "arch",
  leaf: "leaf",
  "leaf-mirrored": "leaf",
};

type AddSectionOp = Extract<Operation, { name: "addSection" }>;

function isContentImage(block: Block): block is ImageBlock {
  return block.type === "image" && block.properties.divider === undefined && block.properties.role !== "logo";
}

/*
  Whether an image is cut to a non-rectangular shape. Uniform rounded
  corners ("soft", a corner radius) are not a mask.
*/
export function getIsMaskedImage(properties: ImageBlock["properties"]): boolean {
  return properties.shapeCorners !== undefined || (properties.shape !== undefined && properties.shape !== "soft");
}

export const SHAPE_TEMPLATE_IDS: ReadonlySet<string> = new Set(["hero-arch", "circle-list", "quote-portrait"]);

function getDoesMaskSuit({
  properties,
  safeZone,
  treatment,
  isShapeTemplate,
}: {
  properties: ImageBlock["properties"];
  safeZone: ImageSafeZone | undefined;
  treatment: BrandImageTreatment | undefined;
  isShapeTemplate: boolean;
}): boolean {
  const mask = properties.shape === undefined ? undefined : SHAPE_MASKS[properties.shape];
  if (mask === undefined || properties.shapeCorners !== undefined || safeZone === undefined) return false;
  if (treatment?.mask === "none" || (treatment?.mask !== undefined && treatment.mask !== mask)) return false;
  if (isShapeTemplate) return assessImageFit({ properties, safeZone }).fit !== "clips";
  return getMaskVerdicts(safeZone)[mask].suits;
}

/*
  The image shown whole at the proportion its mask cropped it to, with
  rounded corners.
*/
function unmask(properties: ImageBlock["properties"]): ImageBlock["properties"] {
  const cropAspect = getShapeCropAspect(properties);
  const { shape: _shape, shapeRotation: _rotation, shapeCorners: _corners, ...rest } = properties;
  return {
    ...rest,
    ...(properties.aspect === undefined && cropAspect?.preset != null ? { aspect: cropAspect.preset } : {}),
    borderRadius: Math.max(properties.borderRadius ?? 0, FALLBACK_CORNER_RADIUS),
  };
}

/*
  One draft's ops with masks kept only where they suit, in one section at most.
*/
export function settleImageMasks({
  ops,
  safeZones,
  treatment,
  sectionTemplateIds = {},
}: {
  ops: readonly Operation[];
  safeZones: ReadonlyMap<string, ImageSafeZone>;
  treatment?: BrandImageTreatment;
  /*
    ComposedDraft.sectionTemplateIds: which sections are shape templates.
  */
  sectionTemplateIds?: Readonly<Record<string, string>>;
}): Operation[] {
  const maskedOf = (op: Operation): ImageBlock[] =>
    op.name === "addSection" && op.children !== undefined
      ? op.children.filter((block): block is ImageBlock => isContentImage(block) && getIsMaskedImage(block.properties))
      : [];
  const isShapeSection = (op: AddSectionOp): boolean => SHAPE_TEMPLATE_IDS.has(sectionTemplateIds[op.section.id] ?? "");
  const sectionOps = ops.filter((op): op is AddSectionOp => op.name === "addSection" && maskedOf(op).length > 0);
  const candidates = [...sectionOps.filter(isShapeSection), ...sectionOps.filter((op) => !isShapeSection(op))];
  const keptOp = candidates.find((op) =>
    maskedOf(op).every((block) =>
      getDoesMaskSuit({
        properties: block.properties,
        safeZone: safeZones.get(block.properties.src),
        treatment,
        isShapeTemplate: isShapeSection(op),
      }),
    ),
  );
  return ops.map((op) => {
    if (op.name !== "addSection" || op.children === undefined || op === keptOp || maskedOf(op).length === 0) return op;
    const children = op.children.map((block) =>
      isContentImage(block) && getIsMaskedImage(block.properties)
        ? ({ ...block, properties: unmask(block.properties) } as Block)
        : block,
    );
    return { ...op, children };
  });
}

/*
  ---------------------------------------------------------------------------
  Overlay lead
  ---------------------------------------------------------------------------
*/

function plainTextOf(node: unknown): string {
  if (node === null || typeof node !== "object") return "";
  const record = node as { text?: unknown; content?: unknown };
  const own = typeof record.text === "string" ? record.text : "";
  const children = Array.isArray(record.content) ? record.content.map(plainTextOf).join("") : "";
  return own + children;
}

interface PlainLead {
  op: AddSectionOp;
  image: ImageBlock;
  eyebrow?: string;
  headline: string;
  body: string;
  ctaLabel?: string;
  ctaHref?: string;
}

/*
  The draft's lead when it is a plain one-column photo lead (`hero`, photo
  then type, or `headline-product`, headline then photo then type): one
  photo, one level-1 headline, one paragraph of support, at most an eyebrow
  above the headline and one button. Spacers are ignored; anything else (a
  row, a second photo, a mask, a list) is not a plain lead.
*/
function findLeadSection(ops: readonly Operation[]): AddSectionOp | undefined {
  return ops
    .filter((op): op is AddSectionOp => op.name === "addSection")
    .slice(1)
    .find((op) => (op.children ?? []).some((block) => block.type === "text"));
}

function readPlainLead(ops: readonly Operation[]): PlainLead | null {
  const lead = findLeadSection(ops);
  if (lead === undefined || lead.children === undefined || lead.section.properties.backgroundImageUrl !== undefined) {
    return null;
  }
  const byId = new Map(lead.children.map((block) => [block.id, block]));
  let image: ImageBlock | undefined;
  let eyebrow: string | undefined;
  let headline: string | undefined;
  let body: string | undefined;
  let button: Extract<Block, { type: "button" }> | undefined;
  for (const id of lead.section.childrenIds) {
    const block = byId.get(id);
    if (block === undefined || block.type === "spacer") continue;
    if (block.type === "image") {
      if (image !== undefined || !isContentImage(block) || getIsMaskedImage(block.properties)) return null;
      image = block;
      continue;
    }
    if (block.type === "button") {
      if (button !== undefined) return null;
      button = block;
      continue;
    }
    if (block.type !== "text") return null;
    for (const node of (block as TextBlock).properties.text.content ?? []) {
      const typed = node as { type?: string; attrs?: { level?: number } };
      const text = plainTextOf(node).trim();
      if (text.length === 0) continue;
      if (typed.type === "heading" && typed.attrs?.level === 1 && headline === undefined) {
        headline = text;
      } else if (typed.type === "paragraph" && headline === undefined && block.properties.textTransform === "uppercase" && eyebrow === undefined) {
        eyebrow = text;
      } else if (typed.type === "paragraph" && headline !== undefined && body === undefined) {
        body = text;
      } else {
        return null;
      }
    }
  }
  if (image === undefined || headline === undefined || body === undefined) return null;
  return {
    op: lead,
    image,
    ...(eyebrow === undefined ? {} : { eyebrow }),
    headline,
    body,
    ...(button === undefined ? {} : { ctaLabel: button.properties.label, ctaHref: button.properties.href }),
  };
}

function getIsOverlayLead(ops: readonly Operation[]): boolean {
  const lead = findLeadSection(ops);
  return lead?.section.properties.backgroundImageUrl !== undefined && lead.section.properties.backgroundOverlay !== undefined;
}

const MAX_BUILD_ATTEMPTS = 5;

function buildOverlayLead({
  lead,
  usedIds,
  random,
}: {
  lead: PlainLead;
  usedIds: ReadonlySet<string>;
  random: RandomFn;
}): AddSectionOp | null {
  const params = heroOverlayTemplate.paramsSchema.parse({
    ...(lead.eyebrow === undefined ? {} : { eyebrow: lead.eyebrow }),
    headline: lead.headline,
    body: lead.body,
    imageAlt: lead.image.properties.alt,
    imageSrc: lead.image.properties.src,
    ...(lead.ctaLabel === undefined || lead.ctaHref === undefined ? {} : { ctaLabel: lead.ctaLabel, ctaHref: lead.ctaHref }),
  });
  for (let attempt = 0; attempt < MAX_BUILD_ATTEMPTS; attempt += 1) {
    const built = heroOverlayTemplate.build({ params, random });
    if (built.children.some((block) => usedIds.has(block.id))) continue;
    const sectionId = lead.op.section.id;
    return {
      ...lead.op,
      section: { ...built.section, id: sectionId, properties: { ...lead.op.section.properties, ...built.section.properties } },
      children: built.children.map((block) =>
        block.parentId === built.section.id ? ({ ...block, parentId: sectionId } as Block) : block,
      ),
    };
  }
  return null;
}

/*
  A set of sibling drafts with at most one plain lead re-cut as type on its
  photo, where the photo is safe for it and no sibling already leads that way.
*/
export function chooseOverlayLeads({
  drafts,
  safeZones,
  random = Math.random,
}: {
  drafts: readonly (readonly Operation[])[];
  safeZones: ReadonlyMap<string, ImageSafeZone>;
  random?: RandomFn;
}): Operation[][] {
  let hasOverlayLead = drafts.some(getIsOverlayLead);
  return drafts.map((ops) => {
    if (hasOverlayLead) return [...ops];
    const lead = readPlainLead(ops);
    if (
      lead === null ||
      lead.headline.length === 0 ||
      lead.headline.length > SHORT_HEADLINE_MAX_CHARS ||
      lead.body.length === 0 ||
      lead.body.length > SHORT_BODY_MAX_CHARS ||
      !getIsOverlaySafe(safeZones.get(lead.image.properties.src))
    ) {
      return [...ops];
    }
    const usedIds = new Set(
      ops.flatMap((op) => (op.name === "addSection" ? [op.section.id, ...(op.children ?? []).map((block) => block.id)] : [])),
    );
    const overlay = buildOverlayLead({ lead, usedIds, random });
    if (overlay === null) return [...ops];
    hasOverlayLead = true;
    return ops.map((op) => (op === lead.op ? overlay : op));
  });
}

/*
  ---------------------------------------------------------------------------
  The panel lead for a single draft
  ---------------------------------------------------------------------------

  Round 3: the arch photo on a brand-color panel is the preferred lead. In
  a set the first draft takes it at composition. A lone draft takes it only
  once the fill shows its photo asks for no treatment of its own, so the
  host composes, fills, asks this, and composes again with the panel when
  the answer is yes. A plain lead with short copy keeps its photo above the
  type when:
  - the photo is calm enough to carry the type (the overlay, above);
  - the photo is a strip (actions/lead-image-proportion crops it to a hero);
  - the photo is a product on a plain backdrop (actions/subject-crop).
*/
export function getShouldLeadOnPanel({
  ops,
  safeZones,
  imageAspects,
  plainBackdropSrcs = new Set(),
}: {
  ops: readonly Operation[];
  safeZones: ReadonlyMap<string, ImageSafeZone>;
  imageAspects: ReadonlyMap<string, number>;
  plainBackdropSrcs?: ReadonlySet<string>;
}): boolean {
  const lead = readPlainLead(ops);
  if (
    lead === null ||
    lead.headline.length > SHORT_HEADLINE_MAX_CHARS ||
    lead.body.length > SHORT_BODY_MAX_CHARS
  ) {
    return false;
  }
  const src = lead.image.properties.src;
  const aspect = imageAspects.get(src);
  return (
    !getIsOverlaySafe(safeZones.get(src)) &&
    (aspect === undefined || aspect <= MAX_LEAD_IMAGE_ASPECT) &&
    !plainBackdropSrcs.has(src)
  );
}
