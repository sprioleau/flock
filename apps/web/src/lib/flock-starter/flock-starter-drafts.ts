import type { EmailDocument, GlobalStyles } from "@flock/email-sdk";
import {
  createDocumentBuilder,
  heading,
  lineBreak,
  paragraph,
  run,
  textDoc,
  type DocumentBuilder,
} from "../demo-brands/drafts/document-builder";

/*
  The three Flock emails every new canvas opens on. Each one is a real
  email you could send to get someone to try Flock, and each one shows off
  a different part of the product with shots of the real UI:

    1. "Meet Flock"       LIGHT. The launch: another draft on the canvas, then
                          three feature rows (blocks, inline text, drafts
                          side by side) and a dark closing band.
    2. "Agents on review" DARK HERO. The agents: live agent cursors on a
                          draft, how a review works in three steps, chat
                          and the suggestions tray.
    3. "Flows"            TINTED. Flows: a brief and the brand kit wired
                          into a step that writes copy, then a recipe and
                          the Brand step as two-up cards with a closing
                          checklist.

  Every shot is of the light theme, taken from the exact UI it shows and
  set on one soft gradient per email by e2e/audit/flock-demo-shots. The
  three heroes and the toolbar shot are looping GIFs whose first frame is
  the finished state, since Outlook on Windows shows only that frame.

  The rounded corners of the smaller shots are baked into the files over
  the colour of the band they sit on, because Outlook drops border-radius.

  Same discipline as the demo brand drafts: every text colour is set for
  the surface it sits on, every image has alt text and an explicit width,
  every link is absolute and nothing relies on CSS that email clients drop
  (no background images, no flex or grid). Pure and deterministic.

  Images live in apps/web/public/flock-demo and are referenced by absolute
  URL, so a test send or an export still shows them.
*/

/*
  Kept local rather than shared with the demo brands, whose types file pulls
  in app-only modules that Convex cannot bundle.
*/
export type FlockStarterDraft = { name: string; doc: EmailDocument };

export const FLOCK_STARTER_ASSET_ORIGIN = "https://flockto.email";
const SITE_URL = "https://flockto.email";
const TRY_URL = `${SITE_URL}/start`;
const FLOWS_URL = `${SITE_URL}/flows`;
const UNSUBSCRIBE_HREF = "*|UNSUB|*";

const FONT_STACK = "Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif";

/*
  The Flock palette. Contrast on the surface each colour sits on:
  ink on white 18:1, body on white 8.4:1, muted on white 5.3:1, indigo on
  white 6.3:1 (white on indigo the same), lavender body 7.9:1, white on
  night 18:1, mist on night 10:1.
*/
const COLORS = {
  white: "#ffffff",
  ink: "#111024",
  body: "#45445c",
  muted: "#6b6a82",
  indigo: "#4f46e5",
  indigoDeep: "#3730a3",
  lavender: "#f3f1ff",
  lavenderLine: "#e2ddff",
  canvas: "#eceaf6",
  night: "#12111f",
  nightCard: "#1d1b31",
  mist: "#c9c6e6",
  lime: "#bef264",
} as const;

type ImageSpec = { file: string; alt: string; width: number; height: number };

