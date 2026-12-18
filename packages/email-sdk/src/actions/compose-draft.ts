import { balanceAlignment } from "./alignment-rhythm";
import { z } from "zod";
import {
  AUTO_DIVIDER_CHOICES,
  insertAutoDividers,
  resolveAutoDividerStyle,
} from "../dividers/auto-dividers";
import { balanceDividerSpacing } from "../dividers/divider-spacing";
import { dropStackedHairlinesFromOps } from "../dividers/hairlines";
import { PAGE_THEME_REFERENCE, themeReferenceSchema } from "./theme-target";
import type { Operation } from "../operations/ops";
import { getSectionTemplate, SECTION_TEMPLATES } from "../sections/catalog";
import {
  findContentFittingTemplate,
  hasContentForTemplate,
} from "../sections/content-fit";
import { getTemplateParamKeys as readTemplateParamKeys } from "../sections/types";
import type { SectionCategory } from "../sections/types";
import {
  buildCustomSection,
  customSectionSchema,
  isCustomSectionPlan,
} from "../sections/custom-section";
import { generateBlockId, ROOT_BLOCK_ID, type RandomFn } from "../schema/ids";
import type { Block } from "../schema/blocks";
import type { GlobalStyles } from "../schema/globals";
import type { EmailDocument } from "../store/document";
import type { SectionBuildResult } from "../sections/types";
import { applyColorBand, colorPalePanels, ensureSetBand } from "./composition-color";
import { getSurfaceContrast, SURFACE_TEXT_MIN_CONTRAST } from "../render/surface";
import {
  applyCompositionRules,
  demoteButtonsToLinks,
  limitBandSurfaces,
  removeHeadlineEchoes,
  unifyPrimaryAction,
} from "./composition-rules";

/*
  The create-draft composition primitive.

  WHY THIS EXISTS. `createDraft` used to take exactly one argument — `count` —
  and every new draft opened on the same generic starter email. A new draft
  was therefore the one thing the agent could create but could never fill:
  content actions apply to the document the turn is pinned to (the drafts bar
  never activates an agent-created draft), so "make me a draft about X" had no
  expressible form. The model's only way to produce content about X was to
  rewrite the draft already on screen — which is exactly the reported bug
  (existing content wiped and rebuilt in place).

  THE PRINCIPLE (same as scaffoldSection / styleTextSpan): the model-facing
  input stays intent-level — "a draft named this, made of these sections, with
  this copy" — and ALL of the complexity is a deterministic translation inside
  the SDK:

  - COMPLETENESS. Every composed draft is a real email: a header section, at
    least one body section, and a footer section. A plan that omits any of the
    three is repaired here, not rejected — an under-specified plan still
    produces something the user could send.
  - THEME INHERITANCE. The new draft opens under the theme the user is already
    looking at (the source document's `root.properties.globals`), unless the
    caller explicitly opts out.
  - CONTENT CARRY-OVER, WHEN THE SOURCE DRAFT IS THE SUBJECT. Params the model
    left unspecified are filled from the SOURCE draft's own content — its
    headline, its supporting paragraph, its call to action, its brand name —
    so "another version of this" continues the email the user is working on
    instead of starting from placeholder copy. The caller decides
    (`shouldCarryOverSourceCopy`); see the note on that field for the case
    where this default is not merely unhelpful but dishonest.
  - REAL VARIATION. Asking for several drafts at once and describing them
    identically is the common model failure; identical plans are deterministically
    diversified (plain hero ⇄ split hero, feature columns ⇄ feature list, …) so
    "explore some ideas" yields structurally different emails, not N copies.
  - DESIGNED, NOT TEMPLATED. The composition rules (./composition-rules)
    re-cut the lead to suit its photo and copy, keep neighbouring layouts
    apart, give siblings different leads, keep one primary action and cap the
    bands, all without changing a word the plan wrote.

  The output is a list of plain `addSection` (+ optional `applyTheme`)
  operations per draft — the same replayable ops any other edit produces — so
  a composed draft has an ordinary op log, history, and undo from birth.
*/

/*
  ---------------------------------------------------------------------------
  Limits
  ---------------------------------------------------------------------------
*/

/*
  Ceiling on drafts created by one createDraft call.
*/
export const MAX_CREATE_DRAFT_COUNT = 5;

/*
  Ceiling on sections in one composed draft's plan (before repair).

  10 was sized for the generic starter case (a handful of hand-planned
  sections) and silently doubled as a content ceiling: a reference page with
  a dozen real items (events, products, team members, listings) could never
  produce a plan that named them all, however faithfully the model tried to
  build one — the schema rejected the plan before a single section landed.
  16 leaves room for a header, a footer, and up to 14 body sections, which is
  "within reason" for even a content-rich page — the model is still expected
  to summarize a long tail in prose rather than naming every item past a
  representative, recent sample (see tool-guidance.ts's source-page
  workflow).
*/
export const MAX_DRAFT_PLAN_SECTIONS = 16;

/*
  Longest draft name accepted from the model.
*/
export const DRAFT_NAME_MAX_LENGTH = 60;

/*
  Longest text clue carried over from the source draft into a param.
*/
const MAX_CLUE_LENGTH = 300;

/*
  ---------------------------------------------------------------------------
  Input schema (what the model sees)
  ---------------------------------------------------------------------------
*/

/*
  The template id is a string checked against the catalog, not an enum: the
  catalog listing already names every id once, and an enum here repeated all
  of them in every createDraft and rebuildEmail declaration, so each new
  template cost three times its name in tokens on every turn. The check
  keeps an unknown id a repairable error that lists the valid ones.
*/
const templateIdValues: ReadonlySet<string> = new Set(SECTION_TEMPLATES.map((template) => template.id));

const catalogSectionPlanSchema = z
  .strictObject({
    templateId: z
      .string()
      .refine((templateId) => templateIdValues.has(templateId), {
        message: `Not a catalog templateId. Valid templateIds: ${[...templateIdValues].join(", ")}.`,
      })
      .describe(
        "A section catalog templateId (see the section catalog listing in your instructions).",
      ),
    params: z
      .looseObject({})
      .optional()
      .describe(
        "The template's CONTENT params, as scaffoldSection takes them — pass the copy this draft should actually say. WRITE EVERY PARAM YOURSELF whenever you are building from something outside this draft (a page you fetched, a person you looked up, a brief the user typed): a section you leave empty is NOT filled with sample text, it is rebuilt as a different template or left out of the draft entirely. Leave params out only when you are making another version of the draft the user is already looking at — there, and only there, its own copy fills the gaps.",
      ),
  })
  .describe("One section of a new draft: which catalog template, and its copy.");

const customSectionPlanSchema = z
  .strictObject({
    custom: customSectionSchema.describe(
      "A bounded custom layout. Use only when no catalog template preserves the source structure; keep every word faithful to the source.",
    ),
  })
  .describe("A genuinely custom section, translated into safe theme-native blocks.");

export const draftSectionPlanSchema = z
  .union([catalogSectionPlanSchema, customSectionPlanSchema])
  .describe("One section of a new draft: a catalog template or a bounded custom layout.");

export type DraftSectionPlan = z.infer<typeof draftSectionPlanSchema>;

