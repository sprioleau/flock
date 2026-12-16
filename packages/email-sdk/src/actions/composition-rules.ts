import type { Block, SectionSurface } from "../schema/blocks";
import { generateBlockId, type RandomFn } from "../schema/ids";
import { getSectionTemplate } from "../sections/catalog";
import { hasContentForTemplate, projectParamsOntoTemplate } from "../sections/content-fit";
import { isCustomSectionPlan } from "../sections/custom-section";
import { getTextFit, type SectionBuildResult, type TextFit } from "../sections/types";
import type { DraftSectionPlan } from "./compose-draft";

/*
  COMPOSITION RULES: the design decisions code makes so a composed draft reads
  like a considered marketing email rather than one templated skeleton.

  Source: the 2026-12-09 pattern study (docs/research/email-patterns-2026-12-09.md).
  The model still picks the sections and writes every word. These rules only
  touch what the plan leaves to chance, and every one of them keeps the plan's
  own copy:

  1. LEAD. A plain image-then-text `hero` with a real photo and short copy
     stays as it is: a strong photo is a lead in its own right. With no photo
     it is re-cut as a headline-first lead, and long copy becomes a split.
     Type on a photo is never imposed: it appears only where the model chose
     it, because a real art-directed hero bakes its type into the image and
     an approximation of that should stay occasional. An overlay with no photo
     becomes headline-first, because white type on a grey placeholder is not
     a design.
  2. RHYTHM. Two body sections never share one layout, neighbours or not:
     the later one is re-cut as a sibling layout that its copy fills. A
     repeat with no such sibling (two product grids, say) is left as the
     plan wrote it, since nothing else can hold that copy.
  3. ONE ACTION. The lead's call to action is the email's main one. Where it
     has a vague label ("Learn more") and a later button to the same place
     says something specific, the specific label replaces every vague label
     for that place. A label the caller wrote that names its action, and
     every destination, is never rewritten: a closing `cta` that sends
     readers somewhere else ("Shop Men" after "Shop Women") keeps its words
     and its link and stays a real button. A button in a content section
     with another verb to another place is a secondary action and is set as
     a text link.
  4. SURFACE. At most two band sections, never two in a row; the rest sit on
     the ground. One calm ground or one or two purposeful bands, never a
     stripe pattern.
  5. VARIATION. Sibling drafts never open on the same lead layout, and each
     sibling's body is re-cut to suit its lead: an editorial split gets a
     mosaic, a headline-first sale gets a stacked list, a color-panel arch
     or a collage turns its points into shaped photos, and a lone quote
     becomes a band.
  6. NO ECHO. A closing call to action never repeats the lead's headline:
     its own support line takes the headline's place, and one with nothing
     else to say is left out, since the lead already said it.

  7. A PHOTO IN EVERY DRAFT. When the brand has photos, no draft goes out
     as text alone, however short. A draft with no image slot has its lead
     re-cut as a picture-led layout its siblings have not used (a photo
     matted on a band, a split, headline then product), or failing that a
     text section re-cut as its picture-led sibling. Nothing is added: the
     draft stays as short as it was planned.

  10. THE FIRST DRAFT LEADS ON A COLOR PANEL. Owner, batch 04: the arch
     photo on a brand-color panel with a shaped edge won 21 of 29 decided
     pairs and lost 2 of the 30 it was in. So the first draft of a set of
     two or more opens on hero-arch where the plan left the lead
     generic ("hero"), its copy is short enough for the panel's half column
     and there is a real photo to set in it. Its siblings walk the ladder as
     before (rule 5), so a set still opens on different layouts. A single
     draft takes the panel only when the host asks (shouldPreferSinglePanelLead),
     which it does once the fill shows the photo wants no treatment of its
     own: type on a calm photo, a banner crop or a subject crop
     (actions/image-masks, getShouldLeadOnPanel). Whether
     the photo keeps the arch or shows with rounded corners is the safe-zone
     verdict's call after the fill (actions/image-masks).

  9. TEXT FITS ITS LAYOUT. Every template declares how much copy its slots
     hold (textLimits). Stacked photo rows whose copy is a fragment leave
     half of each row empty, so they become columns; copy too long for a
     column becomes rows. Rule 2 never re-cuts a section into a layout its
     copy does not fit.

  Eyebrows come only from the plan. A display headline whose plan wrote none
  shows none: the sender's name would only repeat the logo above it.

  Everything here is pure and deterministic: same plan, same email.
*/

