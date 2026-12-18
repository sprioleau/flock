import { compactHistory } from "@/app/api/chat/compact-history";
import { assembleMarkupPrompt } from "@/app/api/chat/assemble-prompt";
import { AS_WRITTEN_KEY, getMarkupSkillsLoadedByToolCalls, routeMarkupSkills } from "@/app/api/chat/markup-variant";
import { createDraftInputSchema, type EmailDocument } from "@flock/email-sdk";
import type { ReadWebPagePayload } from "@flock/agent";
import { buildMarkupLevel2Context, compileEditScript, translateLevel2Script, type MarkupLevel } from "@flock/markup";
import type { ModelMessage, ToolResultPart } from "ai";
import { getStarbucksHeroLaunch } from "./fixtures";

/*
  One realistic six-request session on the Starbucks "Hero launch" draft.

  Request 1 builds a new draft from a web page (readWebPage, then
  createDraft). Requests 2 to 6 are small edits through the `edit` tool.
  History grows the way the real one does: the assistant turn with its tool
  calls, then the tool result, then the next user message. Tool results are
  shaped like the ones the app writes (use-flock-chat.ts, create-draft-report.ts
  and the analysis wrapper in app/api/chat/tools.ts).

  Every edit script is compiled against the document as it stands by the real
  compileEditScript, and the fixture throws when one fails, so the scripts
  cannot drift from the grammar. The result's changeCount is the real
  operation count.

  Skills are routed by the regex fallback only (routeMarkupSkills). The Clef
  router is a network call, so it has no place in an offline scoreboard.
*/

const PAGE_URL = "https://www.starbucks.com/menu/holiday-favorites";