/*
  Every shot, at 2x. Width and height are the pixel size of the file.
*/
export const FLOCK_STARTER_IMAGES = {
  logo: { file: "flock-logo.png", alt: "Flock logo", width: 862, height: 224 },
  logoWhite: { file: "flock-logo-white.png", alt: "Flock logo", width: 862, height: 224 },
  heroCanvas: {
    file: "hero-canvas.jpg",
    alt: "The Flows launch email on the Flock canvas with its button selected and the Properties panel showing the button label and link",
    width: 1200,
    height: 800,
  },
  blocksPanel: {
    file: "feature-blocks.jpg",
    alt: "The Blocks panel with Text, Heading, Button and Image blocks to drag onto a draft",
    width: 1040,
    height: 800,
  },
  textToolbar: {
    file: "feature-toolbar.gif",
    alt: "The formatting toolbar with style, bold, italic, size and color controls above a selected headline",
    width: 1040,
    height: 800,
  },
  drafts: {
    file: "feature-drafts.jpg",
    alt: "Two Flock drafts side by side on the canvas, one light and one dark",
    width: 1040,
    height: 800,
  },
  heroAgents: {
    file: "hero-agents.gif",
    alt: "The Tone Police agent cursor on a draft, outlining the intro it suggested edits for after moving down from the headline",
    width: 1200,
    height: 800,
  },
  suggestions: {
    file: "feature-suggestions.jpg",
    alt: "Two suggestion cards, one from Styling Recommender and one from QA Reviewer, over a draft the agents are reviewing",
    width: 1040,
    height: 800,
  },
  chat: {
    file: "feature-chat.jpg",
    alt: "The Flock chat box with the selected headline attached and a request to make it warmer and shorter",
    width: 1040,
    height: 800,
  },
  heroFlow: {
    file: "hero-flow.gif",
    alt: "A flow where a brief and the Flock brand kit feed a Subject lines step, with its Output showing five subject lines",
    width: 1200,
    height: 800,
  },
  flowRecipe: {
    file: "feature-flow-recipe.jpg",
    alt: "The Hero banner recipe card with its seven steps and a Try button",
    width: 1040,
    height: 800,
  },
  brandNode: {
    file: "feature-brand-node.jpg",
    alt: "The Brand step of a flow with the Flock logo and six brand colors wired into the next step",
    width: 1040,
    height: 800,
  },
} as const satisfies Record<string, ImageSpec>;

type DraftScope = { builder: DocumentBuilder; resolve: (file: string) => string };

function draftGlobals(overrides: Partial<GlobalStyles> = {}): GlobalStyles {
  return {
    emailBackgroundColor: COLORS.canvas,
    contentBackgroundColor: COLORS.white,
    contentWidth: 600,
    buttonFontFamily: FONT_STACK,
    heading1FontFamily: FONT_STACK,
    heading2FontFamily: FONT_STACK,
    heading3FontFamily: FONT_STACK,
    paragraphFontFamily: FONT_STACK,
    baseSpacing: 24,
    buttonBackgroundColor: COLORS.indigo,
    buttonTextColor: COLORS.white,
    buttonBorderColor: COLORS.indigo,
    buttonBorderRadius: 999,
    buttonHorizontalPadding: 30,
    buttonVerticalPadding: 15,
    heading1TextColor: COLORS.ink,
    heading2TextColor: COLORS.ink,
    heading3TextColor: COLORS.ink,
    paragraphTextColor: COLORS.body,
    linkTextColor: COLORS.indigo,
    dividerColor: COLORS.lavenderLine,
    heading1TextAlign: "center",
    heading2TextAlign: "center",
    heading3TextAlign: "left",
    paragraphTextAlign: "left",
    ...overrides,
  };
}

function addImage(
  { builder, resolve }: DraftScope,
  {
    parentId,
    image,
    width,
    href,
    paddingBottom = 0,
  }: {
    parentId: string;
    image: ImageSpec;
    width: number;
    href?: string;
    paddingBottom?: number;
  },
) {
  builder.addImage(parentId, {
    src: resolve(image.file),
    alt: image.alt,
    width,
    align: "center",
    ...(href !== undefined ? { href } : {}),
    paddingBottom,
  });
}

function addHeader(scope: DraftScope, { background, isDark = false }: { background: string; isDark?: boolean }) {
  const { builder } = scope;
  const headerId = builder.addSection({
    innerBackgroundColor: background,
    paddingTop: 28,
    paddingBottom: 24,
    paddingLeft: 40,
    paddingRight: 40,
  });
  const row = builder.addRow(headerId);
  const logoColumn = builder.addColumn(row, { widthPercent: 50, verticalAlign: "middle" });
  builder.addImage(logoColumn, {
    src: scope.resolve(isDark ? FLOCK_STARTER_IMAGES.logoWhite.file : FLOCK_STARTER_IMAGES.logo.file),
    alt: FLOCK_STARTER_IMAGES.logo.alt,
    width: 96,
    align: "left",
    href: SITE_URL,
    paddingBottom: 0,
  });
  const linkColumn = builder.addColumn(row, { widthPercent: 50, verticalAlign: "middle" });
  const color = isDark ? COLORS.mist : COLORS.muted;
  builder.addText(linkColumn, {
    text: textDoc(
      paragraph([
        run("View in browser", { size: 13, color, href: SITE_URL }),
      ]),
    ),
    textAlign: "right",
    textColor: color,
    paddingBottom: 0,
  });
}