/*
  A display headline longer than this is not "short copy" (it is also the
  point at which headline fitting starts stepping the size down).
*/
export const SHORT_HEADLINE_MAX_CHARS = 40;

/*
  Support copy longer than this does not fit on a photo without crowding it.
*/
export const SHORT_BODY_MAX_CHARS = 120;

/*
  Most band sections one email carries.
*/
export const MAX_BAND_SECTIONS = 2;

/*
  The lead layouts, in the order a set of variations works through them:
  a strong photo, an arch on a brand-color panel, a split (editorial),
  headline-first (a sale), a two-photo collage, a photo matted on a tinted
  band, and only then type on a photo (corner-anchored before centred), so
  a set of variations rarely reaches it. The picture-led layouts sit early so three drafts of one
  request look like three designs, not one design three times.
*/
export const LEAD_TEMPLATE_LADDER = [
  "hero",
  "hero-arch",
  "hero-split",
  "headline-product",
  "hero-collage",
  "hero-inset",
  "hero-corner",
  "hero-overlay",
] as const;

export type LeadTemplateId = (typeof LEAD_TEMPLATE_LADDER)[number];

/*
  Lead layouts the rules may re-cut. A hero the model picked on purpose
  (overlay with a photo, headline-first, split) is left as chosen.
*/
const GENERIC_LEAD_TEMPLATE_IDS: ReadonlySet<string> = new Set(["hero"]);

/*
  Sibling layouts a section can be re-cut as when it sits next to its twin,
  first fit wins.
*/
const NEIGHBOUR_ALTERNATIVES: Readonly<Record<string, readonly string[]>> = {
  hero: ["hero-split", "hero-inset"],
  "hero-split": ["hero"],
  "feature-columns": ["feature-list", "image-trio"],
  "feature-list": ["feature-columns", "image-rows", "circle-list"],
  testimonial: ["quote-band", "testimonial-columns"],
  "testimonial-columns": ["testimonial"],
  "quote-band": ["testimonial"],
  "image-gallery": ["image-mosaic"],
  "image-mosaic": ["image-mosaic-flip", "image-gallery"],
  "image-mosaic-flip": ["image-mosaic", "image-gallery"],
  "image-trio": ["image-rows", "feature-columns", "numbered-grid"],
  "image-rows": ["image-trio", "circle-list", "feature-list", "numbered-grid"],
  "circle-list": ["image-rows", "feature-list", "numbered-grid"],
  "numbered-grid": ["image-trio", "image-rows", "circle-list"],
  stats: ["stats-grid"],
  "stats-grid": ["stats"],
  "hero-overlay": ["hero-corner"],
  "hero-corner": ["hero-overlay"],
  "hero-arch": ["hero-split"],
  "quote-portrait": ["quote-band"],
  article: ["cta"],
  cta: ["article"],
  header: ["header-centered"],
  footer: ["footer-social"],
};

/*
  Labels that name no action and no object. A button should say what
  happens ("Shop the boots"), so one of these loses to any specific label
  the plan wrote for the same destination.
*/
const VAGUE_ACTION_LABELS: ReadonlySet<string> = new Set([
  "click here",
  "discover",
  "discover more",
  "explore",
  "explore more",
  "find out more",
  "learn more",
  "more",
  "read more",
  "see more",
  "view more",
]);

export function isVagueActionLabel(label: string): boolean {
  return VAGUE_ACTION_LABELS.has(label.trim().toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " "));
}

/*
  A label's verb: its first word, lowercased, punctuation dropped.
*/
function readActionVerb(label: string): string {
  return label.trim().split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, "") ?? "";
}

