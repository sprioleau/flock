/*
  The short live status an agent's presence pill shows next to its name
  ("Checking your tone", "Testing 4 links", "Suggested 2 edits").

  Pure on purpose: the cursor overlay feeds it what the client already knows
  and this file turns that into plain words. Three inputs drive it:

  - the PHASE of the agent's run, mapped from presence and findings by the
    overlay: "reading" (presence status reading, the cursor walks the email),
    "checking" (presence status thinking, the review call is in flight),
    "suggesting" (idle with a fresh finding, the cursor hovers its block),
    "done" (the finding's select beat, right before the card posts),
    "queued" and "failed" (not exposed by the backend yet; handled here so
    the pill is ready the day they are);
  - the agent's FOCUS, read from its slug and name (built-in agents and
    copies of them keep their keywords);
  - what is ON THE PAGE: the block under the cursor and a summary of the
    whole email (links, dates, whether it is a sale).
*/

export type AgentPresencePhase =
  | "queued"
  | "reading"
  | "checking"
  | "suggesting"
  | "done"
  | "failed";

export type AgentFocus = "tone" | "styling" | "links" | "dates" | "general";

/*
  The slice of an email block this module reads. Structural so it accepts
  the email-sdk Block without importing the schema.
*/
export interface AgentPresenceBlock {
  type: string;
  properties?: unknown;
}

export type AgentTargetKind =
  | "headline"
  | "paragraph"
  | "button"
  | "image"
  | "link"
  | "container"
  | "other";

export interface AgentTargetSummary {
  kind: AgentTargetKind;
  linkCount: number;
  dateCount: number;
}

export interface AgentDocumentSummary {
  linkCount: number;
  dateCount: number;
  isSale: boolean;
}

export interface AgentPresenceStatus {
  label: string;
  /*
    True while the agent is busy: the pill shows the pulsing dot.
  */
  isWorking: boolean;
}

const MONTH_PATTERN =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

/*
  A date a reader would check: "March 3", "3 March", "Friday",
  "3/14", "2026-03-14". Times and bare years are not counted.
*/
const DATE_REGEX = new RegExp(
  [
    `\\b${MONTH_PATTERN}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`,
    `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_PATTERN}\\b`,
    "\\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\\b",
    "\\b\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?\\b",
    "\\b\\d{4}-\\d{2}-\\d{2}\\b",
  ].join("|"),
  "gi",
);

const SALE_REGEX = /\b(?:sale|discount|offer|deal|promo|clearance)\b|\d+\s*%\s*off\b/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readProperties(block: AgentPresenceBlock): Record<string, unknown> {
  return isRecord(block.properties) ? block.properties : {};
}

