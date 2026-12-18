import { DEMO_BRAND_ASSET_ORIGIN, DEMO_BRANDS, buildDemoBrandDrafts } from "@/lib/demo-brands";
import {
  applyOperations,
  createEmptyDocument,
  getSectionTemplate,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import type { BenchDocument } from "../fixtures";

/*
  Quality-only bench fixtures for the 2026-12-15 Email Love audit set
  (hero-inset, hero-type, circle-list, steps, link-index, then
  image-mosaic-flip, numbered-grid, stats-grid and deadline-cards). Each is a whole
  email composed from catalog templates on the Starbucks demo theme with
  the demo brand's real photos, so the judge sees the new sections the way a
  reader would: inside an email, not alone.

  Kept out of buildBenchDocuments on purpose: those documents also feed the
  token scoreboard's mean markup document, and adding emails there would
  move a token budget for a reason that has nothing to do with the prompt.
*/

interface PlannedSection {
  templateId: string;
  params: Record<string, unknown>;
}

const STARBUCKS = "starbucks";
const SHOP_URL = "https://www.starbucks.com/menu";

function photo(fileName: string): string {
  return `${DEMO_BRAND_ASSET_ORIGIN}/demo-brands/starbucks/${fileName}`;
}

function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function composeEmail({ seed, sections }: { seed: number; sections: PlannedSection[] }): EmailDocument {
  const brand = DEMO_BRANDS.find((candidate) => candidate.slug === STARBUCKS);
  const themed = brand === undefined ? undefined : buildDemoBrandDrafts(brand)[0]?.doc.root;
  const globals = themed?.type === "root" ? themed.properties.globals : undefined;
  const random = createSeededRandom(seed);
  const operations: Operation[] = [
    ...(globals === undefined ? [] : [{ name: "applyTheme" as const, globals }]),
    ...sections.map((planned, index): Operation => {
      const template = getSectionTemplate(planned.templateId);
      if (template === undefined) {
        throw new Error(`Section variety fixtures: unknown template "${planned.templateId}".`);
      }
      const built = template.build({ params: template.paramsSchema.parse(planned.params), random });
      return { name: "addSection", section: built.section, children: built.children, index };
    }),
  ];
  const result = applyOperations(createEmptyDocument(), operations);
  if (!result.isOk) {
    throw new Error(`Section variety fixtures: operation ${result.failedOperationIndex} failed.`);
  }
  return result.doc;
}

const header: PlannedSection = {
  templateId: "header",
  params: {
    brandName: "Starbucks",
    imageSrc: photo("logo.svg"),
    navLinks: [
      { label: "Menu", href: SHOP_URL },
      { label: "Rewards", href: "https://www.starbucks.com/rewards" },
    ],
  },
};

const footer: PlannedSection = {
  templateId: "footer",
  params: {
    companyName: "Starbucks Coffee Company",
    address: "2401 Utah Avenue South, Seattle, WA 98134",
    links: [{ label: "Privacy", href: "https://www.starbucks.com/terms/privacy-policy" }],
  },
};

/*
  An image-led email: the matted inset lead and a round-photo menu.
*/
const holidayMenu: PlannedSection[] = [
  header,
  {
    templateId: "hero-inset",
    params: {
      eyebrow: "Holiday menu",
      headline: "The cups are back",
      body: "Our holiday cups return with the drinks you wait all year for, from Peppermint Mocha to the new Snowcap collection.",
      imageAlt: "Red holiday cups on a cafe counter",
      imageSrc: photo("hero-holiday-cups.jpg"),
      ctaLabel: "See the holiday menu",
      ctaHref: SHOP_URL,
    },
  },
  {
    templateId: "circle-list",
    params: {
      headline: "Three to try first",
      features: [
        {
          title: "Snowcap collection",
          body: "A pillowy layer of marshmallow cold foam over a festive base.",
          imageSrc: photo("hero-snowcap-collection.jpg"),
        },
        {
          title: "Holiday treats",
          body: "Sugar cookies, cake pops and a cranberry bliss bar to go with them.",
          imageSrc: photo("product-holiday-treats.jpg"),
        },
        {
          title: "Holiday Blend",
          body: "Our seasonal whole bean with notes of sweet maple and spice.",
          imageSrc: photo("detail-holiday-blend.jpg"),
        },
      ],
    },
  },
  {
    templateId: "link-index",
    params: {
      headline: "Find your favorite",
      links: [
        { label: "Holiday drinks", href: SHOP_URL },
        { label: "Holiday treats", href: SHOP_URL },
        { label: "Send an eGift", href: "https://www.starbucks.com/gift" },
      ],
    },
  },
  footer,
];

/*
  An image-light lead: a type-only hero and numbered steps, with the
  photos pulled lower down (a mosaic and the product).
*/
const giftCardHowTo: PlannedSection[] = [
  header,
  {
    templateId: "hero-type",
    params: {
      eyebrow: "Last-minute gifting",
      headline: "A gift that lands in seconds",
      body: "Send a Starbucks eGift by text or email, with a note from you, any time before the holidays.",
      ctaLabel: "Send an eGift",
      ctaHref: "https://www.starbucks.com/gift",
    },
  },
  {
    templateId: "steps",
    params: {
      headline: "How it works",
      features: [
        { title: "Pick a design", body: "Choose from our holiday designs or a classic card." },
        { title: "Add an amount and a note", body: "Load any amount and write a few words of your own." },
        { title: "Send it", body: "It arrives by text or email right away, or on the day you choose." },
      ],
    },
  },
  {
    templateId: "image-mosaic",
    params: {
      heading: "Spend it on the way in",
      images: [
        { alt: "A bear cold cup carried on the go", src: photo("lifestyle-starbucks-shop.jpg") },
        { alt: "Holiday cups", src: photo("hero-holiday-cups.jpg") },
        { alt: "Holiday treats", src: photo("product-holiday-treats.jpg") },
      ],
    },
  },
  {
    templateId: "product",
    params: {
      name: "Starbucks eGift",
      description: "Redeemable in our stores and the app, and it never expires.",
      price: "From $5",
      imageAlt: "Holiday eGift cards",
      imageSrc: photo("detail-egift-cards.jpg"),
      ctaLabel: "Send an eGift",
      ctaHref: "https://www.starbucks.com/gift",
    },
  },
  footer,
];


/*
  The second audit batch, image-led: a numbered gift grid, shipping
  cut-offs and the flipped mosaic, every photo used once.
*/
const giftGuide: PlannedSection[] = [
  header,
  {
    templateId: "hero-type",
    params: {
      eyebrow: "Gift guide",
      headline: "Wrapped by Friday",
      body: "Three gifts for the coffee people on your list, all in stores now.",
      ctaLabel: "Shop the gift guide",
      ctaHref: SHOP_URL,
    },
  },
  {
    templateId: "numbered-grid",
    params: {
      headline: "Three to wrap",
      features: [
        { title: "Holiday Blend", body: "Maple and spice, whole bean.", imageAlt: "Holiday Blend bag", imageSrc: photo("detail-holiday-blend.jpg") },
        { title: "Snowcap drinks", body: "A card for the new menu.", imageAlt: "Snowcap drinks", imageSrc: photo("hero-snowcap-collection.jpg") },
        { title: "Holiday treats", body: "Cookies and cake pops.", imageAlt: "Holiday treats on a tray", imageSrc: photo("product-holiday-treats.jpg") },
      ],
    },
  },
  {
    templateId: "deadline-cards",
    params: {
      headline: "Order in time",
      features: [
        { title: "Dec 18", body: "Standard shipping" },
        { title: "Dec 21", body: "Express shipping" },
        { title: "Dec 24", body: "eGifts, any time" },
      ],
    },
  },
  {
    templateId: "image-mosaic-flip",
    params: {
      heading: "Or let them choose",
      images: [
        { alt: "Holiday eGift cards", src: photo("detail-egift-cards.jpg") },
        { alt: "A bear cold cup carried on the go", src: photo("lifestyle-starbucks-shop.jpg") },
        { alt: "Holiday drinks in red cups", src: photo("hero-holiday-cups.jpg") },
      ],
    },
  },
  footer,
];

/*
  The second audit batch, numbers-led: a year in review with a grid of
  figures under a matted lead.
*/
const yearInCoffee: PlannedSection[] = [
  header,
  {
    templateId: "hero-inset",
    params: {
      eyebrow: "Your year in coffee",
      headline: "212 cups and counting",
      body: "Here is what you ordered this year, and a little something to start the next one.",
      imageAlt: "Holiday drinks in red cups",
      imageSrc: photo("hero-holiday-cups.jpg"),
      ctaLabel: "See your rewards",
      ctaHref: "https://www.starbucks.com/rewards",
    },
  },
  {
    templateId: "stats-grid",
    params: {
      headline: "2026 by the numbers",
      stats: [
        { value: "212", label: "drinks ordered" },
        { value: "38", label: "Stars to your next reward" },
        { value: "14", label: "stores visited" },
        { value: "6", label: "holiday drinks tried" },
      ],
    },
  },
  {
    templateId: "image-mosaic",
    params: {
      heading: "Your favorites",
      images: [
        { alt: "A bear cold cup carried on the go", src: photo("lifestyle-starbucks-shop.jpg") },
        { alt: "Holiday treats on a tray", src: photo("product-holiday-treats.jpg") },
        { alt: "Holiday Blend bag", src: photo("detail-holiday-blend.jpg") },
      ],
    },
  },
  {
    templateId: "article",
    params: {
      headline: "A note from your barista",
      body: "Thank you for every early order, every name spelled right on the cup and every time you tried something new with us. Your Stars carry into January, and your next reward is a few visits away. We will have the first pot of the new year ready.",
    },
  },
  {
    templateId: "link-index",
    params: {
      headline: "Start next year",
      links: [
        { label: "Your rewards", href: "https://www.starbucks.com/rewards" },
        { label: "The holiday menu", href: SHOP_URL },
        { label: "Send an eGift", href: "https://www.starbucks.com/gift" },
      ],
    },
  },
  footer,
];

export function buildSectionVarietyDocuments(): BenchDocument[] {
  return [
    { name: "section-variety/holiday-menu", doc: composeEmail({ seed: 3, sections: holidayMenu }) },
    { name: "section-variety/egift-how-to", doc: composeEmail({ seed: 5, sections: giftCardHowTo }) },
    { name: "section-variety/gift-guide", doc: composeEmail({ seed: 7, sections: giftGuide }) },
    { name: "section-variety/year-in-coffee", doc: composeEmail({ seed: 11, sections: yearInCoffee }) },
  ];
}