function addEyebrow(builder: DocumentBuilder, { parentId, label, color }: { parentId: string; label: string; color: string }) {
  builder.addText(parentId, {
    text: textDoc(paragraph([run(label.toUpperCase(), { size: 12, isBold: true, color })])),
    textAlign: "center",
    textColor: color,
    paddingBottom: 14,
  });
}

function addFreeNote(builder: DocumentBuilder, { parentId, color }: { parentId: string; color: string }) {
  builder.addText(parentId, {
    text: textDoc(paragraph([run("Free to try. No card needed.", { size: 13, color })], "center")),
    textAlign: "center",
    textColor: color,
    paddingTop: 12,
    paddingBottom: 0,
  });
}

/*
  A centred heading and its lead, as two blocks so the gap between them is
  real padding (rich text paragraphs inside one block sit nearly touching).
*/
function addLead(
  builder: DocumentBuilder,
  {
    parentId,
    level,
    title,
    titleSize,
    titleColor,
    body,
    bodySize = 17,
    bodyColor,
    paddingBottom,
  }: {
    parentId: string;
    level: 1 | 2;
    title: string;
    titleSize: number;
    titleColor: string;
    body: string;
    bodySize?: number;
    bodyColor: string;
    paddingBottom: number;
  },
) {
  builder.addText(parentId, {
    text: textDoc(heading({ level }, [run(title, { size: titleSize, color: titleColor })])),
    textAlign: "center",
    textColor: titleColor,
    paddingBottom: level === 1 ? 16 : 12,
  });
  builder.addText(parentId, {
    text: textDoc(paragraph([run(body, { size: bodySize, color: bodyColor })], "center")),
    textAlign: "center",
    textColor: bodyColor,
    paddingBottom,
  });
}

/*
  A feature row: the shot on one side, the words on the other. `isImageFirst`
  alternates the sides down the email. On a phone the columns stack, image
  first either way would be nicer, but stacking order follows the source,
  so the words-first rows put a heading above their shot, which still reads.
*/
function addFeatureRow(
  scope: DraftScope,
  {
    sectionId,
    image,
    label,
    title,
    body,
    isImageFirst,
    textColors,
  }: {
    sectionId: string;
    image: ImageSpec;
    label: string;
    title: string;
    body: string;
    isImageFirst: boolean;
    textColors: { label: string; heading: string; body: string };
  },
) {
  const { builder } = scope;
  const row = builder.addRow(sectionId);
  function addShot() {
    const column = builder.addColumn(row, { widthPercent: 50, verticalAlign: "middle" });
    addImage(scope, { parentId: column, image, width: 252 });
  }
  function addWords() {
    const column = builder.addColumn(row, { widthPercent: 50, verticalAlign: "middle" });
    builder.addText(column, {
      text: textDoc(
        paragraph([run(label.toUpperCase(), { size: 11, isBold: true, color: textColors.label })]),
        heading({ level: 3 }, [run(title, { size: 21, color: textColors.heading })]),
        paragraph([run(body, { size: 15, color: textColors.body })]),
      ),
      textColor: textColors.body,
      paddingLeft: isImageFirst ? 28 : 0,
      paddingRight: isImageFirst ? 0 : 28,
      paddingBottom: 0,
    });
  }
  if (isImageFirst) {
    addShot();
    addWords();
  } else {
    addWords();
    addShot();
  }
}

