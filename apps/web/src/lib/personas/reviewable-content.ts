import {
  CLEARED_BUTTON_LABEL,
  CLEARED_CODE,
  CLEARED_HEADING_TEXT,
  CLEARED_LINK_TEXT,
  CLEARED_PARAGRAPH_TEXT,
  ROOT_BLOCK_ID,
  SECTION_TEMPLATES,
  createStarterDocument,
  getPreviewParams,
  isBrandLogoBlock,
  type Block,
  type BlockId,
  type EmailDocument,
  type TextDoc,
} from "@flock/email-sdk";
import { isSampleImageSrc } from "@/components/studio/add-blocks/preview-image-fill";
import { stableStringify } from "@/lib/suggestions/serialize-block";

/*
  IS THERE ANYTHING FOR THE AGENTS TO REVIEW?

  Owner report: right after "Clear content" every advisory agent (Date
  Checker, QA Reviewer, Styling Recommender, Tone Police, custom agents)
  started reviewing a draft that held nothing but "Add heading here" and grey
  placehold.co boxes. A review of placeholders is spend with nothing to say,
  so a pass is skipped when the email has no REAL content.

  REAL CONTENT is any one of:
    - a text node (heading or paragraph) whose words are not blank, not a
      clear-content placeholder (CLEARED_*), and not sample copy;
    - a button label, link text or code snippet that is none of those;
    - an image whose src is not a sample (isSampleImageSrc: blank or
      placehold.co) and that is not the brand logo. The logo is the one image
      a clear deliberately keeps, so it alone never makes an email reviewable.

  SAMPLE COPY is the words a draft starts with that nobody wrote: the starter
  document every new draft opens on (createStarterDocument) and every section
  template's own defaults and gallery preview values (SECTION_TEMPLATES).
  Harvested once per process from those pure builders, so a starter or a
  freshly added section is recognised by its exact words, never by guessing.

  Cheap and deterministic: one walk of the flat block map, string compares
  against a memoised set. No model call, no network, no clock.
*/

export interface ReviewableContent {
  /*
    At least one piece of real content (see above).
  */
  hasRealContent: boolean;
  /*
    Everything about the email EXCEPT its content values: the block tree and
    every non-content property (styling, alignment, widths, hrefs). A styling
    edit changes this; a copy edit does not.
  */
  skeletonKey: string;
  /*
    Each block that holds real content → a fingerprint of that content.
  */
  realContentByBlockId: Readonly<Record<string, string>>;
}

export type ReviewSkipReason = "no-real-content" | "placeholder-only-change";

/*
  The friendly no-op a manual "Check now" on an empty draft answers with.
*/
export const NOTHING_TO_REVIEW_MESSAGE = "Nothing to review yet: add some content first";

const CLEARED_TEXTS: readonly string[] = [
  CLEARED_HEADING_TEXT,
  CLEARED_PARAGRAPH_TEXT,
  CLEARED_BUTTON_LABEL,
  CLEARED_LINK_TEXT,
  CLEARED_CODE,
];

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function getNodePlainText(node: TextDoc["content"][number]): string {
  return (node.content ?? [])
    .map((inline) => ("text" in inline && typeof inline.text === "string" ? inline.text : " "))
    .join("");
}

/*
  Every content string a document carries, in no particular order.
*/
function collectContentStrings(blocks: Iterable<Block>, into: Set<string>): void {
  for (const block of blocks) {
    switch (block.type) {
      case "text":
        for (const node of block.properties.text.content) {
          into.add(normalizeText(getNodePlainText(node)));
        }
        break;
      case "button":
        into.add(normalizeText(block.properties.label));
        break;
      case "link":
        into.add(normalizeText(block.properties.text));
        break;
      case "code":
        into.add(normalizeText(block.properties.code));
        break;
      default:
        break;
    }
  }
}

let sampleTexts: ReadonlySet<string> | null = null;

/*
  Placeholder and sample copy, normalised. Built on first use and kept.
*/
export function getSampleTexts(): ReadonlySet<string> {
  if (sampleTexts !== null) {
    return sampleTexts;
  }
  const texts = new Set<string>(CLEARED_TEXTS.map(normalizeText));
  collectContentStrings(Object.values(createStarterDocument()) as Block[], texts);
  for (const template of SECTION_TEMPLATES) {
    for (const input of [{}, getPreviewParams(template)]) {
      const parsed = template.paramsSchema.safeParse(input);
      if (!parsed.success) {
        continue;
      }
      try {
        const built = template.build({ params: parsed.data, random: () => 0.5 });
        collectContentStrings([built.section, ...built.children], texts);
      } catch {
        /*
          A template that cannot build from its own defaults contributes no
          sample copy; the guard simply knows less.
        */
      }
    }
  }
  texts.delete("");
  sampleTexts = texts;
  return texts;
}

