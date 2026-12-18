import { beforeEach, describe, expect, it } from "vitest";
import { applyOperations, createEmptyDocument, type EmailDocument, type ImageBlock } from "@flock/email-sdk";
import { MOCK_BRAND_KIT, type BrandKit } from "@/lib/brand-kit";
import { computeImageFingerprint } from "@/lib/image-fingerprint";
import type { PhotoFacts } from "./brand-photo-facts";
import { clearBrandPhotoFactsCache } from "./brand-photo-facts";
import { composeMcpDrafts } from "./compose-mcp-drafts";

const LEAD = "https://store.test/api/storage/lead";
const GIFTS = "https://store.test/api/storage/gifts";
const WOLF = "https://store.test/api/storage/wolf";
const BREAD = "https://store.test/api/storage/bread";

function kitWith(overrides: Partial<BrandKit>): BrandKit {
  const kit: BrandKit = { ...MOCK_BRAND_KIT, name: "Acme", ...overrides };
  for (const key of ["logoUrl", "logoConfirmedAtMs", "sourceImages", "logoVariants"] as const) {
    if (!(key in overrides)) delete kit[key];
  }
  return kit;
}

function measureFrom(sizes: Record<string, PhotoFacts>) {
  return async (url: string): Promise<PhotoFacts | null> => sizes[url] ?? null;
}

const header = { templateId: "header", params: { brandName: "Acme", navLinks: [{ label: "Shop", href: "https://acme.test" }] } };
const footer = { templateId: "footer", params: { companyName: "Acme", links: [{ label: "Website", href: "https://acme.test" }] } };
const cta = { templateId: "cta", params: { headline: "Find their gift", ctaLabel: "Shop gifts", ctaHref: "https://acme.test" } };

function docs(plans: Awaited<ReturnType<typeof composeMcpDrafts>>): EmailDocument[] {
  return plans.map(({ ops }) => {
    const result = applyOperations(createEmptyDocument(), ops);
    if (!result.isOk) throw new Error(JSON.stringify(result).slice(0, 400));
    return result.doc;
  });
}

function photosOf(doc: EmailDocument): ImageBlock[] {
  return Object.values(doc).filter(
    (block): block is ImageBlock => block.type === "image" && block.properties.role !== "logo" && !/logo$/i.test(block.properties.alt ?? ""),
  );
}

beforeEach(() => {
  clearBrandPhotoFactsCache();
});