/*
  About 6,000 characters of page prose, in reading order, like a collector's
  output. The text is a fixture, not a claim about the real page.
*/
const PAGE_PARAGRAPHS: ReadonlyArray<{ kind: "heading" | "paragraph"; text: string }> = [
  { kind: "heading", text: "Holiday favorites are back" },
  { kind: "paragraph", text: "The season starts with a familiar warm cup. Our holiday menu returns today with the handcrafted drinks and bakery treats people wait all year to order, plus a few new ways to share them with someone you like." },
  { kind: "heading", text: "The returning lineup" },
  { kind: "paragraph", text: "Peppermint Mocha, Caramel Brulee Latte, Chestnut Praline Latte and Iced Gingerbread Oatmilk Chai are all available at participating stores and through the app. Each is made to order, so ask for it hot, iced or blended." },
  { kind: "paragraph", text: "Every holiday drink can be made with oatmilk, almondmilk, coconutmilk or soymilk at no extra charge on your first customization this month. Seasonal syrups can also be added to any brewed coffee or cold brew." },
  { kind: "heading", text: "New this year: Sugar Plum Cheese Danish" },
  { kind: "paragraph", text: "A buttery, flaky pastry filled with sweet cream cheese and a spiced plum jam, finished with a sprinkle of sparkling sugar. It pairs well with a Caramel Brulee Latte or a simple Pike Place Roast, and it is baked fresh each morning." },
  { kind: "paragraph", text: "The danish is available while supplies last. Stores receive a limited number each day, so we suggest ordering ahead in the app to reserve yours before the afternoon rush." },
  { kind: "heading", text: "Holiday Blend and Holiday Blend Decaf" },
  { kind: "paragraph", text: "Our Holiday Blend is a medium roast with notes of baking spice and toasted brown sugar, blended from beans grown in Latin America and Asia Pacific. It is sold as whole bean and ground, in 12 ounce bags, and brewed in stores all season." },
  { kind: "paragraph", text: "A decaf version of the same recipe is available for evening cups. Both blends are ethically sourced through our verified farmer support programs and roasted in small batches." },
  { kind: "heading", text: "Reusable red cups" },
  { kind: "paragraph", text: "The reusable red cup returns on November 7. Bring yours to any participating store and get a holiday drink at the reusable price. The cups are made to be used again and again, and every reusable cup sold helps fund local community projects." },
  { kind: "paragraph", text: "This year's designs include a classic red, a frosted white and a limited metallic gold. Pick one up in store, or order a set online with free shipping on orders over 100 dollars." },
  { kind: "heading", text: "Starbucks Rewards members get more" },
  { kind: "paragraph", text: "Members earn double Stars on every holiday drink ordered ahead in the app between November 7 and December 24. Bonus Star days are announced in the app each Thursday, and members can unlock early access to new holiday merchandise before it reaches stores." },
  { kind: "paragraph", text: "Not a member yet? Joining takes about a minute and your first reward arrives after your third purchase. Rewards can be redeemed for a free drink, a free bakery item or a free bag of coffee." },
  { kind: "heading", text: "Gifts that arrive warm" },
  { kind: "paragraph", text: "Send a Starbucks eGift in seconds with a personal message, or choose a gift card in a holiday sleeve at the register. Gift cards never expire and can be reloaded in the app, in store or online." },
  { kind: "paragraph", text: "For bigger gatherings, order a Traveler, a 96 ounce box of freshly brewed coffee with cups, lids, sleeves and all the toppings, ready for pickup at participating stores. Order at least one day ahead for the best selection." },
  { kind: "heading", text: "Holiday hours and finding a store" },
  { kind: "paragraph", text: "Hours vary by location during the holiday season, and some stores close early on December 24 and stay closed on December 25. Use the store locator in the app to check the hours of your closest store before you head out." },
  { kind: "paragraph", text: "Drive thru and mobile order pickup are available at most stores. Delivery is offered through partner apps in select cities, with holiday drinks and bakery items on the delivery menu while supplies last." },
  { kind: "heading", text: "Sourcing and the cup you hold" },
  { kind: "paragraph", text: "Our coffee is ethically sourced and roasted in small batches, and the paper in every cup carries a forest certification. In select markets you can ask for a ceramic mug when you stay, or bring your own tumbler and we will fill it for you." },
  { kind: "paragraph", text: "Stores that take part in our reusable cup program wash and sanitize returned cups on site, and customers who borrow one are asked to return it within a few days. Community stores also donate unsold pastries to local food banks at close." },
  { kind: "heading", text: "Starbucks Reserve holiday tastings" },
  { kind: "paragraph", text: "Reserve Roasteries and select Reserve stores host holiday tastings through December, pairing rare single origin coffees with small plates from the bakery. Seats are limited, and reservations open each Monday in the app for the following two weeks." },
  { kind: "paragraph", text: "A seasonal coffee flight lets you taste three small pours side by side, guided by a coffee master who explains where each bean was grown and how the roast was chosen. Tasting flights are priced per person and include a take home sample." },
  { kind: "heading", text: "Ordering ahead, step by step" },
  { kind: "paragraph", text: "Open the app, choose your store, pick your drinks and customize them, then pay with a card, a gift card or your Stars. You will see an estimated pickup time and get a notification when your order is ready on the handoff counter." },
  { kind: "paragraph", text: "Orders can be scheduled up to a day in advance at stores that offer scheduled ordering. If your plans change, you can edit or cancel an order from the order history screen until the store starts making it." },
  { kind: "heading", text: "Frequently asked questions" },
  { kind: "paragraph", text: "Can I use the reusable cup discount on a mobile order? Yes, choose the reusable cup option when you customize your drink and show your cup at pickup. Do holiday drinks come in every size? Most do, though a few specialty drinks are limited to tall, grande and venti." },
  { kind: "paragraph", text: "Is the Holiday Blend available in single serve pods? Yes, a pod version ships in the same weeks as the whole bean bags. Can I buy the Sugar Plum Cheese Danish frozen to bake at home? Not this year, since the pastry is made to be eaten the day it is baked." },
  { kind: "heading", text: "A note on nutrition and allergens" },
  { kind: "paragraph", text: "Nutrition information for every holiday drink and bakery item is listed on the product pages and in the app. Our stores are not allergen free, and our products may contain or come into contact with milk, soy, wheat, eggs, tree nuts and peanuts." },
  { kind: "paragraph", text: "Prices, participation and availability vary by store. Offers are valid in the United States only. Starbucks Rewards terms apply. Reusable cup pricing applies to the cup size ordered and cannot be combined with other offers." },
];