function readText(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function readParams(section: DraftSectionPlan): Record<string, unknown> {
  return isCustomSectionPlan(section) ? {} : (section.params ?? {});
}

function readTemplateId(section: DraftSectionPlan): string | undefined {
  return isCustomSectionPlan(section) ? undefined : section.templateId;
}

function getCategory(section: DraftSectionPlan): string | undefined {
  const templateId = readTemplateId(section);
  return templateId === undefined ? "content" : getSectionTemplate(templateId)?.category;
}

/*
  Whether the plan supplied a real image for this section (programmatic
  callers do; the model never writes an image address).
*/
export function hasSuppliedPhoto(params: Record<string, unknown>): boolean {
  return readText(params, "imageSrc") !== undefined;
}

/*
  Whether a headline and its support line are short enough to sit on a photo.
*/
export function isShortLeadCopy(params: Record<string, unknown>): boolean {
  const headline = readText(params, "headline");
  const body = readText(params, "body");
  return (
    headline !== undefined &&
    headline.length <= SHORT_HEADLINE_MAX_CHARS &&
    (body === undefined || body.length <= SHORT_BODY_MAX_CHARS)
  );
}

/*
  Rule 1: the lead layout this copy and imagery call for.
*/
export function chooseLeadTemplateId(params: Record<string, unknown>): LeadTemplateId {
  if (!isShortLeadCopy(params)) {
    return "hero-split";
  }
  return hasSuppliedPhoto(params) ? "hero" : "headline-product";
}

/*
  Whether a lead layout can carry this copy and imagery at all: type on a
  photo needs a real photo and short copy.
*/
function isLeadEligible({ templateId, params }: { templateId: string; params: Record<string, unknown> }): boolean {
  if (templateId === "hero-overlay" || templateId === "hero-corner") {
    return hasSuppliedPhoto(params) && isShortLeadCopy(params);
  }
  /*
    The arch's copy column is half the width, so it takes short copy only.
  */
  if (templateId === "hero-arch") {
    return isShortLeadCopy(params);
  }
  if (templateId === "hero") {
    return hasSuppliedPhoto(params);
  }
  return true;
}

/*
  The params a section needs to be rebuilt as another template, element-wise
  where a list's items differ (a gallery image's link has no place in a
  mosaic, which also wants exactly three).
*/
function mapParamsOntoTemplate({
  fromTemplateId,
  toTemplateId,
  params,
}: {
  fromTemplateId: string;
  toTemplateId: string;
  params: Record<string, unknown>;
}): Record<string, unknown> | undefined {
  const template = getSectionTemplate(toTemplateId);
  if (template === undefined) {
    return undefined;
  }
  let source = params;
  if (fromTemplateId === "image-gallery" && toTemplateId === "image-mosaic") {
    const images = Array.isArray(params.images) ? (params.images as Record<string, unknown>[]) : [];
    if (images.length !== 3) {
      return undefined;
    }
    source = {
      ...params,
      images: images.map((image) => ({
        alt: image.alt,
        ...(image.src === undefined ? {} : { src: image.src }),
      })),
    };
  }
  const projected = projectParamsOntoTemplate({ template, params: source });
  return hasContentForTemplate({ template, params: projected }) ? projected : undefined;
}

/*
  Re-cut one section as another template, or return it unchanged when its
  copy does not fill that template. Nothing the plan wrote is dropped: a
  template that has no place for one of the section's params is refused.
  (A gallery image's link is the one exception, by design of the mosaic.)
*/
export function recastSection({
  section,
  templateId,
}: {
  section: DraftSectionPlan;
  templateId: string;
}): DraftSectionPlan {
  const fromTemplateId = readTemplateId(section);
  if (fromTemplateId === undefined || fromTemplateId === templateId) {
    return section;
  }
  const params = readParams(section);
  const mapped = mapParamsOntoTemplate({ fromTemplateId, toTemplateId: templateId, params });
  if (mapped === undefined) {
    return section;
  }
  const isLosingParam = Object.keys(params).some(
    (key) => params[key] !== undefined && mapped[key] === undefined,
  );
  return isLosingParam ? section : { templateId, params: mapped };
}

/*
  The index of the first body section, or -1.
*/
function findLeadIndex(sections: DraftSectionPlan[]): number {
  return sections.findIndex((section) => {
    const category = getCategory(section);
    return category !== "header" && category !== "footer";
  });
}

/*
  Rule 1 applied to one plan: re-cut a generic lead, rescue an overlay that
  has no photo to stand on.
*/
export function applyLeadRule(sections: DraftSectionPlan[]): DraftSectionPlan[] {
  const leadIndex = findLeadIndex(sections);
  const lead = leadIndex === -1 ? undefined : sections[leadIndex];
  const leadTemplateId = lead === undefined ? undefined : readTemplateId(lead);
  if (lead === undefined || leadTemplateId === undefined || getCategory(lead) !== "hero") {
    return sections;
  }
  const params = readParams(lead);
  const isGeneric = GENERIC_LEAD_TEMPLATE_IDS.has(leadTemplateId);
  const isStrandedOverlay = leadTemplateId === "hero-overlay" && !hasSuppliedPhoto(params);
  if (!isGeneric && !isStrandedOverlay) {
    return sections;
  }
  const chosen = chooseLeadTemplateId(params);
  if (chosen === leadTemplateId) {
    return sections;
  }
  const recast = recastSection({ section: lead, templateId: chosen });
  return sections.map((section, index) => (index === leadIndex ? recast : section));
}

/*
  The lead rule 10 prefers for the first draft.
*/
export const PANEL_LEAD_TEMPLATE_ID = "hero-arch";

/*
  Rule 10: the first draft's generic photo lead becomes the arch panel.
*/
export function preferPanelLead(
  plans: DraftSectionPlan[][],
  {
    hasBrandPhotos = false,
    shouldPreferSinglePanelLead = false,
  }: { hasBrandPhotos?: boolean; shouldPreferSinglePanelLead?: boolean } = {},
): DraftSectionPlan[][] {
  const [first, ...siblings] = plans;
  if (first === undefined || (siblings.length === 0 && !shouldPreferSinglePanelLead)) {
    return plans;
  }
  const leadIndex = findLeadIndex(first);
  const lead = leadIndex === -1 ? undefined : first[leadIndex];
  const leadTemplateId = lead === undefined ? undefined : readTemplateId(lead);
  if (lead === undefined || leadTemplateId === undefined || !GENERIC_LEAD_TEMPLATE_IDS.has(leadTemplateId)) {
    return plans;
  }
  const params = readParams(lead);
  const hasPhoto = hasSuppliedPhoto(params) || hasBrandPhotos;
  if (!hasPhoto || !isLeadEligible({ templateId: PANEL_LEAD_TEMPLATE_ID, params })) {
    return plans;
  }
  const recast = recastSection({ section: lead, templateId: PANEL_LEAD_TEMPLATE_ID });
  if (readTemplateId(recast) !== PANEL_LEAD_TEMPLATE_ID) {
    return plans;
  }
  return [first.map((section, index) => (index === leadIndex ? recast : section)), ...siblings];
}

/*
  Rule 5: sibling drafts never open on the same lead layout. A draft whose
  lead repeats an earlier sibling's walks the ladder from its own best fit
  and takes the first layout nobody has used that its copy and imagery can
  carry. A draft with no hero lead is already a different structure.
*/
export function diversifyLeads(plans: DraftSectionPlan[][]): DraftSectionPlan[][] {
  const usedLeads = new Set<string>();
  return plans.map((sections) => {
    const leadIndex = findLeadIndex(sections);
    const lead = leadIndex === -1 ? undefined : sections[leadIndex];
    const leadTemplateId = lead === undefined ? undefined : readTemplateId(lead);
    if (lead === undefined || leadTemplateId === undefined || getCategory(lead) !== "hero") {
      return sections;
    }
    if (!usedLeads.has(leadTemplateId)) {
      usedLeads.add(leadTemplateId);
      return sections;
    }
    const params = readParams(lead);
    const preferred = chooseLeadTemplateId(params);
    const ladder = [preferred, ...LEAD_TEMPLATE_LADDER.filter((templateId) => templateId !== preferred)];
    for (const templateId of ladder) {
      if (usedLeads.has(templateId) || !isLeadEligible({ templateId, params })) {
        continue;
      }
      const recast = recastSection({ section: lead, templateId });
      if (readTemplateId(recast) === templateId) {
        usedLeads.add(templateId);
        return sections.map((section, index) => (index === leadIndex ? recast : section));
      }
    }
    return sections;
  });
}

/*
  How each lead layout re-cuts a body section a sibling draft already used,
  so a set of variations differs below the fold too. Type on a photo (the
  launch) keeps the plan's body as written.
*/
const LEAD_BODY_TREATMENTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "hero-split": { "image-gallery": "image-mosaic", testimonial: "quote-band", "feature-list": "image-rows" },
  "headline-product": { "feature-columns": "feature-list", testimonial: "quote-band" },
  "hero-arch": { "feature-columns": "image-trio", "feature-list": "image-trio", testimonial: "quote-band" },
  "hero-collage": { "feature-columns": "image-trio", "feature-list": "image-rows", testimonial: "quote-band" },
  "hero-corner": { "feature-columns": "image-trio", "feature-list": "image-rows" },
  "hero-inset": { "feature-list": "circle-list", testimonial: "quote-band" },
};

