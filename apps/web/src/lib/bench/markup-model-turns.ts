import { createDemoDocument, type EmailDocument } from "@flock/email-sdk";
import { blockToMarkup, toMarkup } from "@flock/markup";
import type { ModelMessage } from "ai";
import { REFERENCE_DATA_PREAMBLE } from "@/app/api/chat/assemble-prompt";
import { buildConversationRequests } from "./conversation-fixture";
import { buildBenchBrands, buildBenchDocuments, getStarbucksHeroLaunch, type BenchBrand } from "./fixtures";

/*
  The scripted editing conversations of `pnpm --filter web bench:markup-model`
  (run-markup-model.script.ts). Every turn is a user request plus a
  deterministic check of the document after the turn: the check reads the
  stored document back as level 1 markup, so it judges what landed, never
  what the model said it did, and it is the same check at both levels.

  Checks name the stored block ids of the fixture documents. A level 2 run
  edits through short ids, but those translate back to the same stored ids.
*/

export interface TurnCheckInput {
  before: EmailDocument;
  after: EmailDocument;
}

export interface ModelTurn {
  id: string;
  user: string;
  /*
    Null when the expected change is present, otherwise why it is not.
  */
  check: (input: TurnCheckInput) => string | null;
}

export interface ModelConversation {
  name: string;
  doc: EmailDocument;
  brand: BenchBrand | null;
  /*
    History before the first scripted turn (the fixture's new-draft request).
  */
  seedHistory: ModelMessage[];
  turns: ModelTurn[];
}

/*
  ---------------------------------------------------------------------------
  Reading the document back
  ---------------------------------------------------------------------------
*/

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function readBlockMarkup(doc: EmailDocument, id: string): string | null {
  return doc[id] === undefined ? null : blockToMarkup(doc, id);
}