function hasHref(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/*
  Walks a rich-text doc (Tiptap JSON): its plain text, how many link marks
  it carries and whether any top-level node is a heading.
*/
function readRichText(doc: unknown): { text: string; linkCount: number; hasHeading: boolean } {
  let text = "";
  let linkCount = 0;
  let hasHeading = false;
  function visit({ node, depth }: { node: unknown; depth: number }): void {
    if (!isRecord(node)) {
      return;
    }
    if (depth === 1 && node.type === "heading") {
      hasHeading = true;
    }
    if (typeof node.text === "string") {
      text += `${node.text} `;
    }
    if (Array.isArray(node.marks)) {
      const hasLinkMark = node.marks.some(
        (mark) => isRecord(mark) && mark.type === "link" && isRecord(mark.attrs) && hasHref(mark.attrs.href),
      );
      if (hasLinkMark) {
        linkCount += 1;
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        visit({ node: child, depth: depth + 1 });
      }
    }
  }
  visit({ node: doc, depth: 0 });
  return { text, linkCount, hasHeading };
}

/*
  The words a reader sees in a block and how many links it carries.
*/
function readBlockContent(block: AgentPresenceBlock): {
  text: string;
  linkCount: number;
  hasHeading: boolean;
} {
  const properties = readProperties(block);
  if (block.type === "text") {
    return readRichText(properties.text);
  }
  if (block.type === "button") {
    return {
      text: typeof properties.label === "string" ? properties.label : "",
      linkCount: hasHref(properties.href) ? 1 : 0,
      hasHeading: false,
    };
  }
  if (block.type === "link") {
    return {
      text: typeof properties.text === "string" ? properties.text : "",
      linkCount: hasHref(properties.href) ? 1 : 0,
      hasHeading: false,
    };
  }
  if (block.type === "image") {
    return {
      text: typeof properties.alt === "string" ? properties.alt : "",
      linkCount: hasHref(properties.href) ? 1 : 0,
      hasHeading: false,
    };
  }
  return { text: "", linkCount: 0, hasHeading: false };
}

function countDates(text: string): number {
  return text.match(DATE_REGEX)?.length ?? 0;
}

export function summarizeTargetBlock(block: AgentPresenceBlock | null | undefined): AgentTargetSummary {
  if (block === null || block === undefined) {
    return { kind: "other", linkCount: 0, dateCount: 0 };
  }
  const content = readBlockContent(block);
  const kind: AgentTargetKind =
    block.type === "text"
      ? content.hasHeading
        ? "headline"
        : "paragraph"
      : block.type === "button" || block.type === "image" || block.type === "link"
        ? block.type
        : block.type === "section" || block.type === "row" || block.type === "column"
          ? "container"
          : "other";
  return { kind, linkCount: content.linkCount, dateCount: countDates(content.text) };
}

export function summarizeDocument(blocks: Iterable<AgentPresenceBlock>): AgentDocumentSummary {
  let linkCount = 0;
  let allText = "";
  for (const block of blocks) {
    const content = readBlockContent(block);
    linkCount += content.linkCount;
    allText += `${content.text}\n`;
  }
  return { linkCount, dateCount: countDates(allText), isSale: SALE_REGEX.test(allText) };
}

/*
  What the agent is for, from its slug and name. Dates come first so "Date
  Checker" is not read as a link checker; custom agents fall back to general.
*/
export function resolveAgentFocus({ slug, name }: { slug: string; name: string }): AgentFocus {
  const haystack = `${slug} ${name}`.toLowerCase();
  if (/date|deadline|calendar|schedule/.test(haystack)) {
    return "dates";
  }
  if (/tone|voice|copy|wording/.test(haystack)) {
    return "tone";
  }
  if (/styl|brand|colou?r|design|visual/.test(haystack)) {
    return "styling";
  }
  if (/\bqa\b|qa-|link|send|launch|review/.test(haystack)) {
    return "links";
  }
  return "general";
}

function pluralize({ count, noun }: { count: number; noun: string }): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function buildReadingLabel({
  focus,
  target,
}: {
  focus: AgentFocus;
  target: AgentTargetSummary;
}): string {
  if (focus === "tone") {
    if (target.kind === "headline") {
      return "Reading the headline";
    }
    if (target.kind === "button") {
      return "Reading the button";
    }
    return "Reading your copy";
  }
  if (focus === "styling") {
    if (target.kind === "button") {
      return "Looking at the button";
    }
    if (target.kind === "image") {
      return "Looking at the image";
    }
    return "Looking at your styles";
  }
  if (focus === "links") {
    if (target.linkCount > 0) {
      return `Testing ${pluralize({ count: target.linkCount, noun: "link" })}`;
    }
    if (target.kind === "image") {
      return "Checking the alt text";
    }
    return "Checking links and images";
  }
  if (focus === "dates") {
    if (target.dateCount > 0) {
      return `Checking ${pluralize({ count: target.dateCount, noun: "date" })}`;
    }
    return "Looking for dates";
  }
  return "Reading your email";
}

function buildCheckingLabel({
  focus,
  document,
}: {
  focus: AgentFocus;
  document: AgentDocumentSummary;
}): string {
  if (focus === "tone") {
    return "Checking your tone";
  }
  if (focus === "styling") {
    return "Matching your brand colors";
  }
  if (focus === "links") {
    return document.linkCount > 0
      ? `Testing ${pluralize({ count: document.linkCount, noun: "link" })}`
      : "Checking it is ready to send";
  }
  if (focus === "dates") {
    if (document.isSale && document.dateCount > 0) {
      return "Checking the sale dates";
    }
    return document.dateCount > 0 ? "Checking the dates" : "Looking for dates";
  }
  return "Thinking it over";
}

function buildSuggestingLabel({
  focus,
  target,
}: {
  focus: AgentFocus;
  target: AgentTargetSummary;
}): string {
  if (focus === "tone") {
    if (target.kind === "headline") {
      return "Softening the headline";
    }
    if (target.kind === "button") {
      return "Rewording the button";
    }
    return "Rewording this part";
  }
  if (focus === "styling") {
    if (target.kind === "button") {
      return "Matching the button styles";
    }
    if (target.kind === "headline") {
      return "Matching the heading styles";
    }
    return "Tidying the styles";
  }
  if (focus === "links") {
    if (target.kind === "image") {
      return "Writing alt text";
    }
    return target.linkCount > 0 ? "Fixing a link" : "Noting a fix";
  }
  if (focus === "dates") {
    return "Lining up the dates";
  }
  return "Writing a suggestion";
}

export function buildAgentPresenceStatus({
  phase,
  focus,
  target,
  document,
  suggestionCount,
}: {
  phase: AgentPresencePhase;
  focus: AgentFocus;
  target: AgentTargetSummary;
  document: AgentDocumentSummary;
  /*
    The agent's open suggestions on this email (the "done" count).
  */
  suggestionCount: number;
}): AgentPresenceStatus {
  if (phase === "queued") {
    return { label: "Getting ready", isWorking: false };
  }
  if (phase === "failed") {
    return { label: "Couldn't finish", isWorking: false };
  }
  if (phase === "done") {
    return {
      label:
        suggestionCount > 0
          ? `Suggested ${pluralize({ count: suggestionCount, noun: "edit" })}`
          : "All looks good",
      isWorking: false,
    };
  }
  if (phase === "reading") {
    return { label: buildReadingLabel({ focus, target }), isWorking: true };
  }
  if (phase === "checking") {
    return { label: buildCheckingLabel({ focus, document }), isWorking: true };
  }
  return { label: buildSuggestingLabel({ focus, target }), isWorking: true };
}