const PAGE_IMAGE_BASE = "https://flockto.email/demo-brands/starbucks";

function buildReadWebPageResult(): { isFound: true; data: { isOk: true; page: ReadWebPagePayload } } {
  const page: ReadWebPagePayload = {
    title: "Holiday favorites are back",
    sourceName: "Starbucks",
    canonicalUrl: PAGE_URL,
    description: "The holiday menu returns with handcrafted drinks, a new Sugar Plum Cheese Danish and the reusable red cup.",
    blocks: [...PAGE_PARAGRAPHS],
    lists: [
      {
        headingBefore: "The returning lineup",
        items: ["Peppermint Mocha", "Caramel Brulee Latte", "Chestnut Praline Latte", "Iced Gingerbread Oatmilk Chai"],
      },
      {
        headingBefore: "Reusable red cup designs",
        items: ["Classic red", "Frosted white", "Limited metallic gold"],
      },
    ],
    structuredData: [
      {
        "@type": "Article",
        headline: "Holiday favorites are back",
        datePublished: "2026-11-07",
        publisher: { "@type": "Organization", name: "Starbucks", url: "https://www.starbucks.com" },
      },
    ],
    images: [
      { url: `${PAGE_IMAGE_BASE}/hero-holiday-cups.jpg`, role: "lead", alt: "Holiday cups on a wooden table", subject: "holiday cups" },
      { url: `${PAGE_IMAGE_BASE}/product-holiday-treats.jpg`, role: "supporting", alt: "A plate of holiday pastries", subject: "Sugar Plum Cheese Danish" },
      { url: `${PAGE_IMAGE_BASE}/detail-holiday-blend.jpg`, role: "supporting", alt: "A bag of Holiday Blend coffee", subject: "Holiday Blend" },
      { url: `${PAGE_IMAGE_BASE}/logo.svg`, role: "logo", alt: "Starbucks logo" },
    ],
    isTruncated: false,
    pageType: "article",
    confidence: "high",
    sections: [
      { templateId: "header", params: { brandName: "Starbucks" }, sourceBlockIndices: [], rationale: "The brand masthead." },
      {
        templateId: "hero-overlay",
        params: {
          eyebrow: "Holiday favorites",
          headline: "The holiday menu is back",
          body: "Handcrafted drinks, a new Sugar Plum Cheese Danish and the reusable red cup, all season long.",
          imageSrc: `${PAGE_IMAGE_BASE}/hero-holiday-cups.jpg`,
          imageAlt: "Holiday cups on a wooden table",
          ctaLabel: "See the menu",
          ctaHref: PAGE_URL,
        },
        sourceBlockIndices: [0, 1],
        rationale: "The page's opening promise.",
      },
      {
        templateId: "feature-columns",
        params: {
          headline: "The returning lineup",
          features: [
            { title: "Peppermint Mocha", body: "Made to order, hot, iced or blended." },
            { title: "Caramel Brulee Latte", body: "A seasonal classic with a toasted finish." },
            { title: "Chestnut Praline Latte", body: "Warm spice and nutty sweetness." },
          ],
        },
        sourceBlockIndices: [2, 3, 4],
        rationale: "The returning drinks.",
      },
      {
        templateId: "product",
        params: {
          name: "Sugar Plum Cheese Danish",
          description: "A buttery, flaky pastry filled with sweet cream cheese and spiced plum jam. Baked fresh each morning.",
          imageSrc: `${PAGE_IMAGE_BASE}/product-holiday-treats.jpg`,
          imageAlt: "A plate of holiday pastries",
          ctaLabel: "Order ahead",
          ctaHref: PAGE_URL,
        },
        sourceBlockIndices: [5, 6, 7],
        rationale: "The new bakery item.",
      },
      {
        templateId: "cta",
        params: {
          headline: "Members earn double Stars",
          body: "Order ahead in the app between November 7 and December 24.",
          ctaLabel: "Join Starbucks Rewards",
          ctaHref: PAGE_URL,
        },
        sourceBlockIndices: [14, 15],
        rationale: "The rewards offer.",
      },
      { templateId: "footer", params: { companyName: "Starbucks" }, sourceBlockIndices: [], rationale: "The closing footer." },
    ],
    sourceSummary: "A holiday menu announcement: returning drinks, a new danish, Holiday Blend, reusable cups, rewards and gifting.",
    isPlanUsable: true,
  };
  return { isFound: true, data: { isOk: true, page } };
}