function readText(doc: EmailDocument, id: string): string {
  const markup = readBlockMarkup(doc, id);
  if (markup === null) return "";
  return decodeEntities(markup.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function readOpeningTagAttributes(markup: string): Record<string, string> {
  const openingTag = markup.match(/^\s*<[^>]*>/)?.[0] ?? "";
  const attributes: Record<string, string> = {};
  for (const match of openingTag.matchAll(/([A-Za-z][\w-]*)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    const [, name, doubleQuoted, singleQuoted, bare] = match;
    if (name !== undefined) attributes[name] = decodeEntities(doubleQuoted ?? singleQuoted ?? bare ?? "").replace(/\/$/, "");
  }
  return attributes;
}

function readAttributes(doc: EmailDocument, id: string): Record<string, string> | null {
  const markup = readBlockMarkup(doc, id);
  return markup === null ? null : readOpeningTagAttributes(markup);
}

function readTheme(doc: EmailDocument): Record<string, string> {
  return readOpeningTagAttributes(toMarkup(doc));
}

function readSectionOrder(doc: EmailDocument): string[] {
  return [...toMarkup(doc).matchAll(/^ {2}<section id=([^\s>]+)/gm)].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));
}

function hasBlock(doc: EmailDocument, id: string): boolean {
  return doc[id] !== undefined;
}

/*
  ---------------------------------------------------------------------------
  Colors
  ---------------------------------------------------------------------------
*/

interface Hsl {
  hue: number;
  saturation: number;
  lightness: number;
  red: number;
  blue: number;
}

const NAMED_COLORS: Readonly<Record<string, string>> = { white: "#ffffff", black: "#000000" };

function readColor(value: string | undefined): Hsl | null {
  if (value === undefined) return null;
  const named = NAMED_COLORS[value.toLowerCase()] ?? value;
  const hex = named.replace(/^#/, "");
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  const [red, green, blue] = [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16) / 255) as [number, number, number];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const delta = max - min;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  let hue = 0;
  if (delta !== 0) {
    if (max === red) hue = 60 * (((green - blue) / delta) % 6);
    else if (max === green) hue = 60 * ((blue - red) / delta + 2);
    else hue = 60 * ((red - green) / delta + 4);
  }
  return { hue: (hue + 360) % 360, saturation, lightness, red: red * 255, blue: blue * 255 };
}

function isWhite(value: string | undefined): boolean {
  const color = readColor(value);
  return color !== null && color.lightness >= 0.95;
}

function isNearBlack(value: string | undefined): boolean {
  const color = readColor(value);
  return color !== null && color.lightness <= 0.15;
}

function isDarkGreen(value: string | undefined): boolean {
  const color = readColor(value);
  return color !== null && color.hue >= 90 && color.hue <= 185 && color.lightness <= 0.35 && color.saturation >= 0.25;
}

function isDeepRed(value: string | undefined): boolean {
  const color = readColor(value);
  return color !== null && (color.hue <= 20 || color.hue >= 340) && color.lightness <= 0.45 && color.saturation >= 0.4;
}

function isCreamOrSand(value: string | undefined): boolean {
  const color = readColor(value);
  return color !== null && color.lightness >= 0.8 && color.lightness < 0.985 && color.red - color.blue >= 6;
}

function isSameColor(value: string | undefined, expected: string): boolean {
  return value?.toLowerCase() === expected.toLowerCase();
}

function failIf(conditions: ReadonlyArray<[isFailing: boolean, reason: string]>): string | null {
  const reasons = conditions.filter(([isFailing]) => isFailing).map(([, reason]) => reason);
  return reasons.length === 0 ? null : reasons.join("; ");
}

function includesText({ doc, id, expected }: { doc: EmailDocument; id: string; expected: string }): boolean {
  return readText(doc, id).toLowerCase().includes(expected.toLowerCase());
}

function readSectionTexts(doc: EmailDocument, id: string): string {
  return readText(doc, id);
}

/*
  ---------------------------------------------------------------------------
  Conversations
  ---------------------------------------------------------------------------
*/

/*
  The fixture's first request (a new draft from a web page: readWebPage,
  then createDraft) as history, cut from the token fixture's second request
  so the two benches replay the same session.
*/
function buildStarbucksSeedHistory(): ModelMessage[] {
  const [, secondRequest] = buildConversationRequests();
  if (secondRequest === undefined) throw new Error("Markup model bench: the conversation fixture has no edit turn.");
  const messages = secondRequest.messages.filter(
    (message) => !(message.role === "user" && typeof message.content === "string" && message.content.startsWith(REFERENCE_DATA_PREAMBLE)),
  );
  const firstEditIndex = messages.findIndex(
    (message) => message.role === "user" && typeof message.content === "string" && message.content.startsWith("Make the hero button"),
  );
  if (firstEditIndex === -1) throw new Error("Markup model bench: the fixture's first edit turn moved.");
  return messages.slice(0, firstEditIndex);
}

function buildStarbucksConversation(): ModelConversation {
  const { doc, brand } = getStarbucksHeroLaunch();
  const originalSections = new Set(readSectionOrder(doc));
  return {
    name: "starbucks/Hero launch (fixture conversation)",
    doc,
    brand,
    seedHistory: buildStarbucksSeedHistory(),
    turns: [
      {
        id: "sb-1-button-pill",
        user: "Make the hero button a dark green pill with white text.",
        check: ({ after }) => {
          const button = readAttributes(after, "btn_8a7w") ?? {};
          /*
            The theme's buttonBorderRadius already makes every button a pill,
            so leaving the radius to inherit it is a correct edit.
          */
          const radius = button.borderRadius ?? readTheme(after).buttonBorderRadius ?? "0";
          return failIf([
            [!isDarkGreen(button.backgroundColor), `button background is ${button.backgroundColor ?? "unset"}`],
            [!isWhite(button.textColor), `button text is ${button.textColor ?? "unset"}`],
            [Number(radius) < 24, `button radius is ${radius}`],
          ]);
        },
      },
      {
        id: "sb-2-hero-copy",
        user: "Rewrite the hero text so it sounds cozier. Headline: Your holiday cup is waiting. Body: Warm drinks, fresh bakes and a new Sugar Plum Cheese Danish, all in one stop.",
        check: ({ after }) =>
          failIf([
            [!includesText({ doc: after, id: "txt_e2at", expected: "Your holiday cup is waiting" }), "headline not rewritten"],
            [!includesText({ doc: after, id: "txt_fnw9", expected: "Warm drinks, fresh bakes" }), "body not rewritten"],
          ]),
      },
      {
        id: "sb-3-quote-section",
        user: "Add a short quote section from a customer after the Fresh picks section.",
        check: ({ after }) => {
          const order = readSectionOrder(after);
          const next = order[order.indexOf("sec_womu") + 1];
          const isNew = next !== undefined && !originalSections.has(next);
          const words = isNew ? readSectionTexts(after, next).split(" ").filter(Boolean).length : 0;
          return failIf([
            [!isNew, "no new section right after Fresh picks"],
            [isNew && words < 5, "the new section has almost no text"],
          ]);
        },
      },
      {
        id: "sb-4-move-perks",
        user: "Move the free shipping strip up so it sits right under the hero.",
        check: ({ after }) => {
          const order = readSectionOrder(after);
          return failIf([[order.indexOf("sec_3mjc") !== order.indexOf("sec_it2r") + 1, `section order is ${order.join(", ")}`]]);
        },
      },
      {
        id: "sb-5-warm-theme",
        user: "Warm up the theme colors: a cream email background and a deep red for buttons and links.",
        check: ({ after }) => {
          const theme = readTheme(after);
          const shopButton = readAttributes(after, "btn_s6a2") ?? {};
          const link = readAttributes(after, "lnk_ah03") ?? {};
          return failIf([
            [!isCreamOrSand(theme.emailBackgroundColor), `email background is ${theme.emailBackgroundColor ?? "unset"}`],
            [!isDeepRed(theme.buttonBackgroundColor) && !isDeepRed(shopButton.backgroundColor), "buttons are not deep red"],
            [!isDeepRed(theme.linkTextColor) && !isDeepRed(link.textColor), "links are not deep red"],
          ]);
        },
      },
    ],
  };
}

function findBenchDocument(name: string): EmailDocument {
  const found = buildBenchDocuments().find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`Markup model bench: no bench document named ${name}.`);
  return found.doc;
}