/*
  Rule 5, below the lead: in a set of variations, each draft's body is
  re-cut by its lead's treatment, so the editorial take reads as editorial
  all the way down. Only sibling sets are touched; a single draft keeps the
  body the plan chose.
*/
export function diversifyBodies(plans: DraftSectionPlan[][]): DraftSectionPlan[][] {
  if (plans.length < 2) {
    return plans;
  }
  return plans.map((sections) => {
    const leadIndex = findLeadIndex(sections);
    const leadTemplateId = leadIndex === -1 ? undefined : readTemplateId(sections[leadIndex]!);
    const treatment = leadTemplateId === undefined ? undefined : LEAD_BODY_TREATMENTS[leadTemplateId];
    if (treatment === undefined) {
      return sections;
    }
    return sections.map((section) => {
      const templateId = readTemplateId(section);
      const alternative = templateId === undefined ? undefined : treatment[templateId];
      return alternative === undefined ? section : recastSection({ section, templateId: alternative });
    });
  });
}

/*
  Rule 2: no two body sections share a layout. A section whose layout
  appeared earlier in the email is re-cut as the first sibling layout its
  copy fills that the email has not used yet and that does not repeat the
  section after it; a repeat with no such sibling stays as planned. Headers
  and footers are frames, never repeats.
*/
export function separateAdjacentLayouts(sections: DraftSectionPlan[]): DraftSectionPlan[] {
  const result = [...sections];
  const usedTemplateIds = new Set<string>();
  for (let index = 0; index < result.length; index += 1) {
    const templateId = readTemplateId(result[index]!);
    const category = getCategory(result[index]!);
    if (templateId === undefined || category === "header" || category === "footer") {
      continue;
    }
    if (!usedTemplateIds.has(templateId)) {
      usedTemplateIds.add(templateId);
      continue;
    }
    const nextTemplateId = index + 1 < result.length ? readTemplateId(result[index + 1]!) : undefined;
    for (const alternative of NEIGHBOUR_ALTERNATIVES[templateId] ?? []) {
      if (alternative === nextTemplateId || usedTemplateIds.has(alternative)) {
        continue;
      }
      const recast = recastSection({ section: result[index]!, templateId: alternative });
      if (readTemplateId(recast) === alternative && getSectionTextFit(recast) === "fits") {
        result[index] = recast;
        usedTemplateIds.add(alternative);
        break;
      }
    }
  }
  return result;
}

