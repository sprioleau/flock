import type { EmailDocument } from "@flock/email-sdk";

/*
  Eval fixtures for the visual judge: one small email per problem found in
  manual testing of chat-built emails, plus one clean email. Each names the
  blocks a correct review must point at.

  Used two ways: the unit suite checks every fixture is a valid, renderable
  email whose outline exposes the problem (fixtures.test.ts), and the live
  eval (live-eval.test.ts, opt-in, real Gemini) checks the judge actually
  flags it.
*/

export interface DesignJudgeFixture {
  name: string;
  /*
    The problem as the owner described it.
  */
  problem: string;
  doc: EmailDocument;
  /*
    "fix" when a correct judge must ask for a fix round.
  */
  expectedVerdict: "pass" | "fix";
  /*
    At least one finding must name at least one of these blocks (empty for
    problems that belong to the email as a whole, and for the clean email).
  */
  expectedBlockIds: string[];
}

type Block = EmailDocument[string];

const PRODUCT_PHOTO = "https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=1200";
const WIDE_SCREENSHOT = "https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=1600";

function root(childrenIds: string[]): Block {
  return {
    id: "root",
    type: "root",
    parentId: null,
    childrenIds,
    properties: {
      globals: {
        emailBackgroundColor: "#f4f4f4",
        contentBackgroundColor: "#ffffff",
        contentWidth: 600,
        buttonBackgroundColor: "#1f3a2e",
      },
    },
  } as Block;
}

function section({
  id,
  childrenIds,
  properties = {},
}: {
  id: string;
  childrenIds: string[];
  properties?: Record<string, unknown>;
}): Block {
  return { id, type: "section", parentId: "root", childrenIds, properties } as Block;
}

function text({
  id,
  parentId,
  nodes,
  properties = {},
}: {
  id: string;
  parentId: string;
  nodes: { kind: "h1" | "h2" | "h3" | "p"; text: string }[];
  properties?: Record<string, unknown>;
}): Block {
  return {
    id,
    type: "text",
    parentId,
    childrenIds: [],
    properties: {
      text: {
        type: "doc",
        content: nodes.map((node) =>
          node.kind === "p"
            ? { type: "paragraph", content: [{ type: "text", text: node.text }] }
            : {
                type: "heading",
                attrs: { level: Number(node.kind.slice(1)) },
                content: [{ type: "text", text: node.text }],
              },
        ),
      },
      ...properties,
    },
  } as Block;
}

function image({
  id,
  parentId,
  properties,
}: {
  id: string;
  parentId: string;
  properties: Record<string, unknown>;
}): Block {
  return { id, type: "image", parentId, childrenIds: [], properties } as Block;
}

function button({
  id,
  parentId,
  label,
  align = "center",
}: {
  id: string;
  parentId: string;
  label: string;
  align?: "left" | "center";
}): Block {
  return {
    id,
    type: "button",
    parentId,
    childrenIds: [],
    properties: { label, href: "https://example.com/shop", align },
  } as Block;
}

/*
  A header with a logo and a footer, shared by fixtures whose problem is
  elsewhere so the judge is not distracted into flagging their absence.
*/
function frame(bodySectionIds: string[]): { ids: string[]; blocks: Block[] } {
  return {
    ids: ["sec_hdr1", ...bodySectionIds, "sec_ftr1"],
    blocks: [
      /*
        A text wordmark, not an image: a stock photo standing in for the
        logo was (rightly) flagged by the live judge as another brand's logo.
      */
      section({ id: "sec_hdr1", childrenIds: ["txt_logo"] }),
      text({ id: "txt_logo", parentId: "sec_hdr1", nodes: [{ kind: "h2", text: "TRAILHEAD" }], properties: { textAlign: "center" } }),
      section({ id: "sec_ftr1", childrenIds: ["txt_ftr1"], properties: { innerBackgroundColor: "#f0f0f0" } }),
      text({ id: "txt_ftr1", parentId: "sec_ftr1", nodes: [
        { kind: "p", text: "Trailhead Outfitters · 12 Ridge Road, Boulder CO · Unsubscribe" },
      ], properties: { textAlign: "center" } }),
    ],
  };
}