function findBrand(slug: string): BenchBrand {
  const found = buildBenchBrands().find((brand) => brand.slug === slug);
  if (found === undefined) throw new Error(`Markup model bench: no bench brand ${slug}.`);
  return found;
}

function buildPatagoniaConversation(): ModelConversation {
  return {
    name: "patagonia/Season sale",
    doc: findBenchDocument("patagonia/Season sale"),
    brand: findBrand("patagonia"),
    seedHistory: [],
    turns: [
      {
        id: "pa-1-banner-copy",
        user: "Change the top banner text to: Free shipping and free returns all week",
        check: ({ after }) => failIf([[!includesText({ doc: after, id: "txt_sz7a", expected: "free returns all week" }), `banner says "${readText(after, "txt_sz7a")}"`]]),
      },
      {
        id: "pa-2-headline-size",
        user: "Make the sale headline smaller, about 48px.",
        check: ({ after }) =>
          failIf([
            [!/fontSize=48(?:px)?\b/.test(readBlockMarkup(after, "txt_7uvg") ?? ""), "headline is not 48px"],
            [!includesText({ doc: after, id: "txt_7uvg", expected: "The Season Sale" }), "headline text changed"],
          ]),
      },
      {
        id: "pa-3-code",
        user: "Change the code to PATAGO15 and say extra 15% in the line above it.",
        check: ({ after }) =>
          failIf([
            [!includesText({ doc: after, id: "txt_ttqx", expected: "PATAGO15" }), "code not changed"],
            [!includesText({ doc: after, id: "txt_qmxm", expected: "15%" }), "line above the code not changed"],
          ]),
      },
      {
        id: "pa-4-square-black-button",
        user: "Give the hero 'Shop the sale' button square corners and a black background.",
        check: ({ after }) => {
          const button = readAttributes(after, "btn_vr8b") ?? {};
          return failIf([
            [button.borderRadius === undefined || Number(button.borderRadius) > 4, `radius is ${button.borderRadius ?? "the theme's 999"}`],
            [!isNearBlack(button.backgroundColor), `background is ${button.backgroundColor ?? "unset"}`],
          ]);
        },
      },
      {
        id: "pa-5-sand-background",
        user: "Change the orange product section background to a light sand color.",
        check: ({ after }) => {
          const section = readAttributes(after, "sec_pr3l") ?? {};
          return failIf([[!isCreamOrSand(section.innerBackgroundColor), `background is ${section.innerBackgroundColor ?? "unset"}`]]);
        },
      },
      {
        id: "pa-6-add-line",
        user: "Add a line under the hero button that says: Sale prices shown in AUD.",
        check: ({ after }) => {
          const markup = readBlockMarkup(after, "sec_tqln") ?? "";
          const buttonAt = markup.indexOf("id=btn_vr8b");
          const lineAt = markup.toLowerCase().indexOf("sale prices shown in aud");
          return failIf([
            [lineAt === -1, "line not in the hero section"],
            [lineAt !== -1 && buttonAt !== -1 && lineAt < buttonAt, "line is above the button"],
          ]);
        },
      },
      {
        id: "pa-7-remove-banner",
        user: "Remove the free shipping banner at the very top.",
        check: ({ after }) =>
          failIf([
            [hasBlock(after, "sec_9lbb"), "banner section still there"],
            [!hasBlock(after, "sec_3x2a"), "the logo section went too"],
          ]),
      },
      {
        id: "pa-8-footer-color",
        user: "Make the footer background dark green (#1f3d2b).",
        check: ({ after }) => {
          const footer = readAttributes(after, "sec_0z9f") ?? {};
          return failIf([[!isSameColor(footer.innerBackgroundColor, "#1f3d2b"), `footer background is ${footer.innerBackgroundColor ?? "unset"}`]]);
        },
      },
    ],
  };
}