/*
  Rule 9: where copy that misfits a layout goes, by which way it misfits.
  The first sibling its copy fits wins; with none the section stays.
*/
const TEXT_FIT_ALTERNATIVES: Readonly<Record<string, Partial<Record<Exclude<TextFit, "fits">, readonly string[]>>>> = {
  "image-rows": { "too-short": ["image-trio"] },
  "image-trio": { "too-long": ["image-rows"] },
  "feature-list": { "too-short": ["feature-columns"] },
  "feature-columns": { "too-long": ["feature-list"] },
};

function getSectionTextFit(section: DraftSectionPlan): TextFit {
  const templateId = readTemplateId(section);
  const template = templateId === undefined ? undefined : getSectionTemplate(templateId);
  return template === undefined ? "fits" : getTextFit({ template, params: readParams(section) });
}

export function fitTextToLayouts(sections: DraftSectionPlan[]): DraftSectionPlan[] {
  return sections.map((section) => {
    const fit = getSectionTextFit(section);
    const templateId = readTemplateId(section);
    if (fit === "fits" || templateId === undefined) {
      return section;
    }
    for (const alternative of TEXT_FIT_ALTERNATIVES[templateId]?.[fit] ?? []) {
      const recast = recastSection({ section, templateId: alternative });
      if (readTemplateId(recast) === alternative && getSectionTextFit(recast) === "fits") {
        return recast;
      }
    }
    return section;
  });
}

/*
  What rule 3 decided for one plan: the sections with their labels unified,
  and which section positions hold a secondary action to set as a text link.
*/
export interface PrimaryActionResult {
  sections: DraftSectionPlan[];
  secondaryActionIndexes: ReadonlySet<number>;
  primaryLabel?: string;
}

/*
  The template whose whole job is the closing button.
*/
const CLOSING_ACTION_TEMPLATE_ID = "cta";