function isRealText(text: string, samples: ReadonlySet<string>): boolean {
  const normalized = normalizeText(text);
  return normalized.length > 0 && !samples.has(normalized);
}

/*
  The block's content value when it is REAL, else null.
*/
function getRealContent(block: Block, samples: ReadonlySet<string>): string | null {
  switch (block.type) {
    case "text": {
      const hasRealNode = block.properties.text.content.some((node) =>
        isRealText(getNodePlainText(node), samples),
      );
      return hasRealNode ? stableStringify(block.properties.text) : null;
    }
    case "button":
      return isRealText(block.properties.label, samples) ? block.properties.label : null;
    case "link":
      return isRealText(block.properties.text, samples) ? block.properties.text : null;
    case "code":
      return isRealText(block.properties.code, samples) ? block.properties.code : null;
    case "image":
      return isBrandLogoBlock(block) || isSampleImageSrc(block.properties.src) ? null : block.properties.src;
    default:
      return null;
  }
}

/*
  The properties that ARE content, left out of the skeleton.
*/
const CONTENT_PROPERTY_BY_TYPE: Partial<Record<Block["type"], readonly string[]>> = {
  text: ["text"],
  button: ["label"],
  link: ["text"],
  code: ["code"],
  image: ["src", "alt"],
};

function getSkeletonEntry(block: Block): unknown {
  const contentKeys = CONTENT_PROPERTY_BY_TYPE[block.type] ?? [];
  const properties = Object.fromEntries(
    Object.entries(block.properties as Record<string, unknown>).filter(([key]) => !contentKeys.includes(key)),
  );
  return { id: block.id, type: block.type, childrenIds: block.childrenIds, properties };
}

export function analyzeReviewableContent(doc: EmailDocument): ReviewableContent {
  const samples = getSampleTexts();
  const skeleton: unknown[] = [];
  const realContentByBlockId: Record<string, string> = {};
  const visited = new Set<BlockId>();
  const walk = (blockId: BlockId): void => {
    const block = doc[blockId] as Block | undefined;
    if (block === undefined || visited.has(blockId)) {
      return;
    }
    visited.add(blockId);
    skeleton.push(getSkeletonEntry(block));
    const realContent = getRealContent(block, samples);
    if (realContent !== null) {
      realContentByBlockId[block.id] = realContent;
    }
    for (const childId of block.childrenIds as BlockId[]) {
      walk(childId);
    }
  };
  walk(ROOT_BLOCK_ID);
  return {
    hasRealContent: Object.keys(realContentByBlockId).length > 0,
    skeletonKey: stableStringify(skeleton),
    realContentByBlockId,
  };
}

/*
  Did anything change since the last pass other than placeholder edits?

  "Placeholder edits" are edits whose result is not real content: rewording
  one placeholder into another, or turning real copy back into a placeholder
  (a clear). So a pass is skipped when the skeleton is identical and every
  piece of real content now on the page was already there, unchanged, at the
  last pass. New or changed real content, or any structural or styling
  change, still earns a pass.
*/
export function isPlaceholderOnlyChange({
  previous,
  current,
}: {
  previous: ReviewableContent;
  current: ReviewableContent;
}): boolean {
  if (previous.skeletonKey !== current.skeletonKey) {
    return false;
  }
  return Object.entries(current.realContentByBlockId).every(
    ([blockId, content]) => previous.realContentByBlockId[blockId] === content,
  );
}

/*
  The one gate every agent pass asks. `previous` is what the last completed
  pass reviewed (absent for a manual check or the first pass).
*/
export function getReviewSkipReason({
  doc,
  previous,
}: {
  doc: EmailDocument;
  previous?: ReviewableContent | null;
}): { reason: ReviewSkipReason | null; content: ReviewableContent } {
  const content = analyzeReviewableContent(doc);
  if (!content.hasRealContent) {
    return { reason: "no-real-content", content };
  }
  if (previous !== undefined && previous !== null && isPlaceholderOnlyChange({ previous, current: content })) {
    return { reason: "placeholder-only-change", content };
  }
  return { reason: null, content };
}