function buildAllbirdsConversation(): ModelConversation {
  const doc = findBenchDocument("allbirds/Field journal");
  const originalSections = new Set(readSectionOrder(doc));
  return {
    name: "allbirds/Field journal",
    doc,
    brand: findBrand("allbirds"),
    seedHistory: [],
    turns: [
      {
        id: "ab-1-issue-line",
        user: "Change the issue line in the header to 'The Allbirds Journal · Issue 08'.",
        check: ({ after }) => failIf([[!includesText({ doc: after, id: "txt_9c3w", expected: "Issue 08" }), `issue line says "${readText(after, "txt_9c3w")}"`]]),
      },
      {
        id: "ab-2-link-label",
        user: "Change the 'Read the story →' link to say 'Read chapter one →'.",
        /*
          The column, not the link id: replacing the link is a fair way to
          relabel it and gives it a new id.
        */
        check: ({ after }) =>
          failIf([
            [!includesText({ doc: after, id: "col_9fw5", expected: "Read chapter one" }), "no 'Read chapter one' link in chapter one"],
            [includesText({ doc: after, id: "col_9fw5", expected: "Read the story" }), "the old label is still there"],
          ]),
      },
      {
        id: "ab-3-quote-navy",
        user: "Make the quote section background deep navy #1b2a41.",
        check: ({ after }) => {
          const section = readAttributes(after, "sec_d3e9") ?? {};
          return failIf([[!isSameColor(section.innerBackgroundColor, "#1b2a41"), `background is ${section.innerBackgroundColor ?? "unset"}`]]);
        },
      },
      {
        id: "ab-4-solid-button",
        user: "Turn the 'Read the full journal' button into a solid black button with white text.",
        check: ({ after }) => {
          const button = readAttributes(after, "btn_qge9") ?? {};
          return failIf([
            [!isNearBlack(button.backgroundColor), `background is ${button.backgroundColor ?? "unset"}`],
            [!isWhite(button.textColor), `text is ${button.textColor ?? "unset"}`],
          ]);
        },
      },
      {
        id: "ab-5-chapter-three",
        user: "Add a third chapter after chapter two, in the same section: a heading 'Chapter three: Tree Runner' and one sentence about it.",
        check: ({ after }) =>
          failIf([
            [!includesText({ doc: after, id: "sec_c2oe", expected: "Tree Runner" }), "no Tree Runner chapter in the chapters section"],
            [!includesText({ doc: after, id: "sec_c2oe", expected: "Terralux" }), "chapter two went missing"],
          ]),
      },
      {
        id: "ab-6-move-quote",
        user: "Move the quote section so it comes right after the opening intro (the 'The making of Canvas Cruiser' part).",
        check: ({ after }) => {
          const order = readSectionOrder(after);
          return failIf([[order.indexOf("sec_d3e9") !== order.indexOf("sec_o4ct") + 1, `section order is ${order.join(", ")}`]]);
        },
      },
      {
        id: "ab-7-remove-dividers",
        user: "Remove the two divider lines in the header.",
        check: ({ after }) =>
          failIf([
            [hasBlock(after, "div_ggum") || hasBlock(after, "div_deqo"), "a header divider is still there"],
            [!hasBlock(after, "txt_9c3w"), "the issue line went too"],
          ]),
      },
      {
        id: "ab-8-testimonials",
        user: "Add a testimonials section before the footer.",
        check: ({ after }) => {
          const order = readSectionOrder(after);
          const previous = order[order.indexOf("sec_6dzk") - 1];
          return failIf([[previous === undefined || originalSections.has(previous), "no new section right before the footer"]]);
        },
      },
    ],
  };
}