/*
  Rule 3: one primary action. The lead's button is the primary action: it
  is the one the email opens on, and it often sits on a photo, where a text
  link would not read. The caller's own call to action is never rewritten:
  every destination stays as planned, and a label is replaced only when it
  names no action ("Learn more") and the plan wrote a specific label for the
  same destination, which then reads the same on every button to it. A
  closing `cta` section keeps whatever it planned and always stays a real
  button. In a content section, a button with the primary verb keeps its
  own object ("Shop the Cruiser"); anything else is a secondary action.
*/
export function unifyPrimaryAction(sections: DraftSectionPlan[]): PrimaryActionResult {
  const actions = sections.flatMap((section, index) => {
    const params = readParams(section);
    const label = readText(params, "ctaLabel");
    const href = readText(params, "ctaHref");
    const category = getCategory(section);
    if (label === undefined || href === undefined || category === "header" || category === "footer") {
      return [];
    }
    return [{ index, label, href, verb: readActionVerb(label) }];
  });
  const lead = actions[0];
  if (lead === undefined) {
    return { sections, secondaryActionIndexes: new Set() };
  }
  const specificLabel = isVagueActionLabel(lead.label)
    ? actions.find((action) => action.href === lead.href && !isVagueActionLabel(action.label))?.label
    : undefined;
  const primary =
    specificLabel === undefined ? lead : { ...lead, label: specificLabel, verb: readActionVerb(specificLabel) };
  const unified = [...sections];
  for (const action of actions) {
    if (specificLabel === undefined || action.href !== primary.href || !isVagueActionLabel(action.label)) {
      continue;
    }
    const section = unified[action.index]!;
    unified[action.index] = {
      ...section,
      params: { ...readParams(section), ctaLabel: specificLabel },
    } as DraftSectionPlan;
  }
  const secondaryActionIndexes = new Set<number>();
  for (const action of actions.slice(1)) {
    const isClosingAction = readTemplateId(unified[action.index]!) === CLOSING_ACTION_TEMPLATE_ID;
    if (isClosingAction || action.href === primary.href) {
      continue;
    }
    if (action.verb !== primary.verb) {
      secondaryActionIndexes.add(action.index);
    }
  }
  return { sections: unified, secondaryActionIndexes, primaryLabel: primary.label };
}