describe("composeMcpDrafts (batch 03 on the MCP path)", () => {
  it("gives a text-only draft one of the caller's photos when the kit has none", async () => {
    const plans = await composeMcpDrafts({
      seedDoc: createEmptyDocument(),
      brandKit: kitWith({ name: "Patagonia" }),
      libraryImages: [],
      measure: measureFrom({ [LEAD]: { format: "jpeg", width: 1600, height: 1067 }, [GIFTS]: { format: "jpeg", width: 1200, height: 1200 } }),
      drafts: [
        {
          sections: [
            header,
            { templateId: "hero", params: { headline: "Gear for long trails", body: "Give gear built for the trail.", imageAlt: "Climbers", imageSrc: LEAD, ctaLabel: "Shop", ctaHref: "https://acme.test" } },
            { templateId: "article", params: { headline: "Ironclad", body: "Everything we make is guaranteed.", imageAlt: "Gift guide", imageSrc: GIFTS } },
            cta,
            footer,
          ],
        },
        {
          sections: [
            header,
            { templateId: "hero", params: { headline: "Gifts by December 24", body: "Three steps to get it there in time.", ctaLabel: "Shop", ctaHref: "https://acme.test" } },
            { templateId: "feature-columns", params: { features: [{ title: "Guaranteed", body: "Ironclad." }, { title: "Repairs", body: "Worn Wear." }, { title: "Planet", body: "Our profits." }] } },
            cta,
            footer,
          ],
        },
      ],
    });
    const [, textOnly] = docs(plans);
    const srcs = photosOf(textOnly!).map((image) => image.properties.src);
    expect(srcs.some((src) => src === LEAD || src === GIFTS)).toBe(true);
  });

  it("crops a caller's banner-shaped lead photo to a hero proportion once its size is measured", async () => {
    const plans = await composeMcpDrafts({
      seedDoc: createEmptyDocument(),
      brandKit: kitWith({ name: "Rancho Gordo" }),
      libraryImages: [],
      measure: measureFrom({ [LEAD]: { format: "jpeg", width: 1920, height: 520 } }),
      drafts: [
        {
          sections: [
            header,
            { templateId: "hero", params: { headline: "Heirloom beans", body: "Worth the trouble.", imageAlt: "Beans", imageSrc: LEAD, ctaLabel: "Shop", ctaHref: "https://acme.test" } },
            cta,
            footer,
          ],
        },
      ],
    });
    const [doc] = docs(plans);
    const lead = photosOf(doc!).find((image) => image.properties.src === LEAD);
    expect(lead?.properties.aspect).toBe("16:9");
  });

  it("never fills a photo tile with a small logo cutout the kit stored without a size", async () => {
    const plans = await composeMcpDrafts({
      seedDoc: createEmptyDocument(),
      brandKit: kitWith({ name: "Sea Wolf", sourceImages: [{ url: BREAD, alt: "IMG_1019.JPG" }, { url: WOLF }] }),
      libraryImages: [],
      measure: measureFrom({
        [BREAD]: { format: "jpeg", width: 1500, height: 1000 },
        [WOLF]: { format: "png", width: 250, height: 164, hasAlpha: true },
      }),
      drafts: [
        {
          sections: [
            header,
            { templateId: "hero", params: { headline: "Skip the line", body: "Pre-order your loaf.", imageAlt: "Bread", ctaLabel: "Pre-order", ctaHref: "https://acme.test" } },
            { templateId: "image-trio", params: { features: [{ title: "Bread", body: "By hand." }, { title: "Pastry", body: "Local produce." }, { title: "Subscription", body: "Weekly." }] } },
            footer,
          ],
        },
      ],
    });
    const [doc] = docs(plans);
    expect(photosOf(doc!).map((image) => image.properties.src)).not.toContain(WOLF);
  });

  it("never shows one picture twice when read_web_page and the kit each stored a copy", async () => {
    /*
      A gradient picture: two copies of it fingerprint the same, a flat
      grey picture does not.
    */
    function pixels(shade: (x: number, y: number) => number): number[] {
      const rgba: number[] = [];
      for (let y = 0; y < 32; y += 1) for (let x = 0; x < 36; x += 1) rgba.push(shade(x, y), 90, 60, 255);
      return rgba;
    }
    const loaves = computeImageFingerprint({ rgba: pixels((x, y) => (x * 7 + y * 3) % 255), width: 36, height: 32 });
    const shop = computeImageFingerprint({ rgba: pixels((x, y) => (y < 16 ? 30 : 220) + (x % 2)), width: 36, height: 32 });
    const KIT_LOAVES = "https://kit.test/api/storage/loaves";
    const KIT_SHOP = "https://kit.test/api/storage/shop";
    const plans = await composeMcpDrafts({
      seedDoc: createEmptyDocument(),
      brandKit: kitWith({ name: "Sea Wolf", sourceImages: [{ url: KIT_LOAVES, width: 1500, height: 1000 }, { url: KIT_SHOP, width: 1500, height: 1000 }] }),
      libraryImages: [],
      measure: measureFrom({
        [LEAD]: { format: "jpeg", width: 2500, height: 1667, fingerprint: loaves },
        [KIT_LOAVES]: { format: "jpeg", width: 1500, height: 1000, fingerprint: loaves },
        [KIT_SHOP]: { format: "jpeg", width: 1500, height: 1000, fingerprint: shop },
      }),
      drafts: [
        {
          sections: [
            header,
            { templateId: "hero", params: { headline: "Skip the line", body: "Pre-order your loaf.", imageAlt: "Bread", imageSrc: LEAD, ctaLabel: "Pre-order", ctaHref: "https://acme.test" } },
            { templateId: "hero-split", params: { headline: "Baked on Stone Way", body: "By hand, every morning.", imageAlt: "The bakery", ctaLabel: "Visit", ctaHref: "https://acme.test" } },
            footer,
          ],
        },
      ],
    });
    const [doc] = docs(plans);
    const srcs = photosOf(doc!).map((image) => image.properties.src);
    expect(srcs).toContain(LEAD);
    expect(srcs).not.toContain(KIT_LOAVES);
  });
});