/*
  Options that belong to the createDraft CALL, never to one draft inside it.

  The distinction is arbitrary from where the model sits, and it guesses wrong
  in a predictable direction: "shouldInheritTheme" reads exactly like a
  property OF a draft ("should this draft inherit the theme"), so it gets
  written inside the draft object. `drafts[i]` is strict, so that is a hard
  rejection whose default message names the stray key without saying where it
  should have gone -- and the model, told only that the key is unrecognised,
  has no reason to try the other object.

  Observed on a real turn: a complete five-section plan, every section valid,
  discarded because `shouldInheritTheme: true` sat one level too deep.
*/
const CREATE_DRAFT_CALL_OPTION_KEYS = ["count", "shouldInheritTheme", "theme", "groupName"] as const;

/*
  Say where a misplaced key belongs, and only then that it is unrecognised.
  This is the same lesson as scaffoldSection's union error: a schema that
  knows exactly what the caller meant should say so, because the repair round
  is the only thing standing between a good plan and a discarded turn.
*/
function describeDraftPlanFailure(keys: readonly string[]): string {
  const misplaced = keys.filter((key) =>
    CREATE_DRAFT_CALL_OPTION_KEYS.some((option) => option === key),
  );
  const stray = keys.filter((key) => !misplaced.includes(key));
  const misplacedNote =
    misplaced.length === 0
      ? ""
      : `${misplaced.map((key) => `"${key}"`).join(", ")} ${misplaced.length === 1 ? "belongs" : "belong"} on the createDraft call itself, alongside "drafts", not inside a draft — move ${misplaced.length === 1 ? "it" : "them"} up one level. `;
  const strayNote =
    stray.length === 0
      ? ""
      : `${stray.map((key) => `"${key}"`).join(", ")} ${stray.length === 1 ? "is not a field" : "are not fields"} of a draft. `;
  return `${misplacedNote}${strayNote}A draft takes only "name", "sections" and "dividers".`;
}

const draftPlanSchema = z
  .strictObject({
    name: z
      .string()
      .min(1)
      .max(DRAFT_NAME_MAX_LENGTH)
      .optional()
      .describe(
        'Short, user-facing name for this draft, describing its angle ("Bold launch", "Story first"). Omit to let the editor number it.',
      ),
    sections: z
      .array(draftSectionPlanSchema)
      .min(1)
      .max(MAX_DRAFT_PLAN_SECTIONS)
      .describe(
        "The draft's sections in reading order: a header, four or more varied body sections when the content allows, and a footer (a missing one is added).",
      ),
    dividers: z
      .enum(AUTO_DIVIDER_CHOICES)
      .optional()
      .describe(
        'Shaped dividers between sections whose backgrounds clearly differ (a brand band against the white ground), in ONE style per draft so every slant runs the same way: "slant", "curve", "wave" or "zigzag". "auto" (the default) picks a style and varies it across drafts; "none" keeps plain seams. Use "none" for minimal, editorial or text-led drafts.',
      ),
    },
    {
      error: (issue) =>
        issue.code === "unrecognized_keys" ? describeDraftPlanFailure(issue.keys) : undefined,
    },
  )
  .describe("One complete new draft: its name and the sections it is made of.");

export type DraftPlan = z.infer<typeof draftPlanSchema>;

export const createDraftInputSchema = z
  .strictObject({
    drafts: z
      .array(draftPlanSchema)
      .min(1)
      .max(MAX_CREATE_DRAFT_COUNT)
      .optional()
      .describe(
        `The drafts to compose, up to ${MAX_CREATE_DRAFT_COUNT} in one call. One entry per draft; for options, make each genuinely different (its own hero, sections and copy). Omit only when the user asked for an empty starter draft to fill in themselves.`,
      ),
    count: z
      .int()
      .min(1)
      .max(MAX_CREATE_DRAFT_COUNT)
      .optional()
      .describe(
        `How many EMPTY starter drafts to create (default 1, max ${MAX_CREATE_DRAFT_COUNT}). Ignored when \`drafts\` is given.`,
      ),
    shouldInheritTheme: z
      .boolean()
      .optional()
      .describe(
        "Whether the new drafts keep the theme currently applied to the user's draft (default true). Pass false only when the user explicitly asked for a clean, unthemed start.",
      ),
    /*
      A NAME, NEVER COLOURS. The whole point of the reference (see
      actions/theme-target.ts): the model says which theme, the browser says
      what it looks like, and a new draft is BORN wearing it — there is no
      second call that could land the theme on the wrong draft, because the
      only draft that exists when this resolves is the one being built.
    */
    theme: themeReferenceSchema
      .optional()
      .describe(
        `Give the new drafts a DIFFERENT theme, by name: "${PAGE_THEME_REFERENCE}" for the colours and fonts read off the page you fetched this turn, or the name of one of this canvas's saved themes. Omit it to keep the theme the user is already on. Never pass a colour — you name a theme, you do not author one.`,
      ),
    groupName: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .optional()
      .describe(
        "Create a new draft group with this name and place every draft from this call in it. Omit this when the drafts should stay with the current draft's group.",
      ),
  })
  .describe(
    "Creates one or more NEW drafts alongside the current one, each a complete email (header, body, footer). The user's current draft is never touched.",
  );

export type CreateDraftInput = z.infer<typeof createDraftInputSchema>;

/*
  ---------------------------------------------------------------------------
  Command schema (what travels to the client)
  ---------------------------------------------------------------------------
*/

export const createDraftCommandSchema = z
  .strictObject({
    type: z.literal("createDraft").describe("Command discriminator."),
    count: z
      .int()
      .min(1)
      .max(MAX_CREATE_DRAFT_COUNT)
      .describe("Resolved number of drafts to create."),
    drafts: z
      .array(draftPlanSchema)
      .min(1)
      .max(MAX_CREATE_DRAFT_COUNT)
      .optional()
      .describe(
        "The composition plan, one entry per draft. Absent = empty starter drafts (the pre-composition behavior).",
      ),
    shouldInheritTheme: z
      .boolean()
      .describe("Whether the new drafts adopt the source draft's theme."),
    theme: themeReferenceSchema
      .optional()
      .describe(
        "The theme reference to resolve for the new drafts (absent = inherit). Resolved in the browser, which is the only place the page read this turn and the canvas's live kit both exist.",
      ),
    groupName: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .optional()
      .describe("The new group that owns every draft created by this command, when requested."),
  })
  .describe("Client command: add new drafts to the drafts bar, composed or empty.");

export type CreateDraftCommand = z.infer<typeof createDraftCommandSchema>;

/*
  Resolve the model's input into the client command (count/plan reconciled).
*/
export function resolveCreateDraftCommand(input: CreateDraftInput): CreateDraftCommand {
  const shouldInheritTheme = input.shouldInheritTheme ?? true;
  const theme = input.theme === undefined ? {} : { theme: input.theme };
  const group = input.groupName === undefined ? {} : { groupName: input.groupName };
  if (input.drafts !== undefined && input.drafts.length > 0) {
    return {
      type: "createDraft",
      count: input.drafts.length,
      drafts: input.drafts,
      shouldInheritTheme,
      ...theme,
      ...group,
    };
  }
  return { type: "createDraft", count: input.count ?? 1, shouldInheritTheme, ...theme, ...group };
}