const CREATE_DRAFT_INPUT = {
  drafts: [
    {
      name: "Holiday menu",
      sections: [
        { templateId: "header", params: { brandName: "Starbucks" } },
        {
          templateId: "hero-overlay",
          params: {
            eyebrow: "Holiday favorites",
            headline: "The holiday menu is back",
            body: "Handcrafted drinks, a new Sugar Plum Cheese Danish and the reusable red cup, all season long.",
            imageSrc: `${PAGE_IMAGE_BASE}/hero-holiday-cups.jpg`,
            imageAlt: "Holiday cups on a wooden table",
            ctaLabel: "See the menu",
            ctaHref: PAGE_URL,
          },
        },
        {
          templateId: "feature-columns",
          params: {
            headline: "The returning lineup",
            features: [
              { title: "Peppermint Mocha", body: "Made to order, hot, iced or blended." },
              { title: "Caramel Brulee Latte", body: "A seasonal classic with a toasted finish." },
              { title: "Chestnut Praline Latte", body: "Warm spice and nutty sweetness." },
            ],
          },
        },
        {
          templateId: "product",
          params: {
            name: "Sugar Plum Cheese Danish",
            description: "A buttery, flaky pastry filled with sweet cream cheese and spiced plum jam. Baked fresh each morning.",
            imageSrc: `${PAGE_IMAGE_BASE}/product-holiday-treats.jpg`,
            imageAlt: "A plate of holiday pastries",
            ctaLabel: "Order ahead",
            ctaHref: PAGE_URL,
          },
        },
        {
          templateId: "cta",
          params: {
            headline: "Members earn double Stars",
            body: "Order ahead in the app between November 7 and December 24.",
            ctaLabel: "Join Starbucks Rewards",
            ctaHref: PAGE_URL,
          },
        },
        { templateId: "footer", params: { companyName: "Starbucks" } },
      ],
    },
  ],
  theme: "page",
};

const CREATE_DRAFT_RESULT = {
  isCreated: true,
  createdDrafts: [
    {
      name: "Holiday menu",
      plannedSectionCount: 6,
      carriedOverSectionCount: 0,
      templateDefaultSectionCount: 0,
      substitutedSectionCount: 0,
      droppedSectionCount: 0,
    },
  ],
  note: 'Created 1 new draft, named "Holiday menu" in the drafts bar (use these exact names — the drafts bar renames duplicates, so they may not be the names you asked for). The user\'s current draft is untouched. Every section was built from the copy you passed. Tell the user what each new draft says. Do NOT call createDraft again.',
};

interface EditTurn {
  user: string;
  reply: string;
  script: string;
  /*
    The same edit written against the level 2 view (short ids, pad, style
    names, run style lifted onto the text tag). The fixture translates it
    the way the level 2 edit tool does, and throws unless it compiles to
    the same operations as the level 1 script.
  */
  level2Script: string;
}