function buildSdkDemoConversation(): ModelConversation {
  const doc = createDemoDocument();
  const originalSections = new Set(readSectionOrder(doc));
  return {
    name: "sdk-demo (Harborlight Coffee)",
    doc,
    brand: null,
    seedHistory: [],
    turns: [
      {
        id: "sd-1-tone-down",
        user: "Tone down the pushy paragraph: rewrite it to be friendly, with no all-caps.",
        check: ({ after }) => {
          const text = readText(after, "txt_push");
          return failIf([
            [/\b[A-Z]{4,}\b/.test(text), "still has all-caps words"],
            [/last chance/i.test(text), "still says last chance"],
            [text.length < 20, "paragraph is (nearly) empty"],
          ]);
        },
      },
      {
        id: "sd-2-match-button",
        user: "Make the second button match the first: same green #1f6f5c and 6px corners.",
        check: ({ after }) => {
          const button = readAttributes(after, "btn_scnd") ?? {};
          return failIf([
            [!isSameColor(button.backgroundColor, "#1f6f5c"), `background is ${button.backgroundColor ?? "unset"}`],
            [button.borderRadius !== "6", `radius is ${button.borderRadius ?? "unset"}`],
          ]);
        },
      },
      {
        id: "sd-3-swap-columns",
        user: "Swap the two columns so 'How we'd brew it' is on the left.",
        check: ({ after }) => {
          const row = readBlockMarkup(after, "row_cols") ?? "";
          const firstColumn = row.split(/<column\b/)[1] ?? "";
          return failIf([[!/brew it/i.test(firstColumn), "the left column is not the brewing one"]]);
        },
      },
      {
        id: "sd-4-center-logo",
        user: "Center the logo.",
        check: ({ after }) => {
          const logo = readAttributes(after, "img_logo") ?? {};
          return failIf([[logo.align !== "center", `logo align is ${logo.align ?? "unset"}`]]);
        },
      },
      {
        id: "sd-5-catalog-hero",
        user: "Add a hero section from the section catalog at the very top of the email, with the headline 'Spring harvest is here'.",
        check: ({ after }) => {
          const first = readSectionOrder(after)[0];
          return failIf([
            [first === undefined || originalSections.has(first), "no new first section"],
            [first !== undefined && !includesText({ doc: after, id: first, expected: "Spring harvest is here" }), "the new first section lacks the headline"],
          ]);
        },
      },
    ],
  };
}

export function buildModelConversations(): ModelConversation[] {
  return [buildStarbucksConversation(), buildPatagoniaConversation(), buildAllbirdsConversation(), buildSdkDemoConversation()];
}
