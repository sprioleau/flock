import type {
  Block,
  EmailDocument,
  GlobalStyles,
  ImageBlock,
  SectionBlock,
  TextDoc,
} from "@flock/email-sdk";

/*
  Campaign digest: what a set of a brand's past emails have in common,
  read straight from the Flock documents they were imported into.

  This is the measuring half of "learn a brand's style from its past
  campaigns". It never writes anything and never calls a model: it turns
  each imported email into a few facts a designer would note (how it opens,
  which kinds of sections it uses and in what order, how images are cut and
  laid out, what the buttons and type look like, how long it runs), then
  marks which of those facts RECUR across the set. The agent reads the
  digest beside screenshots of the same emails and writes the brand's
  email-design.md and image-style.md from both, so the docs carry measured
  patterns rather than impressions.

  Section kinds are named in Flock's own vocabulary (hero-overlay,
  image-grid, product-cards, split, band...) so a pattern the agent learns
  maps onto a section template or edit it can actually make.

  Pure: no Convex, no network.
*/

export type SectionKind =
  | "header"
  | "hero-overlay"
  | "hero-image"
  | "image"
  | "image-grid"
  | "product-cards"
  | "split"
  | "text-columns"
  | "band"
  | "text-cta"
  | "text"
  | "divider"
  | "footer";

export type ButtonShape = "square" | "soft" | "pill";
export type ButtonFill = "filled" | "outline" | "text";

export interface CampaignInput {
  name: string;
  doc: EmailDocument;
  /*
    The draft id, so a recurring module can be named precisely enough for
    save_brand_component to lift it.
  */
  documentId?: string;
}

/*
  One module of one campaign: its kind, the sections it spans and a
  structural signature (what it is made of, in order) that two campaigns
  share when they reuse the same module.
*/
export interface CampaignModule {
  kind: SectionKind;
  sectionIds: string[];
  signature: string;
}

export interface RecurringModule {
  signature: string;
  kind: SectionKind;
  campaignCount: number;
  /*
    Where it appears, first occurrence per campaign.
  */
  examples: { campaignName: string; documentId?: string; sectionIds: string[] }[];
}

/*
  How the email is built, which decides what can be learned from its blocks:
  "designed" is live text and photos, "image-sliced" has its design baked
  into full-width pictures (only the screenshots show its type and layout),
  "letter" is a plain note from a person.
*/
export type CampaignFormat = "designed" | "image-sliced" | "letter";