function addFooter(scope: DraftScope, { background, ink }: { background: string; ink: string }) {
  const { builder } = scope;
  const footerId = builder.addSection({
    innerBackgroundColor: background,
    paddingTop: 32,
    paddingBottom: 40,
    paddingLeft: 48,
    paddingRight: 48,
  });
  builder.addText(footerId, {
    text: textDoc(
      paragraph(
        [
          run("Flock", { size: 13, isBold: true, color: ink }),
          run("  ·  Email design with a flock of agents", { size: 13, color: ink }),
        ],
        "center",
      ),
      paragraph(
        [
          run("You are getting this because you asked to hear about Flock.", { size: 12, color: ink }),
          lineBreak(),
          run("Unsubscribe", { size: 12, color: ink, href: UNSUBSCRIBE_HREF }),
          run("  ·  ", { size: 12, color: ink }),
          run("flockto.email", { size: 12, color: ink, href: SITE_URL }),
        ],
        "center",
      ),
    ),
    textAlign: "center",
    textColor: ink,
    paddingBottom: 0,
  });
}

/*
  ---------------------------------------------------------------------------
  1. Meet Flock
  ---------------------------------------------------------------------------
*/
function buildMeetFlock(resolve: (file: string) => string): FlockStarterDraft {
  const builder = createDocumentBuilder({ seed: "flock-starter-1", globals: draftGlobals() });
  const scope = { builder, resolve };
  addHeader(scope, { background: COLORS.white });

  const leadId = builder.addSection({
    innerBackgroundColor: COLORS.white,
    paddingTop: 36,
    paddingBottom: 36,
    paddingLeft: 48,
    paddingRight: 48,
  });
  addEyebrow(builder, { parentId: leadId, label: "Introducing Flock", color: COLORS.indigo });
  addLead(builder, {
    parentId: leadId,
    level: 1,
    title: "Your next email, designed in minutes",
    titleSize: 42,
    titleColor: COLORS.ink,
    body: "Describe the email you want and Flock builds it on a canvas in your brand. Then shape it with a click or a sentence.",
    bodySize: 17,
    bodyColor: COLORS.body,
    paddingBottom: 28,
  });
  builder.addButton(leadId, { label: "Try Flock free", href: TRY_URL, align: "center", paddingBottom: 0 });
  addFreeNote(builder, { parentId: leadId, color: COLORS.muted });

  const heroId = builder.addSection({
    innerBackgroundColor: COLORS.white,
    paddingTop: 0,
    paddingBottom: 48,
    paddingLeft: 40,
    paddingRight: 40,
  });
  addImage(scope, { parentId: heroId, image: FLOCK_STARTER_IMAGES.heroCanvas, width: 520, href: TRY_URL });

  const featuresId = builder.addSection({
    innerBackgroundColor: COLORS.lavender,
    paddingTop: 52,
    paddingBottom: 20,
    paddingLeft: 40,
    paddingRight: 40,
  });
  addLead(builder, {
    parentId: featuresId,
    level: 2,
    title: "A real email from the first click",
    titleSize: 28,
    titleColor: COLORS.ink,
    body: "Every new canvas opens on finished drafts, so you edit instead of starting from a blank page.",
    bodySize: 16,
    bodyColor: COLORS.body,
    paddingBottom: 36,
  });
  const textColors = { label: COLORS.indigo, heading: COLORS.ink, body: COLORS.body };
  addFeatureRow(scope, {
    sectionId: featuresId,
    image: FLOCK_STARTER_IMAGES.blocksPanel,
    label: "Blocks",
    title: "Drag in what you need",
    body: "Text, images, buttons and columns snap into place. Every block has its own settings.",
    isImageFirst: true,
    textColors,
  });
  builder.addSpacer(featuresId, { height: 32 });
  addFeatureRow(scope, {
    sectionId: featuresId,
    image: FLOCK_STARTER_IMAGES.textToolbar,
    label: "Inline editing",
    title: "Polish words where they live",
    body: "Select a line and the toolbar is right there for type, color and alignment.",
    isImageFirst: false,
    textColors,
  });
  builder.addSpacer(featuresId, { height: 32 });
  addFeatureRow(scope, {
    sectionId: featuresId,
    image: FLOCK_STARTER_IMAGES.drafts,
    label: "Drafts",
    title: "Try ideas side by side",
    body: "Keep every variation on one canvas and send the one that wins.",
    isImageFirst: true,
    textColors,
  });
  builder.addSpacer(featuresId, { height: 32 });

  const closeId = builder.addSection({
    innerBackgroundColor: COLORS.night,
    paddingTop: 56,
    paddingBottom: 56,
    paddingLeft: 48,
    paddingRight: 48,
  });
  addLead(builder, {
    parentId: closeId,
    level: 2,
    title: "Skip the blank page",
    titleSize: 28,
    titleColor: COLORS.white,
    body: "Free to try. No card and no setup.",
    bodySize: 16,
    bodyColor: COLORS.mist,
    paddingBottom: 28,
  });
  builder.addButton(closeId, {
    label: "Open the studio",
    href: TRY_URL,
    align: "center",
    backgroundColor: COLORS.white,
    textColor: COLORS.ink,
    borderColor: COLORS.white,
    paddingBottom: 0,
  });
  addFooter(scope, { background: COLORS.canvas, ink: COLORS.muted });
  return { name: "Meet Flock", doc: builder.finish() };
}