/*
  Edit scripts target ids that exist in the Starbucks Hero launch draft (see
  its markup): btn_8a7w is the hero button, txt_e2at and txt_fnw9 the hero
  headline and body, sec_womu the Fresh picks section, sec_3mjc the perks
  strip. At level 2 the same blocks are b545, t970, t208, s607 and s792.
*/
const EDIT_TURNS: readonly EditTurn[] = [
  {
    user: "Make the hero button a dark green pill with white text.",
    reply: "Done. The hero button is now a dark green pill with white text.",
    script: "set btn_8a7w backgroundColor=#006241 textColor=#ffffff borderRadius=999",
    level2Script: "set b545 backgroundColor=#006241 textColor=#ffffff borderRadius=999",
  },
  {
    user: "Rewrite the hero text so it sounds cozier. Headline: Your holiday cup is waiting. Body: Warm drinks, fresh bakes and a new Sugar Plum Cheese Danish, all in one stop.",
    reply: "I have rewritten the hero headline and its supporting line.",
    script: [
      "text txt_e2at <h1><span fontSize=52px color=#ffffff>Your holiday cup is waiting.</span></h1>",
      "text txt_fnw9 <p><span fontSize=17px color=#e0ece8>Warm drinks, fresh bakes and a new Sugar Plum Cheese Danish, all in one stop.</span></p>",
    ].join("\n"),
    level2Script: [
      "text t970 <h1>Your holiday cup is waiting.</h1>",
      "text t208 <p>Warm drinks, fresh bakes and a new Sugar Plum Cheese Danish, all in one stop.</p>",
    ].join("\n"),
  },
  {
    user: "Add a short quote section from a customer after the Fresh picks section.",
    reply: "I added a customer quote right after Fresh picks.",
    script:
      'insert after=sec_womu <section id=sec_qt01 innerBackgroundColor=#f2f0eb paddingTop=48 paddingBottom=48 paddingLeft=40 paddingRight=40><text id=txt_qt02 textAlign=center><h2><span fontSize=26px color=#006242>"The Sugar Plum Danish is the first thing I order every December."</span></h2></text><text id=txt_qt03 textAlign=center><p><span fontSize=14px color=#4d4d4d>Maya R., Rewards member since 2019</span></p></text></section>',
    level2Script:
      'insert after=s607 <section id=sec_qt01 innerBackgroundColor=#f2f0eb pad="48 40"><h2 id=txt_qt02 textAlign=center fontSize=26><span color=#006242>"The Sugar Plum Danish is the first thing I order every December."</span></h2><p id=txt_qt03 textAlign=center fontSize=14><span color=#4d4d4d>Maya R., Rewards member since 2019</span></p></section>',
  },
  {
    user: "Move the free shipping strip up so it sits right under the hero.",
    reply: "The perks strip now sits directly under the hero.",
    script: "move sec_3mjc before=sec_womu",
    level2Script: "move s792 before=s607",
  },
  {
    user: "Warm up the theme colors: a cream email background and a deep red for buttons and links.",
    reply: "I switched the email to a cream background with deep red buttons and links.",
    script: "theme emailBackgroundColor=#f6efe3 buttonBackgroundColor=#9b1c1f buttonBorderColor=#9b1c1f linkTextColor=#9b1c1f",
    level2Script: "theme emailBackgroundColor=#f6efe3 buttonBackgroundColor=#9b1c1f buttonBorderColor=#9b1c1f linkTextColor=#9b1c1f",
  },
];

function toolResult({
  toolCallId,
  toolName,
  value,
}: {
  toolCallId: string;
  toolName: string;
  value: unknown;
}): ModelMessage {
  const part: ToolResultPart = {
    type: "tool-result",
    toolCallId,
    toolName,
    output: { type: "json", value: value as never },
  };
  return { role: "tool", content: [part] };
}

export interface ConversationRequest {
  /*
    What the model receives for this request.
  */
  system: string;
  messages: ModelMessage[];
  activeToolNames: string[];
  /*
    The document the request was assembled against.
  */
  doc: EmailDocument;
}