/*
  Headline text compared for repetition: case, punctuation and spacing aside.
*/
function normalizeHeadline(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/*
  What rule 6 decided for one plan: the sections with echoes rewritten, and
  which positions hold a closing call to action with nothing of its own to
  say, to leave out.
*/
export interface HeadlineEchoResult {
  sections: DraftSectionPlan[];
  redundantSectionIndexes: ReadonlySet<number>;
}

/*
  Rule 6: a closing call to action never repeats the lead's headline. Its
  own support line becomes its headline (it no longer has anything to
  support), and when it has none the section is redundant: the lead already
  said it, with the same button.
*/
export function removeHeadlineEchoes(sections: DraftSectionPlan[]): HeadlineEchoResult {
  const leadIndex = findLeadIndex(sections);
  const leadHeadline = leadIndex === -1 ? undefined : readText(readParams(sections[leadIndex]!), "headline");
  const redundantSectionIndexes = new Set<number>();
  if (leadHeadline === undefined) {
    return { sections, redundantSectionIndexes };
  }
  const echoed = normalizeHeadline(leadHeadline);
  const result = sections.map((section, index) => {
    const params = readParams(section);
    const headline = readText(params, "headline");
    if (
      index === leadIndex ||
      readTemplateId(section) !== CLOSING_ACTION_TEMPLATE_ID ||
      headline === undefined ||
      normalizeHeadline(headline) !== echoed
    ) {
      return section;
    }
    const body = readText(params, "body");
    if (body === undefined || normalizeHeadline(body) === echoed) {
      redundantSectionIndexes.add(index);
      return section;
    }
    const { body: _promotedBody, ...rest } = params;
    return { ...section, params: { ...rest, headline: body } } as DraftSectionPlan;
  });
  return { sections: result, redundantSectionIndexes };
}

/*
  Set a built section's buttons as quiet text links: same words, same
  destination, same alignment. The link takes the theme's link colour.
*/
export function demoteButtonsToLinks({
  built,
  random,
}: {
  built: SectionBuildResult;
  random: RandomFn;
}): SectionBuildResult {
  const replacedIds = new Map<string, string>();
  const children: Block[] = built.children.map((block) => {
    if (block.type !== "button") {
      return block;
    }
    const linkId = generateBlockId("link", random);
    replacedIds.set(block.id, linkId);
    return {
      id: linkId,
      type: "link",
      parentId: block.parentId,
      childrenIds: [],
      properties: {
        text: block.properties.label,
        href: block.properties.href,
        align: block.properties.align ?? "center",
        fontSize: 16,
        isUnderlined: true,
      },
    } as Block;
  });
  if (replacedIds.size === 0) {
    return built;
  }
  const rewire = (ids: string[]): string[] => ids.map((id) => replacedIds.get(id) ?? id);
  return {
    section: { ...built.section, childrenIds: rewire(built.section.childrenIds) },
    children: children.map((block) =>
      block.childrenIds.some((id) => replacedIds.has(id))
        ? ({ ...block, childrenIds: rewire(block.childrenIds) } as Block)
        : block,
    ),
  };
}

/*
  Rule 4: which band sections keep their band. At most two, never two in a
  row; a section that loses its band sits on the ground. Inverse sections
  count as bands. Positions are the draft's sections in reading order.
*/
export function limitBandSurfaces(
  surfaces: readonly (SectionSurface | undefined)[],
): (SectionSurface | undefined)[] {
  let bandCount = 0;
  let isPreviousBand = false;
  return surfaces.map((surface) => {
    const isBand = surface === "band" || surface === "inverse";
    if (!isBand) {
      isPreviousBand = false;
      return surface;
    }
    if (isPreviousBand || bandCount >= MAX_BAND_SECTIONS) {
      isPreviousBand = false;
      return undefined;
    }
    bandCount += 1;
    isPreviousBand = true;
    return surface;
  });
}

/*
  Lead layouts that carry a photo, in the order rule 7 tries them on a
  draft that has none: the inset keeps short copy short and crops any photo
  to a sensible 3:2, the split takes long copy, headline-product sets the
  type first.
*/
const PHOTO_LEAD_TEMPLATE_IDS = ["hero-inset", "hero-split", "headline-product"] as const;

/*
  Whether a section has a place for a photo. A custom section is built
  from text, buttons, links and rules only.
*/
function getHasPhotoSlot(section: DraftSectionPlan): boolean {
  const templateId = readTemplateId(section);
  const template = templateId === undefined ? undefined : getSectionTemplate(templateId);
  if (template === undefined || template.category === "header" || template.category === "footer") {
    return false;
  }
  return template.contentRequirements.imageCount > 0;
}

function getHasPhotoSlotTemplate(templateId: string): boolean {
  return (getSectionTemplate(templateId)?.contentRequirements.imageCount ?? 0) > 0;
}

/*
  Rule 7 for one draft: the draft with one section re-cut to carry a photo,
  or the draft as planned when it already has one or nothing can be re-cut
  without losing copy. `siblingLeadTemplateIds` are the leads the other
  drafts of the set open on, tried last so the set still differs.
*/
function ensurePhotoSlot({
  sections,
  siblingLeadTemplateIds,
}: {
  sections: DraftSectionPlan[];
  siblingLeadTemplateIds: ReadonlySet<string>;
}): DraftSectionPlan[] {
  if (sections.some(getHasPhotoSlot)) {
    return sections;
  }
  const leadIndex = findLeadIndex(sections);
  const lead = leadIndex === -1 ? undefined : sections[leadIndex];
  if (lead !== undefined && getCategory(lead) === "hero") {
    const ladder = [
      ...PHOTO_LEAD_TEMPLATE_IDS.filter((templateId) => !siblingLeadTemplateIds.has(templateId)),
      ...PHOTO_LEAD_TEMPLATE_IDS.filter((templateId) => siblingLeadTemplateIds.has(templateId)),
    ];
    for (const templateId of ladder) {
      const recast = recastSection({ section: lead, templateId });
      if (readTemplateId(recast) === templateId) {
        return sections.map((section, index) => (index === leadIndex ? recast : section));
      }
    }
  }
  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index]!;
    const templateId = readTemplateId(section);
    const category = getCategory(section);
    if (templateId === undefined || category === "header" || category === "footer") {
      continue;
    }
    for (const alternative of (NEIGHBOUR_ALTERNATIVES[templateId] ?? []).filter(getHasPhotoSlotTemplate)) {
      const recast = recastSection({ section, templateId: alternative });
      if (readTemplateId(recast) === alternative) {
        return sections.map((candidate, candidateIndex) => (candidateIndex === index ? recast : candidate));
      }
    }
  }
  return sections;
}