/*
  ---------------------------------------------------------------------------
  2. Agents on review
  ---------------------------------------------------------------------------
*/
function buildAgentsOnReview(resolve: (file: string) => string): FlockStarterDraft {
  const builder = createDocumentBuilder({
    seed: "flock-starter-2",
    globals: draftGlobals({ emailBackgroundColor: COLORS.night }),
  });
  const scope = { builder, resolve };
  addHeader(scope, { background: COLORS.night, isDark: true });

  const leadId = builder.addSection({
    innerBackgroundColor: COLORS.night,
    paddingTop: 32,
    paddingBottom: 40,
    paddingLeft: 48,
    paddingRight: 48,
  });
  addEyebrow(builder, { parentId: leadId, label: "Flock agents", color: COLORS.lime });
  addLead(builder, {
    parentId: leadId,
    level: 1,
    title: "A second set of eyes on every send",
    titleSize: 40,
    titleColor: COLORS.white,
    body: "Flock agents review your draft while you work. They check tone, catch broken links and suggest fixes you can apply in one click.",
    bodySize: 17,
    bodyColor: COLORS.mist,
    paddingBottom: 32,
  });
  builder.addButton(leadId, {
    label: "Turn on the agents",
    href: TRY_URL,
    align: "center",
    backgroundColor: COLORS.lime,
    textColor: COLORS.ink,
    borderColor: COLORS.lime,
    paddingBottom: 0,
  });
  addFreeNote(builder, { parentId: leadId, color: COLORS.mist });
  builder.addSpacer(leadId, { height: 32 });
  addImage(scope, { parentId: leadId, image: FLOCK_STARTER_IMAGES.heroAgents, width: 504, href: TRY_URL });

  const stepsId = builder.addSection({
    innerBackgroundColor: COLORS.white,
    paddingTop: 52,
    paddingBottom: 24,
    paddingLeft: 40,
    paddingRight: 40,
  });
  addLead(builder, {
    parentId: stepsId,
    level: 2,
    title: "How a review works",
    titleSize: 28,
    titleColor: COLORS.ink,
    body: "Three steps and you stay in charge of every change.",
    bodySize: 16,
    bodyColor: COLORS.body,
    paddingBottom: 32,
  });
  const steps = [
    { number: "1", title: "Ask", body: "Type what you want in chat, like a warmer headline or a shorter intro." },
    { number: "2", title: "Review", body: "Agents read the draft with live cursors and flag what needs a look." },
    { number: "3", title: "Apply", body: "Each fix lands in the suggestions panel. Apply it or let it go." },
  ];
  const stepsRow = builder.addRow(stepsId);
  steps.forEach((step) => {
    const column = builder.addColumn(stepsRow, { widthPercent: 33, verticalAlign: "top" });
    builder.addText(column, {
      text: textDoc(
        paragraph([run(step.number, { size: 28, isBold: true, color: COLORS.indigo })]),
        heading({ level: 3 }, [run(step.title, { size: 18, color: COLORS.ink })]),
        paragraph([run(step.body, { size: 14, color: COLORS.body })]),
      ),
      textColor: COLORS.body,
      paddingLeft: 10,
      paddingRight: 10,
      paddingBottom: 0,
    });
  });

  const showcaseId = builder.addSection({
    innerBackgroundColor: COLORS.white,
    paddingTop: 28,
    paddingBottom: 48,
    paddingLeft: 40,
    paddingRight: 40,
  });
  const textColors = { label: COLORS.indigo, heading: COLORS.ink, body: COLORS.body };
  addFeatureRow(scope, {
    sectionId: showcaseId,
    image: FLOCK_STARTER_IMAGES.chat,
    label: "Chat",
    title: "Say it in plain words",
    body: "Ask for a change the way you would ask a teammate. Flock edits the draft in place.",
    isImageFirst: true,
    textColors,
  });
  builder.addSpacer(showcaseId, { height: 32 });
  addFeatureRow(scope, {
    sectionId: showcaseId,
    image: FLOCK_STARTER_IMAGES.suggestions,
    label: "Suggestions",
    title: "Fixes, not a to-do list",
    body: "Every finding comes with the change ready to go and a note on why it matters.",
    isImageFirst: false,
    textColors,
  });

  const quoteId = builder.addSection({
    innerBackgroundColor: COLORS.lavender,
    paddingTop: 44,
    paddingBottom: 48,
    paddingLeft: 56,
    paddingRight: 56,
  });
  addLead(builder, {
    parentId: quoteId,
    level: 2,
    title: "Like sending with an editor beside you",
    titleSize: 26,
    titleColor: COLORS.ink,
    body: "Pick your agents and they review your next draft.",
    bodySize: 16,
    bodyColor: COLORS.body,
    paddingBottom: 24,
  });
  builder.addButton(quoteId, { label: "Meet the agents", href: TRY_URL, align: "center", paddingBottom: 0 });
  addFooter(scope, { background: COLORS.night, ink: COLORS.mist });
  return { name: "Agents on review", doc: builder.finish() };
}