const GIF_ADDRESS = /\.gif(?:[?#]|$)/i;

/*
  Even one GIF is worth knowing: a brand that animates once animates on
  purpose, and the screenshots show only its first frame.
*/
function gifLine(campaigns: readonly CampaignDigest[]): string[] {
  const withGifs = campaigns.filter((campaign) => campaign.gifCount > 0);
  if (withGifs.length === 0) {
    return [];
  }
  const total = withGifs.reduce((sum, campaign) => sum + campaign.gifCount, 0);
  return [
    `GIFs (likely animated): ${total} in ${withGifs.length} of ${campaigns.length} emails (${withGifs.map((campaign) => campaign.name).join(", ")}). The screenshots show one frame; open them to see what moves.`,
    "",
  ];
}

export interface CampaignDigest {
  name: string;
  documentId?: string;
  modules: CampaignModule[];
  format: CampaignFormat;
  sections: SectionKind[];
  wordCount: number;
  imageCount: number;
  /*
    Images that are cut to a shape, rounded, or shown at a fixed proportion.
  */
  shapedImageCount: number;
  /*
    Images served as GIFs, by their address: usually animated (a pour, a
    flipping product, a ticker). The screenshots show only one frame.
  */
  gifCount: number;
  imageShapes: string[];
  imageAspects: string[];
  buttonCount: number;
  buttonShapes: ButtonShape[];
  buttonFills: ButtonFill[];
  headingFonts: string[];
  bodyFonts: string[];
  uppercaseHeadlines: boolean;
  centeredText: boolean;
  /*
    Distinct section background colours, in order of first use.
  */
  sectionColors: string[];
  dividerCount: number;
}

export interface RecurringPattern {
  pattern: string;
  /*
    How many of the campaigns show it.
  */
  campaignCount: number;
}

export interface CampaignSetDigest {
  campaignCount: number;
  campaigns: CampaignDigest[];
  patterns: RecurringPattern[];
  recurringModules: RecurringModule[];
  averages: {
    sections: number;
    words: number;
    images: number;
  };
  /*
    The digest as markdown, for the agent and for the person.
  */
  markdown: string;
}

/*
  ---------------------------------------------------------------------------
  Reading one document
  ---------------------------------------------------------------------------
*/

const SMALL_IMAGE_MAX_WIDTH = 220;
const FOOTER_MAX_WORDS = 90;
const HEADER_MAX_WORDS = 14;
const FULL_WIDTH_MIN = 480;
const SLICED_MAX_LIVE_WORDS = 60;
const LETTER_MIN_WORDS = 50;

function childrenOf(doc: EmailDocument, block: Block): Block[] {
  return block.childrenIds.flatMap((id) => {
    const child = doc[id];
    return child === undefined ? [] : [child];
  });
}

/*
  Every leaf under a section, through its rows and columns, in reading order.
*/
function leavesOf(doc: EmailDocument, section: SectionBlock): Block[] {
  const leaves: Block[] = [];
  const visit = (block: Block) => {
    if (block.type === "row" || block.type === "column") {
      childrenOf(doc, block).forEach(visit);
      return;
    }
    leaves.push(block);
  };
  childrenOf(doc, section).forEach(visit);
  return leaves;
}

interface InlineNode {
  type: string;
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

function textNodesOf(textDoc: TextDoc): { isHeading: boolean; level: number; text: string; fonts: string[] }[] {
  return textDoc.content.map((node) => {
    const inline = (node.content ?? []) as InlineNode[];
    const fonts = inline.flatMap((run) =>
      (run.marks ?? []).flatMap((mark) => {
        const family = mark.type === "textStyle" ? mark.attrs?.fontFamily : undefined;
        return typeof family === "string" && family.length > 0 ? [family] : [];
      }),
    );
    return {
      isHeading: node.type === "heading",
      level: node.type === "heading" ? node.attrs.level : 0,
      text: inline.map((run) => run.text ?? "").join(""),
      fonts,
    };
  });
}

/*
  Only runs with a letter or digit count: preheaders are padded with
  hundreds of invisible joiners (U+034F, U+200C) separated by spaces, which
  would otherwise read as a long email.
*/
function countWords(text: string): number {
  return text.split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

const FOOTER_WORDS = /unsubscribe|manage (your )?preferences|privacy policy|all rights reserved|©|view (this email )?in (your )?browser/i;

function leafText(block: Block): string {
  if (block.type === "text") {
    return textNodesOf(block.properties.text)
      .map((node) => node.text)
      .join(" ");
  }
  if (block.type === "button") {
    return block.properties.label;
  }
  if (block.type === "link") {
    return block.properties.text;
  }
  return "";
}

function leafWords(block: Block): number {
  if (block.type === "text") {
    return textNodesOf(block.properties.text).reduce((sum, node) => sum + countWords(node.text), 0);
  }
  if (block.type === "button" || block.type === "link") {
    return countWords(leafText(block));
  }
  return 0;
}

/*
  The hidden preview line most emails open with: white text on no
  background of its own, before anything else.
*/
function isHiddenPreheader(doc: EmailDocument, section: SectionBlock): boolean {
  const { innerBackgroundColor, surface, backgroundImageUrl } = section.properties;
  if (innerBackgroundColor !== undefined || surface !== undefined || backgroundImageUrl !== undefined) {
    return false;
  }
  const leaves = leavesOf(doc, section);
  return (
    leaves.length > 0 &&
    leaves.every((leaf) => leaf.type === "text" && /^#?f{3}(f{3})?$/i.test((leaf.properties.textColor ?? "").replace(/^#/, "")))
  );
}

function isSmallImage(image: ImageBlock): boolean {
  return image.properties.role === "logo" || (image.properties.width !== undefined && image.properties.width <= SMALL_IMAGE_MAX_WIDTH);
}

function isShaped(image: ImageBlock): boolean {
  const { shape, shapeCorners, aspect, borderRadius } = image.properties;
  return shape !== undefined || shapeCorners !== undefined || aspect !== undefined || (borderRadius ?? 0) > 0;
}

function rowsOf(doc: EmailDocument, section: SectionBlock): Block[][] {
  return childrenOf(doc, section)
    .filter((child) => child.type === "row")
    .map((row) => childrenOf(doc, row));
}

/*
  Email HTML is tables inside tables, so an imported campaign often comes in
  as many thin sections: a headline in one, its paragraph in the next, the
  button in a third. Read section by section, every email would look like
  "text, text, text". A designer reads MODULES instead: the run of content
  that shares one background and ends at a call to action, a rule or a new
  photo. Consecutive sections are merged into modules on those boundaries
  before anything is named.
*/
function backgroundKey(section: SectionBlock): string {
  const { innerBackgroundColor, surface, backgroundImageUrl } = section.properties;
  return `${(innerBackgroundColor ?? "").toLowerCase()}|${surface ?? ""}|${backgroundImageUrl ?? ""}`;
}

/*
  A row of one column is just how importers wrap a table cell; only two or
  more columns side by side make a layout of their own.
*/
function hasSideBySide(doc: EmailDocument, section: SectionBlock): boolean {
  return rowsOf(doc, section).some((columns) => columns.length >= 2);
}

export function groupIntoModules(doc: EmailDocument, sections: SectionBlock[]): SectionBlock[][] {
  const modules: SectionBlock[][] = [];
  let current: SectionBlock[] = [];
  let currentHasCta = false;
  let currentHasPhoto = false;
  const flush = () => {
    if (current.length > 0) {
      modules.push(current);
    }
    current = [];
    currentHasCta = false;
    currentHasPhoto = false;
  };
  for (const section of sections) {
    const leaves = leavesOf(doc, section);
    const isRule = leaves.length > 0 && leaves.every((leaf) => leaf.type === "divider" || leaf.type === "spacer");
    const hasPhoto = leaves.some((leaf) => leaf.type === "image" && !isSmallImage(leaf));
    const hasRows = hasSideBySide(doc, section);
    const isLogoStrip =
      leaves.some((leaf) => leaf.type === "image") &&
      leaves.every((leaf) => (leaf.type === "image" && isSmallImage(leaf)) || leaf.type === "link" || leaf.type === "spacer");
    const previous = current.at(-1);
    const startsNew =
      previous === undefined ||
      isRule ||
      isLogoStrip ||
      hasRows ||
      section.properties.backgroundImageUrl !== undefined ||
      backgroundKey(section) !== backgroundKey(previous) ||
      currentHasCta ||
      (hasPhoto && currentHasPhoto) ||
      (hasPhoto && current.some((block) => leavesOf(doc, block).some((leaf) => leafWords(leaf) > 0))) ||
      hasSideBySide(doc, previous) ||
      leavesOf(doc, previous).every((leaf) => leaf.type === "divider" || leaf.type === "spacer");
    if (startsNew) {
      flush();
    }
    current.push(section);
    currentHasCta = currentHasCta || leaves.some((leaf) => leaf.type === "button");
    currentHasPhoto = currentHasPhoto || hasPhoto;
    if (isRule || isLogoStrip) {
      flush();
    }
  }
  flush();
  return modules;
}

/*
  Name one module (one or more merged sections) in Flock's vocabulary.
  Position matters: a logo strip is a header only near the top, a block of
  small print a footer only near the bottom, and a big image a hero only as
  one of the first content modules.
*/
export function classifyModule({
  doc,
  sections,
  index,
  total,
  contentBackground,
}: {
  doc: EmailDocument;
  sections: SectionBlock[];
  index: number;
  total: number;
  contentBackground: string | undefined;
}): SectionKind {
  const section = sections[0]!;
  const leaves = sections.flatMap((block) => leavesOf(doc, block));
  const images = leaves.filter((leaf): leaf is ImageBlock => leaf.type === "image");
  const bigImages = images.filter((image) => !isSmallImage(image));
  const buttons = leaves.filter((leaf) => leaf.type === "button");
  const links = leaves.filter((leaf) => leaf.type === "link");
  const words = leaves.reduce((sum, leaf) => sum + leafWords(leaf), 0);
  const hasText = leaves.some((leaf) => leaf.type === "text" && leafWords(leaf) > 0);
  const isNearTop = index <= 1;
  const isNearBottom = index >= total - 2;
  const hasBackgroundPhoto = section.properties.backgroundImageUrl !== undefined;

  const isOnlyRules = leaves.length > 0 && leaves.every((leaf) => leaf.type === "divider" || leaf.type === "spacer");
  if (isOnlyRules) {
    return "divider";
  }
  if (isNearTop && bigImages.length === 0 && words <= HEADER_MAX_WORDS && (images.length > 0 || links.length > 0) && !hasBackgroundPhoto) {
    return "header";
  }
  const isIconStrip = images.length > 0 && bigImages.length === 0 && words === 0 && buttons.length === 0;
  if (isIconStrip && index >= total / 2) {
    return "footer";
  }
  if (hasBackgroundPhoto && (hasText || buttons.length > 0)) {
    return index <= 2 ? "hero-overlay" : "band";
  }

  const rows = sections.flatMap((block) => rowsOf(doc, block));
  const multiColumnRows = rows.filter((columns) => columns.length >= 2);
  if (multiColumnRows.length > 0) {
    const columnsWithImages = multiColumnRows.flatMap((columns) =>
      columns.filter((column) => childrenOf(doc, column).some((leaf) => leaf.type === "image" && !isSmallImage(leaf))),
    );
    const columnCount = multiColumnRows.reduce((sum, columns) => sum + columns.length, 0);
    const imageColumnShare = columnsWithImages.length / columnCount;
    if (imageColumnShare >= 0.99 && columnsWithImages.every((column) => childrenOf(doc, column).every((leaf) => leaf.type === "image" || (leaf.type !== "button" && leafWords(leaf) <= 4)))) {
      return "image-grid";
    }
    if (imageColumnShare >= 0.99) {
      return "product-cards";
    }
    if (columnsWithImages.length > 0) {
      return "split";
    }
    if (isNearBottom && words <= FOOTER_MAX_WORDS && links.length + buttons.length === 0) {
      return "footer";
    }
    return "text-columns";
  }

  if (bigImages.length >= 2 && !hasText) {
    return "image-grid";
  }
  if (bigImages.length >= 1 && (index <= 2) && words <= 40) {
    return hasText || buttons.length > 0 ? "hero-image" : index === 0 ? "hero-image" : "image";
  }
  if (bigImages.length >= 1 && !hasText && buttons.length === 0) {
    return "image";
  }

  const isOffGround =
    section.properties.surface === "band" ||
    section.properties.surface === "inverse" ||
    (section.properties.innerBackgroundColor !== undefined &&
      contentBackground !== undefined &&
      section.properties.innerBackgroundColor.toLowerCase() !== contentBackground.toLowerCase());
  if (isNearBottom && bigImages.length === 0 && buttons.length === 0 && words <= FOOTER_MAX_WORDS && index > 0) {
    return "footer";
  }
  if (isOffGround && bigImages.length === 0) {
    return "band";
  }
  if (buttons.length > 0) {
    return "text-cta";
  }
  if (bigImages.length >= 1) {
    return "split";
  }
  return "text";
}

function buttonShapeOf(radius: number | undefined): ButtonShape {
  const value = radius ?? 0;
  if (value >= 18) {
    return "pill";
  }
  return value > 0 ? "soft" : "square";
}

function isTransparent(color: string | undefined): boolean {
  if (color === undefined) {
    return false;
  }
  const normalized = color.replace(/\s+/g, "").toLowerCase();
  return normalized === "transparent" || /^rgba\(.*,0(\.0+)?\)$/.test(normalized) || /^#[0-9a-f]{6}00$/.test(normalized);
}

function primaryFamily(stack: string): string {
  return stack.split(",")[0]!.replace(/["']/g, "").trim();
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

/*
  What a module is made of, in reading order, in a designer's words: photo,
  icon, head, copy, button, link, rule. Side-by-side rows read as
  "cols2(photo copy button)". Runs collapse ("photo ×3").
*/
function moduleSignature(doc: EmailDocument, sections: SectionBlock[]): string {
  const tokenOf = (leaf: Block): string | null => {
    if (leaf.type === "image") {
      return isSmallImage(leaf) ? "icon" : "photo";
    }
    if (leaf.type === "text") {
      if (leafWords(leaf) === 0) {
        return null;
      }
      return leaf.properties.text.content[0]?.type === "heading" ? "head" : "copy";
    }
    if (leaf.type === "button") {
      return "button";
    }
    if (leaf.type === "link") {
      return "link";
    }
    if (leaf.type === "divider") {
      return "rule";
    }
    return null;
  };
  const tokens: string[] = [];
  for (const section of sections) {
    for (const child of childrenOf(doc, section)) {
      if (child.type === "row") {
        const columns = childrenOf(doc, child);
        const inner = columns.flatMap((column) => childrenOf(doc, column).flatMap((leaf) => tokenOf(leaf) ?? []));
        if (columns.length >= 2) {
          tokens.push(`cols${columns.length}(${unique(inner).join(" ")})`);
        } else {
          tokens.push(...inner);
        }
      } else {
        const token = tokenOf(child);
        if (token !== null) {
          tokens.push(token);
        }
      }
    }
  }
  const runs: string[] = [];
  let previous: string | null = null;
  let n = 0;
  for (const token of [...tokens, "\u0000"]) {
    if (token === previous) {
      n += 1;
      continue;
    }
    if (previous !== null) {
      runs.push(n > 1 ? `${previous} ×${n}` : previous);
    }
    previous = token;
    n = 1;
  }
  const hasBand = sections.some((section) => section.properties.innerBackgroundColor !== undefined || section.properties.surface !== undefined);
  const hasPhotoBackground = sections.some((section) => section.properties.backgroundImageUrl !== undefined);
  return `${runs.join(", ")}${hasPhotoBackground ? " on photo" : hasBand ? " on band" : ""}`;
}

export function digestCampaign({ name, doc, documentId }: CampaignInput): CampaignDigest {
  const root = doc.root;
  const globals: GlobalStyles = root?.type === "root" ? (root.properties.globals ?? {}) : {};
  const sections = (root?.childrenIds ?? []).flatMap((id) => {
    const block = doc[id];
    return block?.type === "section" ? [block] : [];
  });

  const visibleSections = sections.filter((section, index) => !(index === 0 && isHiddenPreheader(doc, section)));
  const modules = groupIntoModules(doc, visibleSections).filter((moduleSections) =>
    moduleSections.some((section) =>
      leavesOf(doc, section).some((leaf) => leaf.type !== "text" && leaf.type !== "spacer" ? true : leafWords(leaf) > 0),
    ),
  );
  const classified = modules.map((moduleSections, index) =>
    classifyModule({ doc, sections: moduleSections, index, total: modules.length, contentBackground: globals.contentBackgroundColor }),
  );
  /*
    Everything from the small print on is footer: the unsubscribe line,
    the address, the social row. Only looked for in the back half, so a
    hero that mentions "privacy" is never swallowed.
  */
  const footerStart = modules.findIndex(
    (moduleSections, index) =>
      index >= modules.length / 2 &&
      moduleSections.some((section) => leavesOf(doc, section).some((leaf) => FOOTER_WORDS.test(leafText(leaf)))),
  );
  const firstFooter = classified.findIndex((kind, index) => kind === "footer" && index >= modules.length / 2);
  const footerFrom = [footerStart, firstFooter].filter((index) => index >= 0).reduce((min, index) => Math.min(min, index), modules.length);
  const kinds = classified.map((kind, index) => (index >= footerFrom ? "footer" : kind));

  const leaves = visibleSections.flatMap((section) => leavesOf(doc, section));
  const images = leaves.filter((leaf): leaf is ImageBlock => leaf.type === "image" && !isSmallImage(leaf));
  const buttons = leaves.filter((leaf) => leaf.type === "button");
  const texts = leaves.filter((leaf) => leaf.type === "text");

  const headingFonts: string[] = [];
  const bodyFonts: string[] = [];
  let headlineCount = 0;
  let uppercaseHeadlineCount = 0;
  let alignedCount = 0;
  let centeredCount = 0;
  for (const text of texts) {
    if (text.type !== "text") {
      continue;
    }
    const nodes = textNodesOf(text.properties.text);
    for (const node of nodes) {
      if (node.text.trim().length === 0) {
        continue;
      }
      (node.isHeading ? headingFonts : bodyFonts).push(...node.fonts.map(primaryFamily));
      if (node.isHeading) {
        headlineCount += 1;
        const isUpper = text.properties.textTransform === "uppercase" || (/[A-Z]/.test(node.text) && node.text === node.text.toUpperCase());
        if (isUpper) {
          uppercaseHeadlineCount += 1;
        }
      }
    }
    alignedCount += 1;
    if (text.properties.textAlign === "center") {
      centeredCount += 1;
    }
  }
  const globalHeading = globals.heading1FontFamily ?? globals.heading2FontFamily;
  if (headingFonts.length === 0 && globalHeading !== undefined) {
    headingFonts.push(primaryFamily(globalHeading));
  }
  if (bodyFonts.length === 0 && globals.paragraphFontFamily !== undefined) {
    bodyFonts.push(primaryFamily(globals.paragraphFontFamily));
  }
  if (alignedCount > 0 && centeredCount === 0 && globals.paragraphTextAlign === "center") {
    centeredCount = alignedCount;
  }

  const sectionColors = unique(
    visibleSections.flatMap((section) => {
      const color = section.properties.innerBackgroundColor;
      return color === undefined ? [] : [color.toLowerCase()];
    }),
  );

  const wordsOutsideFooter = modules
    .filter((_, index) => kinds[index] !== "footer")
    .flatMap((moduleSections) => moduleSections.flatMap((section) => leavesOf(doc, section)))
    .reduce((sum, leaf) => sum + leafWords(leaf), 0);
  const fullWidthImageCount = images.filter((image) => (image.properties.width ?? FULL_WIDTH_MIN) >= FULL_WIDTH_MIN).length;
  const format: CampaignFormat =
    fullWidthImageCount >= 3 && wordsOutsideFooter < SLICED_MAX_LIVE_WORDS
      ? "image-sliced"
      : images.length === 0 && buttons.length <= 1 && wordsOutsideFooter >= LETTER_MIN_WORDS && !kinds.some((kind) => kind === "band" || kind === "text-columns")
        ? "letter"
        : "designed";

  return {
    name,
    ...(documentId === undefined ? {} : { documentId }),
    modules: modules.map((moduleSections, index) => ({
      kind: kinds[index]!,
      sectionIds: moduleSections.map((section) => section.id),
      signature: moduleSignature(doc, moduleSections),
    })),
    format,
    sections: kinds,
    wordCount: leaves.reduce((sum, leaf) => sum + leafWords(leaf), 0),
    imageCount: images.length,
    shapedImageCount: images.filter(isShaped).length,
    gifCount: leaves.filter((leaf) => leaf.type === "image" && GIF_ADDRESS.test(leaf.properties.src)).length,
    imageShapes: unique(images.flatMap((image) => (image.properties.shape === undefined ? [] : [image.properties.shape]))),
    imageAspects: unique(images.flatMap((image) => (image.properties.aspect === undefined ? [] : [image.properties.aspect]))),
    buttonCount: buttons.length,
    buttonShapes: unique(
      buttons.map((button) =>
        buttonShapeOf(button.type === "button" ? (button.properties.borderRadius ?? globals.buttonBorderRadius) : undefined),
      ),
    ),
    buttonFills: unique(
      buttons.map((button): ButtonFill => {
        if (button.type !== "button") {
          return "filled";
        }
        const background = button.properties.backgroundColor ?? globals.buttonBackgroundColor;
        const border = button.properties.borderSize ?? globals.buttonBorderSize ?? 0;
        if (isTransparent(background)) {
          return border > 0 ? "outline" : "text";
        }
        return "filled";
      }),
    ),
    headingFonts: unique(headingFonts),
    bodyFonts: unique(bodyFonts),
    uppercaseHeadlines: headlineCount > 0 && uppercaseHeadlineCount / headlineCount >= 0.5,
    centeredText: alignedCount > 0 && centeredCount / alignedCount >= 0.5,
    sectionColors,
    dividerCount: leaves.filter((leaf) => leaf.type === "divider").length + kinds.filter((kind) => kind === "divider").length,
  };
}

/*
  ---------------------------------------------------------------------------
  Patterns across the set
  ---------------------------------------------------------------------------
*/

/*
  The sections that carry content, without the frame every email has. The
  opening and the rhythm are read from these.
*/
function contentSections(digest: CampaignDigest): SectionKind[] {
  return digest.sections.filter((kind) => kind !== "header" && kind !== "footer" && kind !== "divider");
}

const FORMAT_PATTERNS: Record<CampaignFormat, string> = {
  designed: "Built from live text and photos",
  "image-sliced": "Built as full-width image slices: the design lives in the pictures, so read the screenshots",
  letter: "A plain letter from a person, no photos",
};

function count<T>(values: T[]): Map<T, number> {
  const counts = new Map<T, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/*
  A fact recurs when at least half the campaigns show it (and at least two,
  so one email is never a "pattern").
*/
/*
  "a hero-image section" but "an image section".
*/
function withArticle(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

function recurringThreshold(campaignCount: number): number {
  return Math.max(2, Math.ceil(campaignCount / 2));
}

export function digestCampaigns(inputs: CampaignInput[]): CampaignSetDigest {
  const campaigns = inputs.map(digestCampaign);
  const total = campaigns.length;
  const threshold = recurringThreshold(total);
  const patterns: RecurringPattern[] = [];
  const push = (pattern: string, campaignCount: number) => {
    if (campaignCount >= threshold) {
      patterns.push({ pattern, campaignCount });
    }
  };

  const openings = count(campaigns.map((campaign) => contentSections(campaign)[0]).filter((kind) => kind !== undefined));
  for (const [kind, n] of openings) {
    push(`Opens with ${withArticle(kind)} section`, n);
  }

  const kindPresence = count(campaigns.flatMap((campaign) => unique(contentSections(campaign))));
  for (const [kind, n] of kindPresence) {
    push(`Uses ${withArticle(kind)} section`, n);
  }

  const pairs = count(
    campaigns.flatMap((campaign) => {
      const content = contentSections(campaign);
      const kinds = content.filter((kind, index) => index === 0 || content[index - 1] !== kind);
      return unique(kinds.slice(1).map((kind, index) => `${kinds[index]} → ${kind}`));
    }),
  );
  for (const [pair, n] of pairs) {
    push(`Sequence ${pair}`, n);
  }

  for (const [format, n] of count(campaigns.map((campaign) => campaign.format))) {
    push(FORMAT_PATTERNS[format], n);
  }
  push("Has a logo header", campaigns.filter((campaign) => campaign.sections.includes("header")).length);
  push("Has a footer", campaigns.filter((campaign) => campaign.sections.includes("footer")).length);
  push("Cuts or rounds its photos", campaigns.filter((campaign) => campaign.shapedImageCount > 0).length);
  push("Image-led (at least 3 photos)", campaigns.filter((campaign) => campaign.imageCount >= 3).length);
  push("Text-led (fewer than 2 photos)", campaigns.filter((campaign) => campaign.imageCount < 2).length);
  push("Long-form (over 250 words)", campaigns.filter((campaign) => campaign.wordCount > 250).length);
  push("Short (under 120 words)", campaigns.filter((campaign) => campaign.wordCount < 120).length);
  push("Uppercase headlines", campaigns.filter((campaign) => campaign.uppercaseHeadlines).length);
  push("Centred text", campaigns.filter((campaign) => campaign.centeredText).length);
  push("Left-aligned text", campaigns.filter((campaign) => !campaign.centeredText).length);
  push("Uses dividers", campaigns.filter((campaign) => campaign.dividerCount > 0).length);
  push("Coloured section bands (2 or more section colours)", campaigns.filter((campaign) => campaign.sectionColors.length >= 2).length);
  for (const [shape, n] of count(campaigns.flatMap((campaign) => campaign.buttonShapes))) {
    push(`${shape[0]!.toUpperCase()}${shape.slice(1)} buttons`, n);
  }
  for (const [fill, n] of count(campaigns.flatMap((campaign) => campaign.buttonFills))) {
    push(`${fill[0]!.toUpperCase()}${fill.slice(1)} buttons`, n);
  }
  for (const [shape, n] of count(campaigns.flatMap((campaign) => campaign.imageShapes))) {
    push(`Images cut to ${shape}`, n);
  }
  for (const [aspect, n] of count(campaigns.flatMap((campaign) => campaign.imageAspects))) {
    push(`Images at ${aspect}`, n);
  }
  for (const [font, n] of count(campaigns.flatMap((campaign) => campaign.headingFonts))) {
    push(`Headings in ${font}`, n);
  }
  for (const [font, n] of count(campaigns.flatMap((campaign) => campaign.bodyFonts))) {
    push(`Body in ${font}`, n);
  }

  patterns.sort((a, b) => b.campaignCount - a.campaignCount || a.pattern.localeCompare(b.pattern));

  const average = (pick: (campaign: CampaignDigest) => number) =>
    total === 0 ? 0 : round(campaigns.reduce((sum, campaign) => sum + pick(campaign), 0) / total);
  const averages = {
    sections: average((campaign) => campaign.sections.length),
    words: average((campaign) => campaign.wordCount),
    images: average((campaign) => campaign.imageCount),
  };

  const recurringModules = findRecurringModules({ campaigns, threshold: Math.min(threshold, MODULE_THRESHOLD_CAP) });
  return {
    campaignCount: total,
    campaigns,
    patterns,
    recurringModules,
    averages,
    markdown: renderDigestMarkdown({ campaigns, patterns, averages, recurringModules }),
  };
}

/*
  A module recurs when two or more campaigns (at most three need agree, so a
  large set still surfaces the modules a brand reuses every few sends)
  contain one with the same kind and signature. Plain dividers and footers
  are left out of the list: every email has them and they teach nothing.
*/
const MODULE_THRESHOLD_CAP = 3;

function findRecurringModules({ campaigns, threshold }: { campaigns: CampaignDigest[]; threshold: number }): RecurringModule[] {
  const byKey = new Map<string, RecurringModule>();
  for (const campaign of campaigns) {
    const seen = new Set<string>();
    for (const campaignModule of campaign.modules) {
      if (campaignModule.kind === "divider" || campaignModule.signature.length === 0) {
        continue;
      }
      const key = `${campaignModule.kind}|${campaignModule.signature}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const entry = byKey.get(key) ?? { signature: campaignModule.signature, kind: campaignModule.kind, campaignCount: 0, examples: [] };
      entry.campaignCount += 1;
      entry.examples.push({
        campaignName: campaign.name,
        ...(campaign.documentId === undefined ? {} : { documentId: campaign.documentId }),
        sectionIds: campaignModule.sectionIds,
      });
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()]
    .filter((entry) => entry.campaignCount >= Math.max(2, threshold))
    .sort((a, b) => b.campaignCount - a.campaignCount || a.signature.localeCompare(b.signature));
}

/*
  "image → image → image" reads as "image ×3".
*/
export function compressRuns(kinds: SectionKind[]): string[] {
  const runs: { kind: SectionKind; n: number }[] = [];
  for (const kind of kinds) {
    const last = runs.at(-1);
    if (last?.kind === kind) {
      last.n += 1;
    } else {
      runs.push({ kind, n: 1 });
    }
  }
  return runs.map((run) => (run.n === 1 ? run.kind : `${run.kind} ×${run.n}`));
}

function renderDigestMarkdown({
  campaigns,
  patterns,
  averages,
  recurringModules,
}: {
  campaigns: CampaignDigest[];
  patterns: RecurringPattern[];
  averages: CampaignSetDigest["averages"];
  recurringModules: RecurringModule[];
}): string {
  const lines = [`# Campaign digest (${campaigns.length} emails)`, ""];
  lines.push(
    `On average: ${averages.sections} sections, ${averages.words} words and ${averages.images} photos per email.`,
    "",
    `How they are built: ${[...count(campaigns.map((campaign) => campaign.format))].map(([format, n]) => `${n} ${format}`).join(", ")}.`,
    "",
    ...gifLine(campaigns),
    "## Recurring patterns",
    "",
  );
  if (patterns.length === 0) {
    lines.push("Nothing recurs in at least half of them. Treat each as its own reference.");
  } else {
    for (const pattern of patterns) {
      lines.push(`- ${pattern.pattern} (${pattern.campaignCount} of ${campaigns.length})`);
    }
  }
  lines.push("", "## Recurring modules", "");
  if (recurringModules.length === 0) {
    lines.push("No module repeats across campaigns. Lift the strongest one-off modules instead.");
  } else {
    lines.push("Modules the brand reuses. Save the ones worth reusing with save_brand_component (documentId and sectionIds below).", "");
    for (const recurring of recurringModules) {
      const example = recurring.examples[0]!;
      const where = example.documentId === undefined ? example.campaignName : `documentId ${example.documentId}, sectionIds ${example.sectionIds.join(",")}`;
      lines.push(`- ${recurring.kind}: ${recurring.signature} (${recurring.campaignCount} of ${campaigns.length}; e.g. ${where})`);
    }
  }
  lines.push("", "## Each email", "");
  for (const campaign of campaigns) {
    const details = [
      `${campaign.wordCount} words`,
      `${campaign.imageCount} photos${campaign.shapedImageCount > 0 ? ` (${campaign.shapedImageCount} shaped)` : ""}`,
      `${campaign.buttonCount} buttons${campaign.buttonShapes.length > 0 ? ` (${campaign.buttonShapes.join(", ")})` : ""}`,
      ...(campaign.gifCount > 0 ? [`${campaign.gifCount} GIF${campaign.gifCount === 1 ? "" : "s"}`] : []),
    ];
    if (campaign.headingFonts.length > 0) {
      details.push(`headings ${campaign.headingFonts.join(", ")}`);
    }
    lines.push(`- **${campaign.name}** (${campaign.format}): ${compressRuns(campaign.sections).join(" → ") || "(empty)"}`, `  ${details.join(" · ")}`);
  }
  return lines.join("\n");
}