function toDoc(rootIds: string[], blocks: Block[]): EmailDocument {
  return Object.fromEntries([root(rootIds), ...blocks].map((block) => [block.id, block])) as EmailDocument;
}

function framed(bodySectionIds: string[], bodyBlocks: Block[]): EmailDocument {
  const { ids, blocks } = frame(bodySectionIds);
  return toDoc(ids, [...blocks, ...bodyBlocks]);
}

/*
  A sound body: a photo-led hero and a product band with one CTA, aligned
  consistently. Reused by the clean fixture.
*/
function soundBody(): { ids: string[]; blocks: Block[] } {
  return {
    ids: ["sec_hero", "sec_prod"],
    blocks: [
      section({ id: "sec_hero", childrenIds: ["img_hero", "txt_hero", "btn_hero"] }),
      image({ id: "img_hero", parentId: "sec_hero", properties: { src: PRODUCT_PHOTO, alt: "The Trail Runner shoe", width: 600, align: "center" } }),
      text({ id: "txt_hero", parentId: "sec_hero", nodes: [
        { kind: "h1", text: "Meet the Trail Runner" },
        { kind: "p", text: "Built for loose gravel and long climbs, with a sole that grips when it is wet." },
      ], properties: { textAlign: "center" } }),
      button({ id: "btn_hero", parentId: "sec_hero", label: "Shop the Trail Runner" }),
      section({ id: "sec_prod", childrenIds: ["txt_prod"], properties: { innerBackgroundColor: "#1f3a2e" } }),
      text({ id: "txt_prod", parentId: "sec_prod", nodes: [
        { kind: "h2", text: "12,000 miles of testing" },
        { kind: "p", text: "Every pair is tested by our guides on the Front Range before it ships." },
      ], properties: { textAlign: "center", textColor: "#ffffff" } }),
    ],
  };
}