/*
  ---------------------------------------------------------------------------
  Content clues: what a new draft inherits from the draft the user is on
  ---------------------------------------------------------------------------
*/

/*
  The intrinsic content of the source draft, in the vocabulary the section
  templates speak. Every field is optional — an empty source yields no clues
  and the templates' own defaults stand.
*/
export interface DraftContentClues {
  /*
    The sender's brand/company, from a logo's alt text or the leading heading.
  */
  brandName?: string;
  /*
    The email's leading headline.
  */
  headline?: string;
  /*
    The first supporting paragraph under it.
  */
  body?: string;
  /*
    The primary call to action's label.
  */
  ctaLabel?: string;
  /*
    The primary call to action's destination.
  */
  ctaHref?: string;
  /*
    What the first illustrative (non-logo) image shows.
  */
  imageAlt?: string;
  /*
    The copy of the source's LATER body sections, one entry per section in
    reading order, so the second and third sections of a composed draft
    continue the source email instead of falling back to the templates' own
    sample copy. Header and footer sections are excluded: their text is
    structural (logo alt, address, unsubscribe), not something a body section
    should ever repeat.
  */
  supportingCopy?: SectionCopy[];
}

/*
  One section's own lead copy, as the templates would name it.
*/
export interface SectionCopy {
  headline?: string;
  body?: string;
}

/*
  Ceiling on later-section copy carried over (a long newsletter stays bounded).
*/
const MAX_SUPPORTING_SECTIONS = 4;

/*
  Depth-first plain text of a Tiptap-style rich-text node tree.
*/
function extractPlainText(node: unknown): string {
  if (typeof node !== "object" || node === null) {
    return "";
  }
  const candidate = node as { text?: unknown; content?: unknown };
  if (typeof candidate.text === "string") {
    return candidate.text;
  }
  if (Array.isArray(candidate.content)) {
    return candidate.content.map(extractPlainText).join(" ").replace(/\s+/g, " ").trim();
  }
  return "";
}

/*
  Email chrome, not message: "View in browser", "Unsubscribe" and other
  lines that are entirely one link. Carrying one over put a dead
  "View in browser" under a redesigned hero's headline as its body copy.
*/
const UTILITY_COPY_PATTERN =
  /^(view (this email )?(in (your |a )?browser|online|as a web ?page)|unsubscribe|manage (your )?preferences|update (your )?preferences|privacy policy)\.?$/i;

function isWhollyLink(node: unknown): boolean {
  const content = (node as { content?: unknown }).content;
  if (!Array.isArray(content) || content.length === 0) return false;
  const runs = content.filter(
    (run) => typeof (run as { text?: unknown }).text === "string" && (run as { text: string }).text.trim().length > 0,
  );
  return (
    runs.length > 0 &&
    runs.every((run) =>
      ((run as { marks?: { type?: unknown }[] }).marks ?? []).some((mark) => mark.type === "link"),
    )
  );
}

/*
  A body is a sentence, not a label. Eyebrows ("INTRODUCING FLOCK") and
  fine print fragments are paragraphs too, and carrying one over as a hero's
  supporting line reads as a mislabelled caption.
*/
const MIN_BODY_WORDS = 5;