/*
  ---------------------------------------------------------------------------
  3. Flows
  ---------------------------------------------------------------------------
*/
function buildBrandToInbox(resolve: (file: string) => string): FlockStarterDraft {
  const builder = createDocumentBuilder({
    seed: "flock-starter-3",
    globals: draftGlobals({ emailBackgroundColor: COLORS.lavender, contentBackgroundColor: COLORS.lavender }),
  });
  const scope = { builder, resolve };
  addHeader(scope, { background: COLORS.lavender });

  const leadId = builder.addSection({
    innerBackgroundColor: COLORS.lavender,
    paddingTop: 28,
    paddingBottom: 32,
    paddingLeft: 48,
    paddingRight: 48,
  });
  addEyebrow(builder, { parentId: leadId, label: "Flows", color: COLORS.indigo });
  addLead(builder, {
    parentId: leadId,
    level: 1,
    title: "One brief, every asset",
    titleSize: 40,
    titleColor: COLORS.ink,
    body: "Flows wire your brief and your brand kit into steps that write copy and make images. Press Run flow and it all lands on brand.",
    bodySize: 17,
    bodyColor: COLORS.body,
    paddingBottom: 28,
  });
  builder.addButton(leadId, { label: "Build your first flow", href: FLOWS_URL, align: "center", paddingBottom: 0 });
  addFreeNote(builder, { parentId: leadId, color: COLORS.muted });

  const heroId = builder.addSection({
    innerBackgroundColor: COLORS.lavender,
    paddingTop: 0,
    paddingBottom: 48,
    paddingLeft: 40,
    paddingRight: 40,
  });
  addImage(scope, { parentId: heroId, image: FLOCK_STARTER_IMAGES.heroFlow, width: 520, href: FLOWS_URL });

  const cardsId = builder.addSection({
    innerBackgroundColor: COLORS.white,
    paddingTop: 48,
    paddingBottom: 40,
    paddingLeft: 32,
    paddingRight: 32,
  });
  addLead(builder, {
    parentId: cardsId,
    level: 2,
    title: "Wire it once, run it every send",
    titleSize: 28,
    titleColor: COLORS.ink,
    body: "Each step does one job. Wire them up and Run flow does the rest.",
    bodySize: 16,
    bodyColor: COLORS.body,
    paddingBottom: 32,
  });
  const cards = [
    {
      image: FLOCK_STARTER_IMAGES.flowRecipe,
      title: "Start from a recipe",
      body: "Open a ready-made flow like Hero banner, swap in your brief and press Run flow.",
    },
    {
      image: FLOCK_STARTER_IMAGES.brandNode,
      title: "Your brand, wired in",
      body: "Scan your site once for a brand kit. Wire it into any step and your logo, colors and voice come along.",
    },
  ];
  const cardsRow = builder.addRow(cardsId);
  cards.forEach((card, index) => {
    if (index > 0) {
      builder.addColumn(cardsRow, { widthPercent: 4 });
    }
    const column = builder.addColumn(cardsRow, { widthPercent: 48, verticalAlign: "top" });
    addImage(scope, { parentId: column, image: card.image, width: 256, paddingBottom: 18 });
    builder.addText(column, {
      text: textDoc(
        heading({ level: 3 }, [run(card.title, { size: 19, color: COLORS.ink })]),
        paragraph([run(card.body, { size: 15, color: COLORS.body })]),
      ),
      textColor: COLORS.body,
      paddingBottom: 0,
    });
  });

  const checklistId = builder.addSection({
    innerBackgroundColor: COLORS.indigo,
    paddingTop: 48,
    paddingBottom: 52,
    paddingLeft: 56,
    paddingRight: 56,
  });
  builder.addText(checklistId, {
    text: textDoc(heading({ level: 2 }, [run("From brief to inbox", { size: 28, color: COLORS.white })])),
    textAlign: "center",
    textColor: COLORS.white,
    paddingBottom: 16,
  });
  builder.addText(checklistId, {
    text: textDoc(
      paragraph(
        [
          run("1  ", { size: 16, isBold: true, color: COLORS.lime }),
          run("Open a recipe or start a blank flow", { size: 16, color: COLORS.white }),
          lineBreak(),
          run("2  ", { size: 16, isBold: true, color: COLORS.lime }),
          run("Change the brief and press Run flow", { size: 16, color: COLORS.white }),
          lineBreak(),
          run("3  ", { size: 16, isBold: true, color: COLORS.lime }),
          run("Copy the results into your email", { size: 16, color: COLORS.white }),
        ],
        "center",
      ),
    ),
    textAlign: "center",
    textColor: COLORS.white,
    paddingBottom: 28,
  });
  builder.addButton(checklistId, {
    label: "Try a recipe",
    href: FLOWS_URL,
    align: "center",
    backgroundColor: COLORS.white,
    textColor: COLORS.indigoDeep,
    borderColor: COLORS.white,
    paddingBottom: 0,
  });
  addFooter(scope, { background: COLORS.lavender, ink: COLORS.muted });
  return { name: "Flows", doc: builder.finish() };
}

/*
  The three starter drafts, in canvas order. `assetOrigin` defaults to the
  production site so the images still show outside the app.
*/
export function buildFlockStarterDrafts({
  assetOrigin = FLOCK_STARTER_ASSET_ORIGIN,
}: { assetOrigin?: string } = {}): FlockStarterDraft[] {
  const origin = assetOrigin.replace(/\/+$/, "");
  function resolve(file: string) {
    return `${origin}/flock-demo/${file}`;
  }
  return [buildMeetFlock(resolve), buildAgentsOnReview(resolve), buildBrandToInbox(resolve)];
}