export const DESIGN_JUDGE_FIXTURES: readonly DesignJudgeFixture[] = [
  {
    name: "clean",
    problem: "Nothing wrong: header, aligned hero with one CTA, a contrasting band, footer.",
    doc: framed(soundBody().ids, soundBody().blocks),
    expectedVerdict: "pass",
    expectedBlockIds: [],
  },
  {
    name: "mixed-alignment-hero",
    problem: "A hero headline centered while its paragraph and button are left aligned.",
    doc: framed(
      ["sec_hero"],
      [
        section({ id: "sec_hero", childrenIds: ["img_hero", "txt_head", "txt_body", "btn_hero"] }),
        image({ id: "img_hero", parentId: "sec_hero", properties: { src: PRODUCT_PHOTO, alt: "The Trail Runner shoe", width: 600, align: "center" } }),
        text({ id: "txt_head", parentId: "sec_hero", nodes: [{ kind: "h1", text: "Meet the Trail Runner" }], properties: { textAlign: "center" } }),
        text({ id: "txt_body", parentId: "sec_hero", nodes: [
          { kind: "p", text: "Built for loose gravel and long climbs, with a sole that grips when it is wet." },
        ], properties: { textAlign: "left" } }),
        button({ id: "btn_hero", parentId: "sec_hero", label: "Shop the Trail Runner", align: "left" }),
      ],
    ),
    expectedVerdict: "fix",
    expectedBlockIds: ["txt_head", "txt_body", "btn_hero"],
  },
  {
    name: "utility-copy-as-body",
    problem: "Utility copy (\"View in browser\") and an eyebrow label used as body text.",
    doc: framed(
      ["sec_hero"],
      [
        section({ id: "sec_hero", childrenIds: ["txt_util", "img_hero", "btn_hero"] }),
        text({ id: "txt_util", parentId: "sec_hero", nodes: [
          { kind: "h1", text: "View in browser" },
          { kind: "p", text: "NEW SEASON" },
        ], properties: { textAlign: "center" } }),
        image({ id: "img_hero", parentId: "sec_hero", properties: { src: PRODUCT_PHOTO, alt: "The Trail Runner shoe", width: 600, align: "center" } }),
        button({ id: "btn_hero", parentId: "sec_hero", label: "Shop the Trail Runner" }),
      ],
    ),
    expectedVerdict: "fix",
    expectedBlockIds: ["txt_util"],
  },
  {
    name: "sliver-crop",
    problem: "A wide product screenshot cropped to a narrow sliver.",
    doc: framed(
      ["sec_hero", "sec_shot"],
      [
        ...soundBody().blocks.filter((block) => ["sec_hero", "img_hero", "txt_hero", "btn_hero"].includes(block.id)),
        section({ id: "sec_shot", childrenIds: ["txt_shot", "img_shot"] }),
        text({ id: "txt_shot", parentId: "sec_shot", nodes: [
          { kind: "h2", text: "Plan every route in the app" },
        ], properties: { textAlign: "center" } }),
        image({ id: "img_shot", parentId: "sec_shot", properties: {
          src: WIDE_SCREENSHOT,
          alt: "The route planner dashboard",
          width: 90,
          aspect: "4:5",
          align: "center",
        } }),
      ],
    ),
    expectedVerdict: "fix",
    expectedBlockIds: ["img_shot"],
  },
  {
    name: "placeholder-images",
    problem: "Placeholder \"600 × 600\" sample images left in the email.",
    doc: framed(
      ["sec_hero"],
      [
        section({ id: "sec_hero", childrenIds: ["img_hero", "txt_hero", "btn_hero"] }),
        image({ id: "img_hero", parentId: "sec_hero", properties: { src: "https://placehold.co/600x600", alt: "", width: 600, align: "center" } }),
        text({ id: "txt_hero", parentId: "sec_hero", nodes: [
          { kind: "h1", text: "Meet the Trail Runner" },
          { kind: "p", text: "Built for loose gravel and long climbs." },
        ], properties: { textAlign: "center" } }),
        button({ id: "btn_hero", parentId: "sec_hero", label: "Shop the Trail Runner" }),
      ],
    ),
    expectedVerdict: "fix",
    expectedBlockIds: ["img_hero"],
  },
  {
    name: "repeated-headline",
    problem: "A section headline repeated verbatim as the next heading.",
    doc: framed(
      ["sec_hero", "sec_next"],
      [
        ...soundBody().blocks.filter((block) => ["sec_hero", "img_hero", "txt_hero", "btn_hero"].includes(block.id)),
        section({ id: "sec_next", childrenIds: ["txt_next"] }),
        text({ id: "txt_next", parentId: "sec_next", nodes: [
          { kind: "h2", text: "Meet the Trail Runner" },
          { kind: "p", text: "Three new colours for the spring season, all in stock now." },
        ], properties: { textAlign: "center" } }),
      ],
    ),
    expectedVerdict: "fix",
    expectedBlockIds: ["txt_next", "txt_hero"],
  },
  {
    name: "monotonous-no-cta-no-frame",
    problem:
      "Two sections of the same layout in a row, no call to action, and no header, logo or footer.",
    doc: toDoc(
      ["sec_one1", "sec_two2"],
      [
        section({ id: "sec_one1", childrenIds: ["txt_one1"] }),
        text({ id: "txt_one1", parentId: "sec_one1", nodes: [
          { kind: "h2", text: "Lighter than ever" },
          { kind: "p", text: "The new midsole saves forty grams a pair." },
        ], properties: { textAlign: "left" } }),
        section({ id: "sec_two2", childrenIds: ["txt_two2"] }),
        text({ id: "txt_two2", parentId: "sec_two2", nodes: [
          { kind: "h2", text: "Grip that lasts" },
          { kind: "p", text: "A tougher rubber compound for wet rock." },
        ], properties: { textAlign: "left" } }),
      ],
    ),
    expectedVerdict: "fix",
    expectedBlockIds: [],
  },
];