/*
  The six requests, assembled through the same seam the pipeline uses. The
  brand block is the Starbucks kit's, in the system prompt on every request as
  in production.

  At markup level 2 the model sees the level 2 view and writes the level 2
  scripts; history stores each edit call the way the level 2 edit tool
  leaves it (the translated level 1 script plus the script as written), so
  the request is what FLOCK_MARKUP_LEVEL=2 would send.
*/
export function buildConversationRequests({ markupLevel = 1 }: { markupLevel?: MarkupLevel } = {}): ConversationRequest[] {
  const { doc: startDoc, brand } = getStarbucksHeroLaunch();
  const parsedPlan = createDraftInputSchema.safeParse(CREATE_DRAFT_INPUT);
  if (!parsedPlan.success) {
    throw new Error(`Bench conversation: the createDraft plan no longer validates: ${parsedPlan.error.message}`);
  }

  const requests: ConversationRequest[] = [];
  let history: ModelMessage[] = [];
  let doc = startDoc;

  function assemble(userText: string): void {
    history = [...history, { role: "user", content: userText }];
    const toolLoadedSkillNames = getMarkupSkillsLoadedByToolCalls(history);
    const routedSkillNames = routeMarkupSkills(history);
    const prompt = assembleMarkupPrompt({
      convertedMessages: compactHistory(history),
      doc,
      brandContextBlock: brand.brandBlock,
      brandImageStyleBlock: brand.brandImageStyleBlock,
      savedSectionsContext: null,
      htmlImportContextLine: null,
      routedSkillNames,
      toolLoadedSkillNames,
      markupLevel,
    });
    requests.push({
      system: prompt.system,
      messages: prompt.messages,
      activeToolNames: prompt.activeToolNames,
      doc,
    });
  }

  assemble(`Make me a new campaign draft from this page: ${PAGE_URL}`);
  history = [
    ...history,
    {
      role: "assistant",
      content: [
        { type: "text", text: "I will read the page first, then build the draft from what it says." },
        { type: "tool-call", toolCallId: "call_read_1", toolName: "readWebPage", input: { url: PAGE_URL } },
      ],
    },
    toolResult({ toolCallId: "call_read_1", toolName: "readWebPage", value: buildReadWebPageResult() }),
    {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "call_draft_1", toolName: "createDraft", input: parsedPlan.data },
      ],
    },
    toolResult({ toolCallId: "call_draft_1", toolName: "createDraft", value: CREATE_DRAFT_RESULT }),
    {
      role: "assistant",
      content:
        'I created a new draft called "Holiday menu" with six sections: a header, a hero, the returning drinks, the Sugar Plum Cheese Danish, a rewards call to action and a footer. Your current draft is untouched.',
    },
  ];

  EDIT_TURNS.forEach((turn, index) => {
    assemble(turn.user);
    const compiled = compileEditScript({ doc, script: turn.script });
    if (!compiled.isOk) {
      throw new Error(`Bench conversation: edit turn ${index + 2} no longer compiles: ${compiled.error.message}`);
    }
    const input = markupLevel === 2 ? translateLevel2Turn({ doc, turn, index, operations: compiled.operations }) : { script: turn.script };
    doc = compiled.doc;
    const toolCallId = `call_edit_${index + 2}`;
    history = [
      ...history,
      {
        role: "assistant",
        content: [
          { type: "text", text: turn.reply },
          { type: "tool-call", toolCallId, toolName: "edit", input },
        ],
      },
      toolResult({
        toolCallId,
        toolName: "edit",
        value: { status: "applied", changeCount: compiled.operations.length },
      }),
    ];
  });

  return requests;
}

/*
  JSON with object keys sorted, so two operation lists that differ only in
  the order of a mark's attributes compare equal.
*/
function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "object" && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );
}

/*
  What the level 2 edit tool stores for a turn's level 2 script: the level 1
  translation the browser compiles, plus the script as written. Throws when
  the translation is refused or compiles to different operations than the
  turn's level 1 script.
*/
function translateLevel2Turn({
  doc,
  turn,
  index,
  operations,
}: {
  doc: EmailDocument;
  turn: EditTurn;
  index: number;
  operations: unknown;
}): Record<string, string> {
  const translated = translateLevel2Script({ doc, script: turn.level2Script, context: buildMarkupLevel2Context(doc) });
  if (translated.problems.length > 0) {
    throw new Error(`Bench conversation: level 2 edit turn ${index + 2} is refused: ${translated.problems.join(" ")}`);
  }
  const compiled = compileEditScript({ doc, script: translated.script });
  if (!compiled.isOk) {
    throw new Error(`Bench conversation: level 2 edit turn ${index + 2} no longer compiles: ${compiled.error.message}`);
  }
  if (stableStringify(compiled.operations) !== stableStringify(operations)) {
    throw new Error(`Bench conversation: level 2 edit turn ${index + 2} compiles to different operations than level 1.`);
  }
  return translated.script === turn.level2Script
    ? { script: translated.script }
    : { script: translated.script, [AS_WRITTEN_KEY]: turn.level2Script };
}

export const CONVERSATION_PAGE_CHARACTER_COUNT = PAGE_PARAGRAPHS.reduce((sum, block) => sum + block.text.length, 0);