export function isBodyCopy(text: string): boolean {
  const trimmed = text.trim();
  /*
    Short AND unpunctuated is a label; "Scheduling, finally." is short but
    still a sentence.
  */
  return trimmed.split(/\s+/).length >= MIN_BODY_WORDS || /[.!?…]["”’)]?$/.test(trimmed);
}

export function isUtilityCopy(node: unknown, text: string): boolean {
  return UTILITY_COPY_PATTERN.test(text.trim()) || isWhollyLink(node);
}

function clampClue(text: string): string | undefined {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  return trimmed.length <= MAX_CLUE_LENGTH ? trimmed : trimmed.slice(0, MAX_CLUE_LENGTH);
}

/*
  Blocks per top-level section, each in reading order, depth-first.
*/
function walkSectionsInReadingOrder(doc: EmailDocument): EmailDocument[string][][] {
  return (doc[ROOT_BLOCK_ID]?.childrenIds ?? []).map((sectionId) => {
    const ordered: EmailDocument[string][] = [];
    const visit = (blockId: string): void => {
      const block = doc[blockId];
      if (block === undefined) {
        return;
      }
      ordered.push(block);
      for (const childId of block.childrenIds) {
        visit(childId);
      }
    };
    visit(sectionId);
    return ordered;
  });
}

/*
  The lead heading and lead paragraph of one section's blocks.
*/
function readSectionCopy(blocks: EmailDocument[string][]): SectionCopy {
  const copy: SectionCopy = {};
  for (const block of blocks) {
    if (block.type !== "text") {
      continue;
    }
    const content = (block.properties as { text?: { content?: unknown } }).text?.content;
    if (!Array.isArray(content)) {
      continue;
    }
    for (const node of content) {
      const text = clampClue(extractPlainText(node));
      if (text === undefined || isUtilityCopy(node, text)) {
        continue;
      }
      const nodeType = (node as { type?: unknown }).type;
      if (nodeType === "heading" && copy.headline === undefined) {
        copy.headline = text;
      } else if (nodeType === "paragraph" && copy.body === undefined && isBodyCopy(text)) {
        copy.body = text;
      }
    }
  }
  return copy;
}

/*
  Read the source draft's standing content: the words a new draft about the
  same subject should continue from. Pure, and safe on a blank document.
*/
export function deriveDraftContentClues(doc: EmailDocument): DraftContentClues {
  const clues: DraftContentClues = {};
  const sections = walkSectionsInReadingOrder(doc);
  /*
    The last section the lead headline/body was taken from; -1 = none yet.
  */
  let leadSectionIndex = -1;
  const blocksInReadingOrder = sections.flatMap((blocks, sectionIndex) =>
    blocks.map((block) => ({ block, sectionIndex })),
  );
  for (const { block, sectionIndex } of blocksInReadingOrder) {
    const properties = block.properties as Record<string, unknown>;
    if (block.type === "image") {
      /*
        Header logos are conventionally alt-texted "<Brand> logo".
      */
      const alt = typeof properties.alt === "string" ? properties.alt : "";
      const isLogo = /logo/i.test(alt);
      if (isLogo && clues.brandName === undefined) {
        const brandName = clampClue(alt.replace(/\s*logo\s*$/i, ""));
        if (brandName !== undefined) {
          clues.brandName = brandName;
        }
      } else if (!isLogo && clues.imageAlt === undefined) {
        /*
          What the email actually pictures — better than every template's
          "Product preview" placeholder.
        */
        clues.imageAlt = clampClue(alt);
      }
      continue;
    }
    if (block.type === "text") {
      const content = (properties.text as { content?: unknown } | undefined)?.content;
      if (!Array.isArray(content)) {
        continue;
      }
      for (const node of content) {
        const nodeType = (node as { type?: unknown }).type;
        const text = clampClue(extractPlainText(node));
        if (text === undefined || isUtilityCopy(node, text)) {
          continue;
        }
        if (nodeType === "heading" && clues.headline === undefined) {
          clues.headline = text;
          leadSectionIndex = Math.max(leadSectionIndex, sectionIndex);
        } else if (nodeType === "paragraph" && clues.body === undefined && isBodyCopy(text)) {
          clues.body = text;
          leadSectionIndex = Math.max(leadSectionIndex, sectionIndex);
        }
      }
      continue;
    }
    if (block.type === "button" && clues.ctaLabel === undefined) {
      const label = typeof properties.label === "string" ? clampClue(properties.label) : undefined;
      if (label !== undefined) {
        clues.ctaLabel = label;
        const href = typeof properties.href === "string" ? clampClue(properties.href) : undefined;
        if (href !== undefined) {
          clues.ctaHref = href;
        }
      }
    }
  }
  /*
    A brandless document still has a subject: fall back to the headline's
    first few words rather than leaving every header saying "Flock".
  */
  if (clues.brandName === undefined && clues.headline !== undefined) {
    clues.brandName = clues.headline.split(" ").slice(0, 3).join(" ");
  }
  /*
    Everything the source says AFTER its lead, one entry per section, so a
    multi-section draft has real copy for its second and third sections. The
    last section is the footer — structural text, never body copy.
  */
  const supportingCopy = sections
    .slice(leadSectionIndex + 1, Math.max(sections.length - 1, leadSectionIndex + 1))
    .map(readSectionCopy)
    .filter((copy) => copy.headline !== undefined || copy.body !== undefined)
    .slice(0, MAX_SUPPORTING_SECTIONS);
  if (supportingCopy.length > 0) {
    clues.supportingCopy = supportingCopy;
  }
  return clues;
}

/*
  ---------------------------------------------------------------------------
  Structural repair: every draft is a whole email
  ---------------------------------------------------------------------------
*/

/*
  Body categories — the middle of an email, between header and footer.
*/
const BODY_CATEGORIES: readonly SectionCategory[] = ["hero", "content", "social-proof"];

/*
  Fallbacks used when a plan is missing one of the three structural parts.
*/
const DEFAULT_HEADER_TEMPLATE_ID = "header";
const DEFAULT_BODY_TEMPLATE_ID = "hero";
const DEFAULT_FOOTER_TEMPLATE_ID = "footer";

function getCategory(section: DraftSectionPlan): SectionCategory | undefined {
  if (isCustomSectionPlan(section)) {
    return "content";
  }
  return getSectionTemplate(section.templateId)?.category;
}

/*
  Repair one plan into a complete email: header first, at least one body
  section, footer last. Unknown templateIds are dropped (the schema already
  rejects them; this is the runtime backstop for host callers).
*/
export function completeDraftSections(sections: DraftSectionPlan[]): DraftSectionPlan[] {
  const known = sections.filter((section) => getCategory(section) !== undefined);
  /*
    A header anywhere but the front, or a footer anywhere but the back, is a
    planning slip — keep the first header and the last footer only.
  */
  const firstHeaderIndex = known.findIndex(
    (section) => getCategory(section) === "header",
  );
  let lastFooterIndex = -1;
  known.forEach((section, index) => {
    if (getCategory(section) === "footer") {
      lastFooterIndex = index;
    }
  });
  const withoutStrays = known.filter((section, index) => {
    const category = getCategory(section);
    if (category === "header") {
      return index === firstHeaderIndex;
    }
    if (category === "footer") {
      return index === lastFooterIndex;
    }
    return true;
  });
  const header = withoutStrays.find((section) => getCategory(section) === "header");
  const footer = withoutStrays.find((section) => getCategory(section) === "footer");
  const body = withoutStrays.filter((section) =>
    BODY_CATEGORIES.includes(getCategory(section)!),
  );
  return [
    header ?? { templateId: DEFAULT_HEADER_TEMPLATE_ID },
    ...(body.length > 0 ? body : [{ templateId: DEFAULT_BODY_TEMPLATE_ID }]),
    footer ?? { templateId: DEFAULT_FOOTER_TEMPLATE_ID },
  ];
}

/*
  ---------------------------------------------------------------------------
  Variation: sibling drafts must actually differ
  ---------------------------------------------------------------------------
*/

/*
  Structural counterparts within the catalog: same job, visibly different
  shape. Used to pull apart sibling drafts a model described identically —
  "a plain hero in one and a split hero in another" (owner's words).
*/
const TEMPLATE_COUNTERPARTS: Readonly<Record<string, string>> = {
  header: "header-centered",
  "header-centered": "header",
  hero: "hero-split",
  "hero-split": "hero",
  "feature-columns": "feature-list",
  "feature-list": "feature-columns",
  testimonial: "testimonial-columns",
  "testimonial-columns": "testimonial",
  footer: "footer-social",
  "footer-social": "footer",
  article: "cta",
  cta: "article",
};

function toShapeKey(sections: DraftSectionPlan[]): string {
  return sections
    .map((section) => (isCustomSectionPlan(section) ? "custom" : section.templateId))
    .join(">");
}

/*
  Swap the listed positions to their catalog counterparts; copy is untouched.
*/
function swapCounterparts({
  sections,
  shouldSwap,
}: {
  sections: DraftSectionPlan[];
  shouldSwap: (index: number) => boolean;
}): DraftSectionPlan[] {
  return sections.map((section, index) => {
    if (isCustomSectionPlan(section)) {
      return section;
    }
    const counterpart = TEMPLATE_COUNTERPARTS[section.templateId];
    if (counterpart === undefined || !shouldSwap(index)) {
      return section;
    }
    return { ...section, templateId: counterpart };
  });
}

/*
  Move the body's first section to the end; header and footer stay put.
*/
function rotateBody(sections: DraftSectionPlan[]): DraftSectionPlan[] {
  const body = sections.slice(1, -1);
  if (body.length < 2) {
    return sections;
  }
  return [sections[0]!, ...body.slice(1), body[0]!, sections[sections.length - 1]!];
}

/*
  Give each draft its own shape. A draft whose section sequence repeats an
  earlier one walks a fixed ladder of restatements — swap every section to its
  catalog counterpart, then only the body, then only the frame, then reorder —
  and takes the first shape nobody has used yet. So "explore a few ideas"
  yields a plain hero in one and a split hero in another rather than N copies,
  while the model's own copy rides along untouched.

  Deterministic: same input, same output.
*/
export function diversifyDraftSections(plans: DraftSectionPlan[][]): DraftSectionPlan[][] {
  const seenShapes = new Set<string>();
  return plans.map((sections) => {
    const isFrame = (index: number): boolean => index === 0 || index === sections.length - 1;
    const candidates: DraftSectionPlan[][] = [
      sections,
      swapCounterparts({ sections, shouldSwap: () => true }),
      swapCounterparts({ sections, shouldSwap: (index) => !isFrame(index) }),
      swapCounterparts({ sections, shouldSwap: isFrame }),
      rotateBody(sections),
      rotateBody(swapCounterparts({ sections, shouldSwap: () => true })),
    ];
    const chosen =
      candidates.find((candidate) => !seenShapes.has(toShapeKey(candidate))) ??
      candidates[candidates.length - 1]!;
    seenShapes.add(toShapeKey(chosen));
    return chosen;
  });
}

/*
  ---------------------------------------------------------------------------
  Plan → operations
  ---------------------------------------------------------------------------
*/

/*
  WHERE ONE COMPOSED DRAFT'S WORDS CAME FROM. Every section that was actually
  built lands in exactly one of these buckets, so the three always sum to the
  number of sections in the draft.

  This exists because "the draft was created" and "the draft says what the
  user asked for" are different facts, and the surface reporting the call has
  no other way to tell them apart. A composition that is entirely
  `templateDefaultSectionCount` produced a real, complete email made of the
  catalog's sample marketing copy — which is a legitimate outcome for "give me
  a starting point" and a silent failure for "build one from my website".
*/
export interface ComposedDraftComposition {
  /*
    Sections the model wrote copy for itself.
  */
  plannedSectionCount: number;
  /*
    Sections whose copy was filled in from the SOURCE draft (carry-over).
  */
  carriedOverSectionCount: number;
  /*
    Sections left on the section template's own sample copy.

    STRUCTURALLY ZERO for a composed draft since section eligibility landed:
    every template declares content it needs, that declaration is read against
    the params the CALLER supplied, and a section nothing satisfies is
    substituted or dropped rather than built. The field stays because it is
    the fact the surface reports to the model, and "zero sections are sample
    copy" is exactly the claim worth being able to make.
  */
  templateDefaultSectionCount: number;
  /*
    Sections built from a DIFFERENT template than the plan named, because the
    available content did not fit the planned one but did fit a sibling in the
    same category. The copy is the plan's; the shape is not.
  */
  substitutedSectionCount: number;
  /*
    Sections the plan asked for that were not built at all, because no
    template in their category could be filled from the available content.
    The model needs this: a draft it planned four sections for and got two of
    is not the draft it is about to describe.
  */
  droppedSectionCount: number;
}

/*
  One composed draft: what to call it, the ops that build it, and its provenance.
*/
export interface ComposedDraft {
  /*
    The model's name for this draft, when it gave one.
  */
  name?: string;
  /*
    Ops in apply order: an optional applyTheme, then one addSection per section.
  */
  ops: Operation[];
  /** What this draft's copy actually came from. See {@link ComposedDraftComposition}. */
  composition: ComposedDraftComposition;
  /*
    The catalog template each section was built from, by section id.
    Custom sections and dividers have no entry. Passes after the fill read
    it (actions/image-masks: a hero-arch's arch is the template itself).
  */
  sectionTemplateIds: Readonly<Record<string, string>>;
  /*
    Sections the caller planned with no photo slot (feature columns, an
    article) that the composition rules re-cut to carry photos (rules 7
    and 8). The fill keeps such a section text unless every one of its
    photo slots gets a photo.
  */
  addedPhotoSectionIds: readonly string[];
}

/*
  A bounded, renderer-native interpretation of the canvas's brand documents.
  These switches intentionally select only primitives already represented by
  the email schema; scraped prose never becomes CSS or executable layout code.
*/
export interface BrandCompositionTreatment {
  shouldOutlineButtons: boolean;
  shouldFrameImages: boolean;
  shouldSeparateSections: boolean;
}

export interface BuildComposedDraftsInput {
  /*
    The draft the user is currently on — the theme and content source.
  */
  sourceDoc: EmailDocument;
  /*
    The resolved client command.
  */
  command: CreateDraftCommand;
  /*
    Whether the SOURCE draft's own copy may fill params the plan left out.
    Defaults to true, which is right for the case the carry-over was built
    for: "make me another version of this", where continuing the email on
    screen is the whole request.

    PASS FALSE WHEN THE CONTENT CAME FROM SOMEWHERE ELSE. The reported defect:
    "create a draft based on my portfolio website" fetched the site, composed
    an under-filled plan, and the backfill quietly supplied the user's OTHER
    draft's paragraphs — producing an email that was character-identical to
    work they already had while the agent reported it as built from their
    site. That is worse than an obviously empty result, because sample copy
    reads as sample copy and the user's own prose reads as deliberate.

    The switch is a caller's, not a heuristic here, because the fact it turns
    on — did THIS turn ingest an external source — is not visible in a
    document or a command. Nothing else about composition changes: theme
    inheritance, structural repair and sibling diversification are unaffected,
    and params the plan DID specify were always honoured either way.
  */
  shouldCarryOverSourceCopy?: boolean;
  /*
    A theme the CALLER already resolved, applied instead of the source
    draft's own. Absent = inherit, which stays the default everywhere.

    WHY THE CALLER RESOLVES IT AND NOT THIS FUNCTION. The command carries a
    theme REFERENCE — a name like "page" or "Midnight" — because the model
    must never hold a colour value (actions/theme-target.ts). Turning that
    name into globals means reading the page this turn ingested and the
    canvas's live brand kit, and neither is a document or a plan. So the app
    resolves, and composition receives the answer.

    A DRAFT IS BORN THEMED OR IT IS NOT THEMED. This is the seam the reported
    failure needed and did not have: a turn read wesbos.com, derived its
    theme correctly, and created a draft with `globals: {}` — because the
    only theme composition could see was the source draft's, and the source
    draft was on the shared defaults. There is no second chance to fix it up
    afterwards that is not a race with the model against a draft nobody is
    looking at.
  */
  themeGlobals?: GlobalStyles;
  /*
    Optional structural treatment derived by the host from the canvas-bound
    brand package. Absent preserves the existing composition byte-for-byte.
  */
  brandTreatment?: BrandCompositionTreatment;
  /*
    The lead photo's dominant colors as hex, most dominant first, when the
    host measured them. The draft's color band is drawn from the first one
    that is a real color, ahead of the theme's brand colors (composition
    rule 7, actions/composition-color). Absent: the brand colors alone.
  */
  imageColors?: readonly string[];
  /*
    The brand kit's palette as hex, in the kit's order, when the host has a
    kit. A panel that would paint white on a page that is itself a color
    takes the first of these that stands apart from the page
    (actions/composition-color, colorPalePanels). Absent: the theme's
    brand colors, then a shade of the page.
  */
  paletteColors?: readonly string[];
  /*
    Whether a lone draft opens on the color panel (composition rule 10).
    The host sets it once the fill shows the lead photo wants no treatment
    of its own (actions/image-masks, getShouldLeadOnPanel). Sets of two or
    more always open their first draft on the panel.
  */
  shouldPreferSinglePanelLead?: boolean;
  /*
    Whether the host has brand photos to fill image slots with after
    composing. True turns on composition rule 7: no draft is text alone.
    Absent or false: a plan with no image slot stays that way.
  */
  hasBrandPhotos?: boolean;
  /*
    How many distinct photos the host can fill slots with (composition
    rule 8, photo tiles from spare photos). Absent: the rule is off.
  */
  photoCount?: number;
  /*
    Randomness source for the new blocks' ids — injectable for tests.
  */
  random?: RandomFn;
}

/*
  The param names a template accepts, or null when its schema is not an object.
*/
function getTemplateParamKeys(templateId: string): ReadonlySet<string> | null {
  const template = getSectionTemplate(templateId);
  return template === undefined ? null : readTemplateParamKeys(template.paramsSchema);
}

/*
  Fill the params the model left out from the source draft's own content.
  The FIRST section that takes a headline gets the source's lead copy;
  subsequent headline-taking sections get the source's LATER sections in
  order (repeating one headline down the whole email would read like a
  mistake, and leaving them empty means every one of them silently falls back
  to the template's own sample marketing copy). Brand, CTA and image clues
  apply wherever a template accepts them, which is how a real email repeats
  them. Copy the model actually specified always wins.
*/
function applyContentClues({
  sections,
  clues,
}: {
  sections: DraftSectionPlan[];
  clues: DraftContentClues;
}): DraftSectionPlan[] {
  /*
    Lead copy first, then one entry per later source section, consumed in order.
  */
  const leadFirstCopy: SectionCopy[] = [
    {
      ...(clues.headline === undefined ? {} : { headline: clues.headline }),
      ...(clues.body === undefined ? {} : { body: clues.body }),
    },
    ...(clues.supportingCopy ?? []),
  ];
  let nextCopyIndex = 0;
  return sections.map((section) => {
    if (isCustomSectionPlan(section)) {
      return section;
    }
    const paramKeys = getTemplateParamKeys(section.templateId);
    if (paramKeys === null) {
      return section;
    }
    const givenParams = section.params ?? {};
    const filled: Record<string, unknown> = { ...givenParams };
    const fill = (key: string, value: string | undefined): void => {
      if (value !== undefined && paramKeys.has(key) && filled[key] === undefined) {
        filled[key] = value;
      }
    };
    fill("brandName", clues.brandName);
    fill("companyName", clues.brandName);
    fill("ctaLabel", clues.ctaLabel);
    fill("ctaHref", clues.ctaHref);
    fill("imageAlt", clues.imageAlt);
    if (paramKeys.has("headline") && nextCopyIndex < leadFirstCopy.length) {
      const copy = leadFirstCopy[nextCopyIndex]!;
      fill("headline", copy.headline);
      fill("body", copy.body);
      nextCopyIndex += 1;
    }
    return Object.keys(filled).length === 0 ? section : { ...section, params: filled };
  });
}

/*
  ---------------------------------------------------------------------------
  Eligibility: substitute what the content fits, drop what it does not
  ---------------------------------------------------------------------------
*/

/*
  What became of one planned section once its content was measured against
  the template it named. One entry per planned section, in plan order, so a
  caller can still line the outcomes up with the plan it sent.
*/
export type SectionContentResolution =
  | { outcome: "kept"; section: DraftSectionPlan }
  | { outcome: "substituted"; section: DraftSectionPlan; plannedTemplateId: string }
  | { outcome: "dropped"; plannedTemplateId: string };

/*
  Decide, for each planned section, whether the content in hand can actually
  build it — and if not, what to do instead.

  1. KEEP the planned template when the params satisfy what it declares it
     needs and its own schema accepts them.
  2. SUBSTITUTE the first template in the same category that the available
     content does fit, handed only the params it accepts.
  3. DROP the section when nothing in the category is satisfiable.

  There is deliberately no fourth branch. Falling back to the template's
  `.default()` values is what produced an invented testimonial from a page
  that contained no quotes, and it is the one outcome this function cannot
  reach. The defaults themselves are untouched: `parse({})` still yields a
  complete demo section for the gallery and for `scaffoldSection`, which is
  the invariant this path works around rather than removes.

  Pure and deterministic: substitution walks the catalog in its listed order.
*/
export function resolveSectionsToAvailableContent(
  sections: DraftSectionPlan[],
): SectionContentResolution[] {
  return sections.map((section) => {
    if (isCustomSectionPlan(section)) {
      return { outcome: "kept", section };
    }
    const template = getSectionTemplate(section.templateId);
    if (template === undefined) {
      return { outcome: "dropped", plannedTemplateId: section.templateId };
    }
    const params = section.params ?? {};
    /*
      The planned template's params are held to its own schema exactly — the
      plan named it, and `strictObject` rejecting a stray key is the signal
      that the plan and the template disagree about what this section is.
    */
    if (hasContentForTemplate({ template, params })) {
      return { outcome: "kept", section };
    }
    const substitute = findContentFittingTemplate({
      category: template.category,
      excludedTemplateId: template.id,
      params,
    });
    if (substitute === undefined) {
      return { outcome: "dropped", plannedTemplateId: template.id };
    }
    return {
      outcome: "substituted",
      plannedTemplateId: template.id,
      section: { templateId: substitute.template.id, params: substitute.params },
    };
  });
}

/*
  Rebuild attempts when generated ids collide within one draft (vanishingly rare).
*/
const MAX_BUILD_ATTEMPTS = 5;

/*
  Apply a brand package through typed email primitives. A separator is added
  only to body/social-proof sections: headers and footers already establish
  their own edges, and several footer templates contain a divider themselves.
*/
/*
  An outlined button sets its label on the page surface, so a pale brand
  button color (a lime fill) would leave the label unreadable. Take the
  first candidate that reads as text on the surface, else the one that
  contrasts most.
*/
function pickReadableInk({ surface, candidates }: { surface: string; candidates: (string | undefined)[] }): string {
  const colors = candidates.filter((color): color is string => typeof color === "string" && color.length > 0);
  const readable = colors.find((color) => getSurfaceContrast(color, surface) >= SURFACE_TEXT_MIN_CONTRAST);
  if (readable !== undefined) {
    return readable;
  }
  return colors.reduce((best, color) =>
    getSurfaceContrast(color, surface) > getSurfaceContrast(best, surface) ? color : best,
  );
}

function applyBrandCompositionTreatment({
  built,
  category,
  treatment,
  globals,
  random,
}: {
  built: SectionBuildResult;
  category?: SectionCategory;
  treatment: BrandCompositionTreatment | undefined;
  globals: GlobalStyles | undefined;
  random: RandomFn;
}): SectionBuildResult {
  if (treatment === undefined) {
    return built;
  }
  const accentColor =
    globals?.buttonBackgroundColor ?? globals?.linkTextColor ?? globals?.heading1TextColor ?? "#111827";
  const surfaceColor = globals?.contentBackgroundColor ?? "#ffffff";
  const ruleColor = globals?.dividerColor ?? globals?.paragraphTextColor ?? accentColor;
  const outlineInk = pickReadableInk({
    surface: surfaceColor,
    candidates: [accentColor, globals?.heading1TextColor, globals?.paragraphTextColor, "#111827"],
  });
  const children: Block[] = built.children.map((block) => {
    if (treatment.shouldOutlineButtons && block.type === "button") {
      return {
        ...block,
        properties: {
          ...block.properties,
          backgroundColor: surfaceColor,
          textColor: outlineInk,
          borderSize: 1,
          borderStyle: "solid",
          borderColor: outlineInk,
        },
      };
    }
    if (treatment.shouldFrameImages && block.type === "image") {
      return {
        ...block,
        properties: {
          ...block.properties,
          backgroundColor: surfaceColor,
          borderWidth: 1,
          borderStyle: "solid",
          borderColor: ruleColor,
        },
      };
    }
    return block;
  });
  const shouldAppendDivider =
    treatment.shouldSeparateSections && (category === "content" || category === "social-proof");
  if (!shouldAppendDivider) {
    return { ...built, children };
  }
  const dividerId = generateBlockId("divider", random);
  return {
    section: {
      ...built.section,
      childrenIds: [...built.section.childrenIds, dividerId],
    },
    children: [
      ...children,
      {
        id: dividerId,
        type: "divider",
        parentId: built.section.id,
        childrenIds: [],
        properties: { color: ruleColor, thickness: 1, paddingTop: 8 },
      },
    ],
  };
}

/*
  The band rule (composition-rules) over one draft's finished ops: a section
  that loses its band is set on the ground by dropping its surface role.
*/
function limitDraftBands(ops: Operation[]): Operation[] {
  const sectionOps = ops.filter((op) => op.name === "addSection");
  const kept = limitBandSurfaces(sectionOps.map((op) => op.section.properties.surface));
  let sectionIndex = 0;
  return ops.map((op) => {
    if (op.name !== "addSection") {
      return op;
    }
    const surface = kept[sectionIndex];
    sectionIndex += 1;
    if (surface === op.section.properties.surface) {
      return op;
    }
    const { surface: _droppedSurface, ...properties } = op.section.properties;
    return { ...op, section: { ...op.section, properties } };
  });
}

/*
  The color rule (composition-color) over one draft's finished ops.
*/
function colorDraftBands({
  ops,
  templateIds,
  globals,
  imageColors,
  paletteColors,
  isInSet,
}: {
  ops: Operation[];
  templateIds: readonly (string | undefined)[];
  globals: GlobalStyles | undefined;
  imageColors?: readonly string[];
  paletteColors?: readonly string[];
  isInSet: boolean;
}): Operation[] {
  const sectionOps = ops.flatMap((op) => (op.name === "addSection" ? [op] : []));
  const paneled = colorPalePanels({
    sections: applyColorBand({
      sections: sectionOps.map((op, index) => ({
        ...(templateIds[index] === undefined ? {} : { templateId: templateIds[index] }),
        properties: op.section.properties,
      })),
      globals,
      ...(imageColors === undefined ? {} : { imageColors }),
    }),
    globals,
    ...(imageColors === undefined ? {} : { imageColors }),
    ...(paletteColors === undefined ? {} : { paletteColors }),
  });
  const colored = isInSet
    ? ensureSetBand({
        sections: paneled,
        globals,
        ...(imageColors === undefined ? {} : { imageColors }),
        ...(paletteColors === undefined ? {} : { paletteColors }),
      })
    : paneled;
  let sectionIndex = 0;
  return ops.map((op) => {
    if (op.name !== "addSection") {
      return op;
    }
    const properties = colored[sectionIndex]!.properties;
    sectionIndex += 1;
    return properties === op.section.properties ? op : { ...op, section: { ...op.section, properties } };
  });
}

/*
  Turn a resolved createDraft command into the ops that build each draft.
  Returns an empty list for the empty-starter form (no `drafts` plan) — the
  host then falls back to its plain new-draft path, unchanged.
*/
export function buildComposedDrafts({
  sourceDoc,
  command,
  shouldCarryOverSourceCopy = true,
  themeGlobals,
  brandTreatment,
  imageColors,
  paletteColors,
  shouldPreferSinglePanelLead = false,
  hasBrandPhotos = false,
  photoCount,
  random = Math.random,
}: BuildComposedDraftsInput): ComposedDraft[] {
  if (command.drafts === undefined || command.drafts.length === 0) {
    return [];
  }
  const clues = shouldCarryOverSourceCopy ? deriveDraftContentClues(sourceDoc) : {};
  const sourceRoot = sourceDoc[ROOT_BLOCK_ID];
  const inheritedGlobals: GlobalStyles | undefined =
    command.shouldInheritTheme && sourceRoot !== undefined && sourceRoot.type === "root"
      ? sourceRoot.properties.globals
      : undefined;
  /*
    A RESOLVED THEME OUTRANKS INHERITANCE, including when inheritance was
    switched off. `shouldInheritTheme: false` means "do not carry the draft
    the user is on"; it does not mean "ignore the theme they just named", and
    of the two instructions the named one is the more specific.
  */
  const newDraftGlobals = themeGlobals ?? inheritedGlobals;
  const hasThemeToApply =
    newDraftGlobals !== undefined && Object.keys(newDraftGlobals).length > 0;

  const completedSections = command.drafts.map((plan) => completeDraftSections(plan.sections));
  /*
    Which completed sections the CALLER asked for, by position. Completion
    adds a bare header, body or footer when a plan lacks one, and a bare
    section has no params to build from, so a plan with no copy for it drops
    it. That drop is the composer's own repair failing quietly, not a section
    the caller lost, and counting it made a one-section plan report "2 sections
    were left out". Completion keeps the caller's section objects as they are
    and diversification swaps templates in place without moving the frame
    sections, so position still lines up.
  */
  const isRequestedByDraft = command.drafts.map((plan, draftIndex) =>
    completedSections[draftIndex]!.map((section) => plan.sections.includes(section)),
  );
  /*
    The composition rules re-cut sections in place and never move one, so
    `isRequestedByDraft` still lines up by position afterwards.
  */
  const diversified = applyCompositionRules(diversifyDraftSections(completedSections), {
    hasBrandPhotos,
    shouldPreferSinglePanelLead,
    ...(photoCount === undefined ? {} : { photoCount }),
  });

  return command.drafts.map((plan, draftIndex) => {
    const plannedSections = diversified[draftIndex]!;
    const resolutions = resolveSectionsToAvailableContent(
      applyContentClues({ sections: plannedSections, clues }),
    );
    /*
      The action and headline rules read the sections that will actually be
      built: a substitution can turn a planned section into the closing cta
      (or out of it), and a dropped section, left as a bare stub, says
      nothing. Positions still line up with the plan.
    */
    const unified = unifyPrimaryAction(
      resolutions.map((resolution): DraftSectionPlan =>
        resolution.outcome === "dropped" ? { templateId: resolution.plannedTemplateId } : resolution.section,
      ),
    );
    const { secondaryActionIndexes } = unified;
    const { sections, redundantSectionIndexes } = removeHeadlineEchoes(unified.sections);
    const ops: Operation[] = hasThemeToApply
      ? [{ name: "applyTheme", globals: newDraftGlobals }]
      : [];
    const composition: ComposedDraftComposition = {
      plannedSectionCount: 0,
      carriedOverSectionCount: 0,
      templateDefaultSectionCount: 0,
      substitutedSectionCount: 0,
      droppedSectionCount: 0,
    };
    /*
      Ids must be unique across the WHOLE new document, not just per section.
    */
    const usedIds = new Set<string>([ROOT_BLOCK_ID]);
    /*
      The template each addSection op was built from, in op order (custom
      sections have none), for the color rule.
    */
    const sectionTemplateIds: (string | undefined)[] = [];
    const addedPhotoSectionIds: string[] = [];
    /*
      One resolution per planned section, in plan order, so the model's own
      params for section i are still `plannedSections[i]`. The document index
      is counted separately: dropped sections leave no gap in the new email.
    */
    let documentIndex = 0;
    resolutions.forEach((resolution, sectionIndex) => {
      /*
        A closing call to action that only repeated the lead is left out on
        purpose (composition rule 6), not for want of copy, so it is not
        reported as dropped.
      */
      if (redundantSectionIndexes.has(sectionIndex)) {
        return;
      }
      const isRequested = isRequestedByDraft[draftIndex]![sectionIndex] === true;
      if (resolution.outcome === "dropped") {
        if (isRequested) {
          composition.droppedSectionCount += 1;
        }
        return;
      }
      const section = sections[sectionIndex]!;
      if (isCustomSectionPlan(section)) {
        const parsedSection = customSectionSchema.safeParse(section.custom);
        if (!parsedSection.success) {
          composition.droppedSectionCount += 1;
          return;
        }
        for (let attempt = 0; attempt < MAX_BUILD_ATTEMPTS; attempt += 1) {
          const built = applyBrandCompositionTreatment({
            built: buildCustomSection({ section: parsedSection.data, random }),
            treatment: brandTreatment,
            globals: newDraftGlobals,
            random,
          });
          const newIds = [built.section.id, ...built.children.map((block) => block.id)];
          if (newIds.every((id) => !usedIds.has(id))) {
            for (const id of newIds) {
              usedIds.add(id);
            }
            ops.push({
              name: "addSection",
              section: built.section,
              index: documentIndex,
              children: built.children,
            });
            sectionTemplateIds.push(undefined);
            documentIndex += 1;
            composition.plannedSectionCount += 1;
            return;
          }
        }
        return;
      }
      const template = getSectionTemplate(section.templateId);
      if (template === undefined) {
        return;
      }
      /*
        The parse only fills the params the template does NOT require — button
        labels, merge tags, a code fence's language. Everything the template
        declared it needs was already supplied.

        The failure arm is UNREACHABLE by construction: eligibility validated
        these exact params against this exact schema, so anything the schema
        rejects was substituted or dropped before it got here. It is written as
        a drop rather than an assertion because the one thing this line must
        never do again is what it used to do — answer a rejected params object
        with `paramsSchema.parse({})`, turning a validation slip into a
        complete section of sample marketing copy.
      */
      const parsedParams = template.paramsSchema.safeParse(section.params ?? {});
      if (!parsedParams.success) {
        return;
      }
      const params = parsedParams.data;
      for (let attempt = 0; attempt < MAX_BUILD_ATTEMPTS; attempt += 1) {
        const templateBuilt = template.build({ params, random });
        const built = applyBrandCompositionTreatment({
          built: secondaryActionIndexes.has(sectionIndex)
            ? demoteButtonsToLinks({ built: templateBuilt, random })
            : templateBuilt,
          category: template.category,
          treatment: brandTreatment,
          globals: newDraftGlobals,
          random,
        });
        const newIds = [built.section.id, ...built.children.map((block) => block.id)];
        if (newIds.every((id) => !usedIds.has(id))) {
          for (const id of newIds) {
            usedIds.add(id);
          }
          ops.push({
            name: "addSection",
            section: built.section,
            index: documentIndex,
            children: built.children,
          });
          sectionTemplateIds.push(template.id);
          const callerSection = completedSections[draftIndex]![sectionIndex];
          const callerTemplateId =
            callerSection === undefined || isCustomSectionPlan(callerSection) ? undefined : callerSection.templateId;
          if (
            callerTemplateId !== undefined &&
            (getSectionTemplate(callerTemplateId)?.contentRequirements.imageCount ?? 0) === 0 &&
            template.contentRequirements.imageCount > 0
          ) {
            addedPhotoSectionIds.push(built.section.id);
          }
          documentIndex += 1;
          if (resolution.outcome === "substituted" && isRequested) {
            composition.substitutedSectionCount += 1;
          }
          /*
            Counted only for a section that actually reached the document.
            A substituted section still has an origin — the plan's copy or the
            source draft's — so the two axes are reported independently.
          */
          const plannedSection = plannedSections[sectionIndex];
          const bucket = getSectionCopySource({
            plannedParams:
              plannedSection === undefined || isCustomSectionPlan(plannedSection)
                ? undefined
                : plannedSection.params,
            builtParams: section.params,
          });
          composition[bucket] += 1;
          return;
        }
      }
    });
    /*
      Dividers go in after the band rule, so they only mark seams that
      survive it.
    */
    const leadTemplateId = sectionTemplateIds.find(
      (templateId) => templateId !== undefined && getSectionTemplate(templateId)?.category === "hero",
    );
    const withDividers = insertAutoDividers({
      ops: colorDraftBands({
        ops: limitDraftBands(balanceAlignment({ ops, globals: newDraftGlobals })),
        templateIds: sectionTemplateIds,
        globals: newDraftGlobals,
        ...(imageColors === undefined ? {} : { imageColors }),
        ...(paletteColors === undefined ? {} : { paletteColors }),
        isInSet: (command.drafts?.length ?? 0) > 1,
      }),
      style: resolveAutoDividerStyle({
        choice: plan.dividers,
        draftIndex,
        ...(leadTemplateId === undefined ? {} : { leadTemplateId }),
      }),
      globals: newDraftGlobals,
      usedIds,
      random,
    });
    const templateIdBySectionId: Record<string, string> = {};
    ops
      .flatMap((op) => (op.name === "addSection" ? [op.section.id] : []))
      .forEach((sectionId, index) => {
        const templateId = sectionTemplateIds[index];
        if (templateId !== undefined) templateIdBySectionId[sectionId] = templateId;
      });
    return {
      ...(plan.name === undefined ? {} : { name: plan.name }),
      /*
        Spacing is settled last, once every rule and shape is in place:
        the gap above a divider matches the gap below it.
      */
      ops: balanceDividerSpacing({ ops: dropStackedHairlinesFromOps(withDividers.ops), globals: newDraftGlobals }),
      composition,
      sectionTemplateIds: templateIdBySectionId,
      addedPhotoSectionIds,
    };
  });
}

/**
 * Which {@link ComposedDraftComposition} bucket one built section belongs in.
 *
 * Two buckets, not three: a built section always has real content in it now,
 * so the only open question is whose. It counts as the model's when any param
 * it was actually built from is one the model wrote — a substitution can drop
 * some of the plan's params on the way, and the surviving ones are what the
 * section says. Otherwise the words came from the source draft's carry-over.
 */
function getSectionCopySource({
  plannedParams,
  builtParams,
}: {
  /*
    The model's own params for this section, before any carry-over.
  */
  plannedParams: Record<string, unknown> | undefined;
  /*
    The params the section was really built from, after carry-over and substitution.
  */
  builtParams: Record<string, unknown> | undefined;
}): keyof ComposedDraftComposition {
  const builtKeys = new Set(Object.keys(builtParams ?? {}));
  const isModelsOwn = Object.keys(plannedParams ?? {}).some((key) => builtKeys.has(key));
  return isModelsOwn ? "plannedSectionCount" : "carriedOverSectionCount";
}