/*
  Rule 7 over a set of sibling drafts.
*/
export function ensurePhotoInEveryDraft(plans: DraftSectionPlan[][]): DraftSectionPlan[][] {
  const result = [...plans];
  result.forEach((sections, draftIndex) => {
    const siblingLeadTemplateIds = new Set(
      result.flatMap((sibling, siblingIndex) => {
        const leadIndex = siblingIndex === draftIndex ? -1 : findLeadIndex(sibling);
        const templateId = leadIndex === -1 ? undefined : readTemplateId(sibling[leadIndex]!);
        return templateId === undefined ? [] : [templateId];
      }),
    );
    result[draftIndex] = ensurePhotoSlot({ sections, siblingLeadTemplateIds });
  });
  return result;
}

/*
  RULE 8. Photos to spare become photo tiles. A draft that leaves photos
  unused while it shows a row of text tiles (feature columns or a feature
  list) re-cuts that row as photo tiles, when the photos left over cover
  every tile. Sea Wolf's short draft listed "Pre-order bread" and "Or
  subscribe" as text beside four unused bakery photos. Which photo goes on
  which tile is still the fill's call, and its caption rules hold: a tile
  no photo fits is re-cut back to text afterwards.

  Spare photos are counted per draft: the host's photo count less one photo
  per photo slot section, and one per tile for tile sections.
*/
const PHOTO_TILE_ALTERNATIVES: Readonly<Record<string, string>> = {
  "feature-columns": "image-trio",
  "feature-list": "image-rows",
};

function countTiles(section: DraftSectionPlan): number {
  const params = readParams(section);
  const tiles = params.features ?? params.items;
  return Array.isArray(tiles) ? tiles.length : 0;
}

function countPhotosWanted(section: DraftSectionPlan): number {
  if (!getHasPhotoSlot(section)) {
    return 0;
  }
  return Math.max(1, countTiles(section));
}

export function usePhotosToSpare({ sections, photoCount }: { sections: DraftSectionPlan[]; photoCount: number }): DraftSectionPlan[] {
  let spare = photoCount - sections.reduce((sum, section) => sum + countPhotosWanted(section), 0);
  return sections.map((section) => {
    const templateId = readTemplateId(section);
    const alternative = templateId === undefined ? undefined : PHOTO_TILE_ALTERNATIVES[templateId];
    const tiles = countTiles(section);
    if (alternative === undefined || tiles < 2 || tiles > spare) {
      return section;
    }
    const recast = recastSection({ section, templateId: alternative });
    if (readTemplateId(recast) !== alternative) {
      return section;
    }
    spare -= tiles;
    return recast;
  });
}

export interface CompositionRulesOptions {
  /*
    Whether the brand has photos to fill image slots with. Only then does
    rule 7 give a text-only draft a photo; without photos an image slot
    would only be removed again or show a placeholder.
  */
  hasBrandPhotos?: boolean;
  /*
    How many distinct photos the host can fill slots with. When given,
    rule 8 turns text tiles into photo tiles while photos are left over.
  */
  photoCount?: number;
  /*
    Whether a lone draft opens on the color panel too (rule 10). The host
    decides after the fill, once the photo is known.
  */
  shouldPreferSinglePanelLead?: boolean;
}

/*
  Every plan-level rule for one set of sibling drafts, in order.
*/
export function applyCompositionRules(
  plans: DraftSectionPlan[][],
  { hasBrandPhotos = false, photoCount, shouldPreferSinglePanelLead = false }: CompositionRulesOptions = {},
): DraftSectionPlan[][] {
  const diversified = diversifyBodies(
    diversifyLeads(preferPanelLead(plans, { hasBrandPhotos, shouldPreferSinglePanelLead }).map(applyLeadRule)),
  );
  const withPhotos = hasBrandPhotos ? ensurePhotoInEveryDraft(diversified) : diversified;
  const withSpareTiles =
    photoCount === undefined ? withPhotos : withPhotos.map((sections) => usePhotosToSpare({ sections, photoCount }));
  return withSpareTiles.map((sections) => separateAdjacentLayouts(fitTextToLayouts(sections)));
}