describe("composeMcpDrafts (batch 04)", () => {
  const KETTLE = "https://kit.test/api/storage/kettle";
  const MUG = "https://kit.test/api/storage/mug";
  const GLASSES = "https://kit.test/api/storage/glasses";

  function titledColumns(doc: EmailDocument, titles: readonly string[]) {
    return titles.map((title) => {
      const text = Object.values(doc).find((block) => block.type === "text" && JSON.stringify(block.properties).includes(title))!;
      const column = doc[text.parentId!]!;
      return { column, row: doc[column.parentId!]! };
    });
  }

  /*
    Starbucks: the caller wrote three text tiles, two spare photos matched
    two of them, and the third tile sat alone on a row of its own under the
    photos.
  */
  it("keeps the caller's text tiles as text when only some tiles get a photo", async () => {
    const plans = await composeMcpDrafts({
      seedDoc: createEmptyDocument(),
      brandKit: kitWith({
        name: "Fellow",
        sourceImages: [
          { url: KETTLE, alt: "Corvo EKG Electric Kettle", width: 800, height: 1000 },
          { url: MUG, alt: "Carter Move Mug", width: 800, height: 1000 },
          { url: GLASSES, alt: "Two green Pirch Espresso Glasses", width: 800, height: 1000 },
        ],
      }),
      libraryImages: [],
      measure: measureFrom({}),
      drafts: [
        {
          sections: [
            header,
            { templateId: "hero", params: { headline: "Brew better", body: "Gifts for coffee people.", imageAlt: "Coffee", imageSrc: LEAD, ctaLabel: "Shop", ctaHref: "https://acme.test" } },
            {
              templateId: "feature-columns",
              params: {
                features: [
                  { title: "Corvo EKG Electric Kettle", body: "Pour with control." },
                  { title: "Carter Move Mug", body: "Hot for hours." },
                  { title: "Atmos Vacuum Canister", body: "Fresh beans." },
                ],
              },
            },
            footer,
          ],
        },
      ],
    });
    const [doc] = docs(plans);
    const tiles = titledColumns(doc!, ["Corvo EKG Electric Kettle", "Carter Move Mug", "Atmos Vacuum Canister"]);
    expect(new Set(tiles.map((tile) => tile.row.id)).size).toBe(1);
    const srcs = photosOf(doc!).map((image) => image.properties.src);
    expect(srcs).not.toContain(KETTLE);
    expect(srcs).not.toContain(MUG);
  });

  /*
    Allbirds: square shots of a shoe across the middle of a white backdrop
    showed as a square hero that was two thirds white.
  */
  it("crops a product shot on a plain backdrop in to the product", async () => {
    const SHOE = "https://kit.test/api/storage/shoe";
    const rgba: number[] = [];
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 36; x += 1) {
        const isShoe = y >= 12 && y < 21 && x >= 4 && x < 32;
        rgba.push(...(isShoe ? [110, 110, 112, 255] : [248, 248, 248, 255]));
      }
    }
    const fingerprint = computeImageFingerprint({ rgba, width: 36, height: 32 });
    const shoeZone = {
      regions: { text: [], faces: [], logo: [], subject: [{ x: 0.075, y: 0.325, width: 0.85, height: 0.35 }] },
      focalPoint: { x: 0.5, y: 0.5 },
      width: 1024,
      height: 1024,
      isPhoto: true,
    };
    async function compose(isPlain: boolean) {
      clearBrandPhotoFactsCache();
      const plans = await composeMcpDrafts({
        seedDoc: createEmptyDocument(),
        brandKit: kitWith({ name: "Allbirds", sourceImages: [{ url: SHOE, alt: "Tree Runner", width: 1024, height: 1024 }] }),
        libraryImages: [],
        measure: measureFrom({
          [SHOE]: {
            format: "jpeg",
            width: 1024,
            height: 1024,
            ...(isPlain ? { fingerprint } : { fingerprint: { ...fingerprint, subjectCoverage: 0.8 } }),
          },
        }),
        safeZones: new Map([[SHOE, shoeZone]]),
        drafts: [{ sections: [header, { templateId: "hero", params: { headline: "Gifts they will wear", body: "Natural materials.", imageAlt: "Shoe", ctaLabel: "Shop", ctaHref: "https://acme.test" } }, footer] }],
      });
      const [doc] = docs(plans);
      return photosOf(doc!).find((image) => image.properties.src === SHOE);
    }
    expect((await compose(true))?.properties.aspect).toBe("16:9");
    expect((await compose(false))?.properties.aspect).toBeUndefined();
  });
});

/*
  Round 3: a lone draft opens on the arch panel when its photo asks for no
  treatment of its own, and keeps type on a calm photo.
*/
describe("composeMcpDrafts (round 3: the panel lead for a single draft)", () => {
  const PHOTO = "https://kit.test/api/storage/cups";
  const plan = [
    header,
    { templateId: "hero", params: { headline: "Bring your cup", body: "Earn 2x Stars with a clean cup.", imageAlt: "Cups", imageSrc: PHOTO, ctaLabel: "Join", ctaHref: "https://acme.test" } },
    cta,
    footer,
  ];
  function zoneWith(faces: { x: number; y: number; width: number; height: number }[], subject = faces) {
    return { regions: { text: [], faces, logo: [], subject }, focalPoint: { x: 0.5, y: 0.5 }, width: 1200, height: 1000, isPhoto: true };
  }

  async function leadOf(safeZone: ReturnType<typeof zoneWith>) {
    const plans = await composeMcpDrafts({
      seedDoc: createEmptyDocument(),
      brandKit: kitWith({ name: "Acme" }),
      libraryImages: [],
      measure: measureFrom({ [PHOTO]: { format: "jpeg", width: 1200, height: 1000 } }),
      safeZones: new Map([[PHOTO, safeZone]]),
      drafts: [{ sections: plan }],
    });
    return plans[0]!.plan.sectionTemplateIds;
  }

  it("opens on the panel when a face sits where the type would go", async () => {
    const templates = Object.values(await leadOf(zoneWith([{ x: 0.4, y: 0.3, width: 0.2, height: 0.3 }])));
    expect(templates).toContain("hero-arch");
  });

  it("keeps a calm photo free to carry the type", async () => {
    const plans = await composeMcpDrafts({
      seedDoc: createEmptyDocument(),
      brandKit: kitWith({ name: "Acme" }),
      libraryImages: [],
      measure: measureFrom({ [PHOTO]: { format: "jpeg", width: 1200, height: 1000 } }),
      safeZones: new Map([[PHOTO, zoneWith([], [{ x: 0, y: 0.8, width: 0.3, height: 0.2 }])]]),
      drafts: [{ sections: plan }],
    });
    const [doc] = docs(plans);
    expect(Object.values(plans[0]!.plan.sectionTemplateIds)).not.toContain("hero-arch");
    expect(Object.values(doc!).some((block) => block.type === "section" && block.properties.backgroundImageUrl === PHOTO)).toBe(true);
  });
});

describe("composeMcpDrafts with a brand web font", () => {
  it("loads a heading-only web font and sets headings in it, while paragraphs keep the email-safe stack", async () => {
    const plans = await composeMcpDrafts({
      seedDoc: createEmptyDocument(),
      brandKit: kitWith({
        name: "Acme",
        webFonts: [{ family: "Poppins", url: "https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap", roles: ["heading"] }],
      }),
      libraryImages: [],
      measure: measureFrom({}),
      drafts: [{ sections: [header, cta, footer] }],
    });
    const [doc] = docs(plans);
    const root = doc!.root;
    if (root?.type !== "root") throw new Error("no root");
    expect(root.properties.webFonts).toEqual([
      { family: "Poppins", url: "https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap" },
    ]);
    expect(root.properties.globals?.heading1FontFamily).toBe(`Poppins, ${MOCK_BRAND_KIT.fonts.heading}`);
    expect(root.properties.globals?.paragraphFontFamily).toBe(MOCK_BRAND_KIT.variations[0]!.globals.paragraphFontFamily);
  });

  it("leaves a kit without web fonts with no root web fonts", async () => {
    const plans = await composeMcpDrafts({
      seedDoc: createEmptyDocument(),
      brandKit: kitWith({ name: "Acme" }),
      libraryImages: [],
      measure: measureFrom({}),
      drafts: [{ sections: [header, cta, footer] }],
    });
    const root = docs(plans)[0]!.root;
    expect(root?.type === "root" ? root.properties.webFonts : "no root").toBeUndefined();
  });
});
