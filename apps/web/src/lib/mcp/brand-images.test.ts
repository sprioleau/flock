import { describe, expect, it } from "vitest";
import {
  applyOperations,
  buildComposedDrafts,
  buildDividerSection,
  buildDividerSpec,
  type Operation,
  createEmptyDocument,
  resolveCreateDraftCommand,
  type EmailDocument,
  type ImageBlock,
} from "@flock/email-sdk";
import { MOCK_BRAND_KIT, type BrandKit } from "@/lib/brand-kit";
import { isSampleImageSrc } from "@/components/studio/add-blocks/preview-image-fill";
import { buildMcpImagePool, fillBrandImagesInOps, isPhotoForPool, type DescribedLibraryImage } from "./brand-images";

const LOGO = "https://cdn.acme.test/brand/logo.png";
const PHOTO_A = "https://cdn.acme.test/photos/a.jpg";
const PHOTO_B = "https://cdn.acme.test/photos/b.jpg";
const PHOTO_C = "https://cdn.acme.test/photos/c.jpg";
const CALLER_PHOTO = "https://pages.test/lead.jpg";

function kitWith(overrides: Partial<BrandKit>): BrandKit {
  const kit: BrandKit = { ...MOCK_BRAND_KIT, name: "Acme", ...overrides };
  if (!("logoUrl" in overrides)) {
    delete kit.logoUrl;
  }
  if (!("logoConfirmedAtMs" in overrides)) {
    delete kit.logoConfirmedAtMs;
  }
  if (!("sourceImages" in overrides)) {
    delete kit.sourceImages;
  }
  return kit;
}

const COPY = { headline: "Spring is here", body: "Fresh arrivals for the new season.", ctaLabel: "Shop now", ctaHref: "https://acme.test/shop" };

type Section = { templateId: string; params?: Record<string, unknown> };

function compose({
  brandKit,
  sections,
  libraryImages,
}: {
  brandKit: BrandKit | null;
  sections: Section[];
  libraryImages?: DescribedLibraryImage[];
}): EmailDocument {
  const command = resolveCreateDraftCommand({ drafts: [{ sections }] });
  const [composed] = buildComposedDrafts({
    sourceDoc: createEmptyDocument(),
    command,
    shouldCarryOverSourceCopy: false,
  });
  const result = applyOperations(
    createEmptyDocument(),
    fillBrandImagesInOps({ ops: composed!.ops, brandKit, ...(libraryImages === undefined ? {} : { libraryImages }) }),
  );
  if (!result.isOk) {
    throw new Error(`compose failed: ${JSON.stringify(result)}`);
  }
  return result.doc;
}

function imagesOf(doc: EmailDocument): ImageBlock[] {
  return Object.values(doc).filter((block): block is ImageBlock => block.type === "image");
}

const HERO_SPLIT: Section = { templateId: "hero-split", params: COPY };
const PRODUCT: Section = {
  templateId: "product",
  params: { name: "Trail Shoe", price: "$120", description: "Light and grippy.", ctaLabel: "Buy", ctaHref: "https://acme.test/p" },
};
const HEADER: Section = { templateId: "header", params: { brandName: "Acme" } };

describe("fillBrandImagesInOps", () => {
  it("fills hero and product slots from the kit's source images and the logo in one pass", () => {
    const doc = compose({
      brandKit: kitWith({
        logoUrl: LOGO,
        sourceImages: [{ url: PHOTO_A }, { url: PHOTO_B }, { url: PHOTO_C }],
      }),
      sections: [HEADER, HERO_SPLIT, PRODUCT],
    });
    const srcs = imagesOf(doc).map((image) => image.properties.src);
    expect(srcs).toContain(LOGO);
    expect(srcs).toContain(PHOTO_A);
    expect(srcs).toContain(PHOTO_B);
    expect(srcs.some(isSampleImageSrc)).toBe(false);
  });

  it("keeps an image the caller already set and spends fresh photos before repeating it", () => {
    const doc = compose({
      brandKit: kitWith({ sourceImages: [{ url: PHOTO_A }] }),
      sections: [
        { templateId: "hero-split", params: { ...COPY, imageSrc: CALLER_PHOTO } },
        PRODUCT,
      ],
    });
    const srcs = imagesOf(doc).map((image) => image.properties.src);
    expect(srcs).toContain(CALLER_PHOTO);
    expect(srcs).toContain(PHOTO_A);
    expect(srcs.some(isSampleImageSrc)).toBe(false);
  });

  it("takes the brand's own uploaded library images but not scraped ones", () => {
    const doc = compose({
      brandKit: kitWith({ sourceUrl: "https://acme.test" }),
      sections: [HERO_SPLIT, PRODUCT],
      libraryImages: [
        { url: "https://lib.test/scraped.jpg", kind: "scraped", sourceUrl: "https://acme.test/shop" },
        { url: "https://lib.test/uploaded.jpg", kind: "uploaded", sourceUrl: "https://www.acme.test/about" },
      ],
    });
    const srcs = imagesOf(doc).map((image) => image.properties.src);
    expect(srcs).toContain("https://lib.test/uploaded.jpg");
    expect(srcs).not.toContain("https://lib.test/scraped.jpg");
    expect(srcs.some(isSampleImageSrc)).toBe(false);
  });

  /*
    Batch 04: the caller's library held every brand's photos, so a Driftwood
    Oven draft with no photos of its own took a Sea Wolf loaf and a Fellow
    kettle. A library row fills a slot only when it is the active brand's.
  */
  it("never fills a slot with another brand's library photo", () => {
    const doc = compose({
      brandKit: kitWith({ name: "Driftwood Oven", sourceUrl: "https://driftwoodoven.com" }),
      sections: [HERO_SPLIT, PRODUCT],
      libraryImages: [
        { url: "https://lib.test/shoe.jpg", kind: "uploaded", name: "bench04 allbirds", sourceUrl: "https://www.allbirds.com" },
        { url: "https://lib.test/kettle.jpg", kind: "uploaded", name: "bench04 fellow" },
        { url: "https://lib.test/loaf.jpg", kind: "generated", prompt: "A sourdough loaf" },
      ],
    });
    const srcs = imagesOf(doc).map((image) => image.properties.src);
    expect(srcs.filter((src) => src.startsWith("https://lib.test/"))).toEqual([]);
    expect(srcs.some(isSampleImageSrc)).toBe(false);
  });

  it("takes no library photo when no brand is active", () => {
    const doc = compose({
      brandKit: null,
      sections: [HERO_SPLIT],
      libraryImages: [{ url: "https://lib.test/shoe.jpg", kind: "uploaded", name: "Trail shoe" }],
    });
    expect(imagesOf(doc).map((image) => image.properties.src)).not.toContain("https://lib.test/shoe.jpg");
  });

  it("leaves no placeholder when the pool is empty: a split hero becomes a full-width text hero", () => {
    const doc = compose({ brandKit: kitWith({}), sections: [HEADER, HERO_SPLIT] });
    expect(imagesOf(doc).filter((image) => isSampleImageSrc(image.properties.src))).toEqual([]);
    const columns = Object.values(doc).filter((block) => block.type === "column");
    const heroColumns = columns.filter((column) => column.properties.widthPercent === 100);
    expect(heroColumns.length).toBeGreaterThan(0);
    const texts = Object.values(doc).filter((block) => block.type === "text");
    expect(JSON.stringify(texts)).toContain("Spring is here");
  });

  it("drops an image-only section and keeps later insert positions in range", () => {
    const gallery: Section = {
      templateId: "image-gallery",
      params: { images: [{ alt: "One" }, { alt: "Two" }, { alt: "Three" }] },
    };
    const sections = [HERO_SPLIT, gallery, { templateId: "footer" }];
    const command = resolveCreateDraftCommand({ drafts: [{ sections }] });
    const [composed] = buildComposedDrafts({ sourceDoc: createEmptyDocument(), command, shouldCarryOverSourceCopy: false });
    const addCount = (ops: readonly { name: string }[]) => ops.filter((op) => op.name === "addSection").length;
    const filledOps = fillBrandImagesInOps({ ops: composed!.ops, brandKit: kitWith({}) });
    expect(addCount(composed!.ops)).toBeGreaterThan(addCount(filledOps));
    const doc = compose({ brandKit: kitWith({}), sections });
    expect(imagesOf(doc).filter((image) => isSampleImageSrc(image.properties.src))).toEqual([]);
  });

  it("a product card without a photo keeps its name and price", () => {
    const doc = compose({ brandKit: kitWith({}), sections: [PRODUCT] });
    const json = JSON.stringify(Object.values(doc));
    expect(json).toContain("Trail Shoe");
    expect(json).toContain("$120");
    expect(imagesOf(doc).filter((image) => isSampleImageSrc(image.properties.src))).toEqual([]);
  });
});

/*
  Batch 02 inputs, rebuilt: the brand's scraped photos with the alt text
  their pages give them, in the order the scan kept them.
*/
const DRIZZLE = "https://cdn.graza.test/drizzle.jpg";
const SIZZLE = "https://cdn.graza.test/sizzle.jpg";
const FRIZZLE = "https://cdn.graza.test/frizzle.jpg";
const FOCACCIA = "https://cdn.graza.test/focaccia.jpg";
const GRAZA_KIT = kitWith({
  name: "Graza",
  sourceImages: [
    { url: DRIZZLE, alt: "\u201cDrizzle\u201d Extra Virgin Olive Oil" },
    { url: SIZZLE, alt: "\u201cSizzle\u201d Extra Virgin Olive Oil" },
    { url: FRIZZLE, alt: "\u201cFrizzle\u201d High Heat Cooking Oil" },
    { url: FOCACCIA, alt: "Focaccia baked with olive oil" },
  ],
});
const GRAZA_ROWS: Section = {
  templateId: "image-rows",
  params: {
    headline: "Meet the bottles",
    features: [
      { title: "\u201cDrizzle\u201d Extra Virgin Olive Oil", body: "Made for eating, never heating." },
      { title: "\u201cSizzle\u201d Extra Virgin Olive Oil", body: "Use it every day, in every way." },
      { title: "\u201cFrizzle\u201d High Heat Cooking Oil", body: "Your new high heat kitchen hero." },
    ],
  },
};

function srcUnderTitle(doc: EmailDocument, title: string): string | undefined {
  const blocks = Object.values(doc);
  const text = blocks.find((block) => block.type === "text" && JSON.stringify(block.properties).includes(title));
  const column = blocks.find((block) => block.id === text?.parentId);
  const row = blocks.find((block) => block.id === column?.parentId);
  /*
    A photo in the caption's own column (a column of tiles) wins over one
    beside it in the row (photo rows).
  */
  const inColumn = blocks.find((block): block is ImageBlock => block.type === "image" && block.parentId === column?.id);
  const images = blocks.filter(
    (block): block is ImageBlock => block.type === "image" && row !== undefined && blocks.find((parent) => parent.id === block.parentId)?.parentId === row.id,
  );
  return (inColumn ?? images[0])?.properties.src;
}

describe("fillBrandImagesInOps: photos match their captions", () => {
  it("puts each bottle's photo beside its own name, not the next bottle's or a focaccia", () => {
    const doc = compose({ brandKit: GRAZA_KIT, sections: [HERO_SPLIT, GRAZA_ROWS] });
    expect(srcUnderTitle(doc, "Drizzle")).toBe(DRIZZLE);
    expect(srcUnderTitle(doc, "Sizzle")).toBe(SIZZLE);
    expect(srcUnderTitle(doc, "Frizzle")).toBe(FRIZZLE);
  });

  it("gives the hero a photo no product row names, so the rows keep theirs", () => {
    const doc = compose({ brandKit: GRAZA_KIT, sections: [HERO_SPLIT, GRAZA_ROWS] });
    const srcs = imagesOf(doc).map((image) => image.properties.src);
    expect(srcs[0]).toBe(FOCACCIA);
  });

  it("never puts a different named product under a product name: the photo is left out instead", () => {
    const kit = kitWith({
      name: "Fellow",
      sourceImages: [
        { url: "https://cdn.fellow.test/kettle.jpg", alt: "Corvo EKG Electric Kettle" },
        { url: "https://cdn.fellow.test/matcha.jpg", alt: "Matcha Kit with whisk and bowl" },
      ],
    });
    const picks: Section = {
      templateId: "image-rows",
      params: {
        headline: "From the guide",
        features: [
          { title: "Espresso Series 1", body: "For the one who dreams of caf\u00e9-quality espresso at home." },
          { title: "Opus 2 Conical Burr Grinder", body: "From espresso-fine to cold-brew coarse." },
        ],
      },
    };
    const doc = compose({ brandKit: kit, sections: [picks] });
    const srcs = imagesOf(doc).map((image) => image.properties.src);
    expect(srcs).not.toContain("https://cdn.fellow.test/kettle.jpg");
    expect(srcs).not.toContain("https://cdn.fellow.test/matcha.jpg");
    expect(JSON.stringify(Object.values(doc))).toContain("Espresso Series 1");
  });

  function applyOps(ops: Operation[]): EmailDocument {
    const result = applyOperations(createEmptyDocument(), ops);
    if (!result.isOk) throw new Error(JSON.stringify(result).slice(0, 600));
    return result.doc;
  }

  /*
    Three tiles side by side in one row, each a photo slot over its title,
    the way the composer lays out a product grid.
  */
  function trioOps({ brandKit, titles }: { brandKit: BrandKit; titles: string[] }): Operation[] {
    const ids = ["a1a1", "b2b2", "c3c3"];
    const columns = titles.map((_, index) => `col_${ids[index]}`);
    const children = [
      { id: "row_r0w0", type: "row", parentId: "sec_t1le", childrenIds: columns, properties: {} },
      ...titles.flatMap((title, index) => [
        { id: columns[index], type: "column", parentId: "row_r0w0", childrenIds: [`img_${ids[index]}`, `txt_${ids[index]}`], properties: { widthPercent: index === 0 ? 34 : 33, verticalAlign: "top" } },
        { id: `img_${ids[index]}`, type: "image", parentId: columns[index], childrenIds: [], properties: { src: "https://placehold.co/400x500.png", alt: title, width: 160, align: "center" } },
        {
          id: `txt_${ids[index]}`,
          type: "text",
          parentId: columns[index],
          childrenIds: [],
          properties: {
            text: {
              type: "doc",
              content: [
                { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: title }] },
                { type: "paragraph", content: [{ type: "text", text: `About ${title}.` }] },
              ],
            },
          },
        },
      ]),
    ];
    const op = {
      name: "addSection",
      index: 0,
      section: { id: "sec_t1le", type: "section", parentId: "root", childrenIds: ["row_r0w0"], properties: {} },
      children,
    } as unknown as Operation;
    return fillBrandImagesInOps({ ops: [op], brandKit });
  }

  function rowsOf(doc: EmailDocument): { photos: string[]; titles: string[] }[] {
    const blocks = Object.values(doc);
    const section = blocks.find((block) => block.type === "section")!;
    return section.childrenIds
      .map((id) => blocks.find((block) => block.id === id)!)
      .filter((block) => block.type === "row")
      .map((row) => {
        const inRow = (block: { parentId: string | null }): boolean => {
          const parent = blocks.find((candidate) => candidate.id === block.parentId);
          return parent !== undefined && (parent.id === row.id || parent.parentId === row.id);
        };
        return {
          photos: blocks.filter((block): block is ImageBlock => block.type === "image" && inRow(block)).map((image) => image.properties.src),
          titles: blocks
            .filter((block) => block.type === "text" && inRow(block))
            .map((block) => JSON.stringify(block.properties).match(/"text":"([^"]+)"/)?.[1] ?? ""),
        };
      });
  }

  it("re-cuts three tiles with two matching photos into a photo row and a text row (batch 03 rows looked lopsided)", () => {
    const kit = kitWith({
      name: "Fellow",
      sourceImages: [
        { url: "https://cdn.fellow.test/kettle.jpg", alt: "Corvo EKG Electric Kettle" },
        { url: "https://cdn.fellow.test/mug.jpg", alt: "Carter Move Mug" },
      ],
    });
    const doc = applyOps(trioOps({ brandKit: kit, titles: ["Corvo EKG Electric Kettle", "Carter Move Mug", "Atmos Vacuum Canister"] }));
    const rows = rowsOf(doc);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.photos).toEqual(["https://cdn.fellow.test/kettle.jpg", "https://cdn.fellow.test/mug.jpg"]);
    expect(rows[0]!.titles).toEqual(["Corvo EKG Electric Kettle", "Carter Move Mug"]);
    expect(rows[1]!.photos).toEqual([]);
    expect(rows[1]!.titles).toEqual(["Atmos Vacuum Canister"]);
    const columns = Object.values(doc).filter((block) => block.type === "column");
    expect(columns.some((column) => column.type === "column" && column.properties.verticalAlign === "bottom")).toBe(false);
  });

  it("sets a lone matching photo beside the other tiles' copy", () => {
    const kit = kitWith({ name: "Fellow", sourceImages: [{ url: "https://cdn.fellow.test/kettle.jpg", alt: "Corvo EKG Electric Kettle" }] });
    const doc = applyOps(trioOps({ brandKit: kit, titles: ["Corvo EKG Electric Kettle", "Carter Move Mug", "Atmos Vacuum Canister"] }));
    const rows = rowsOf(doc);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.photos).toEqual(["https://cdn.fellow.test/kettle.jpg"]);
    expect(rows[0]!.titles).toEqual(["Corvo EKG Electric Kettle", "Carter Move Mug", "Atmos Vacuum Canister"]);
    const columns = Object.values(doc).filter((block) => block.type === "column");
    expect(columns).toHaveLength(2);
  });

  it("never re-cuts a wrong product under a caption", () => {
    const kit = kitWith({ name: "Fellow", sourceImages: [{ url: "https://cdn.fellow.test/glasses.jpg", alt: "Two green Pirch Espresso Glasses by Fellow" }] });
    const doc = applyOps(trioOps({ brandKit: kit, titles: ["Espresso Series 1", "Opus 2 Conical Burr Grinder", "Tally Pro Studio Edition"] }));
    expect(imagesOf(doc)).toHaveLength(0);
  });

  it("puts photo rows first when stacked rows only partly have photos", () => {
    const kit = kitWith({ name: "Fellow", sourceImages: [{ url: "https://cdn.fellow.test/mug.jpg", alt: "Carter Move Mug" }] });
    const command = resolveCreateDraftCommand({
      drafts: [
        {
          sections: [
            {
              templateId: "image-trio",
              params: { features: ["Corvo EKG Electric Kettle", "Carter Move Mug", "Atmos Vacuum Canister"].map((title) => ({ title, body: `About ${title}.`, imageAlt: title })) },
            },
          ],
        },
      ],
    });
    const [composed] = buildComposedDrafts({ sourceDoc: createEmptyDocument(), command, shouldCarryOverSourceCopy: false, hasBrandPhotos: true });
    const doc = applyOps(fillBrandImagesInOps({ ops: composed!.ops, brandKit: kit }));
    const rows = rowsOf(doc);
    expect(rows[0]!.photos).toEqual(["https://cdn.fellow.test/mug.jpg"]);
    expect(rows.slice(1).every((row) => row.photos.length === 0)).toBe(true);
  });

  it("fills a tile no product photo matches with a neutral brand photo before giving up on the row", () => {
    const kit = kitWith({
      name: "Fellow",
      sourceImages: [
        { url: "https://cdn.fellow.test/kettle.jpg", alt: "Corvo EKG Electric Kettle" },
        { url: "https://cdn.fellow.test/mug.jpg", alt: "Carter Move Mug" },
        { url: "https://cdn.fellow.test/IMG_1019.jpg", alt: "IMG_1019.JPG" },
      ],
    });
    const picks: Section = {
      templateId: "image-trio",
      params: {
        features: [
          { title: "Corvo EKG Electric Kettle", body: "For the tea drinker." },
          { title: "Carter Move Mug", body: "Spill-proof coffee." },
          { title: "Atmos Vacuum Canister", body: "For the good beans." },
        ],
      },
    };
    const doc = compose({ brandKit: kit, sections: [picks] });
    expect(imagesOf(doc).map((image) => image.properties.src).sort()).toEqual([
      "https://cdn.fellow.test/IMG_1019.jpg",
      "https://cdn.fellow.test/kettle.jpg",
      "https://cdn.fellow.test/mug.jpg",
    ]);
  });

  it("prefers a neutral brand photo over a different product for a named slot", () => {
    const kit = kitWith({
      name: "Fellow",
      sourceImages: [
        { url: "https://cdn.fellow.test/kettle.jpg", alt: "Corvo EKG Electric Kettle" },
        { url: "https://cdn.fellow.test/gifts.jpg", alt: "Fellow holiday gifts on a table" },
        { url: "https://cdn.fellow.test/canister.jpg", alt: "Atmos Vacuum Canister" },
      ],
    });
    const picks: Section = {
      templateId: "image-rows",
      params: {
        features: [
          { title: "Atmos Vacuum Canister", body: "For the one who buys the good beans." },
          { title: "Carter Move Mug", body: "Spill-proof coffee on the go." },
        ],
      },
    };
    const doc = compose({ brandKit: kit, sections: [picks] });
    expect(srcUnderTitle(doc, "Atmos Vacuum Canister")).toBe("https://cdn.fellow.test/canister.jpg");
    expect(srcUnderTitle(doc, "Carter Move Mug")).toBe("https://cdn.fellow.test/gifts.jpg");
  });

  it("matches library photos by their alt text and name", () => {
    const doc = compose({
      brandKit: kitWith({
        name: "Graza",
        sourceImages: [{ url: "https://lib.test/a.jpg" }, { url: "https://lib.test/b.jpg" }, { url: "https://lib.test/c.jpg" }],
      }),
      sections: [GRAZA_ROWS],
      libraryImages: [
        { url: "https://lib.test/a.jpg", kind: "uploaded", name: "frizzle-bottle.jpg" },
        { url: "https://lib.test/b.jpg", kind: "uploaded", alt: "Sizzle bottle on marble" },
        { url: "https://lib.test/c.jpg", kind: "generated", prompt: "A bottle of Drizzle olive oil" },
      ],
    });
    expect(srcUnderTitle(doc, "Drizzle")).toBe("https://lib.test/c.jpg");
    expect(srcUnderTitle(doc, "Sizzle")).toBe("https://lib.test/b.jpg");
    expect(srcUnderTitle(doc, "Frizzle")).toBe("https://lib.test/a.jpg");
  });
});

describe("fillBrandImagesInOps: no repeats in a sent email", () => {
  const TOPO_ROWS: Section = {
    templateId: "image-rows",
    params: {
      headline: "Where to start",
      features: [
        { title: "Men\u2019s", body: "Shirts and layers." },
        { title: "Women\u2019s", body: "Apparel made for anywhere on your map." },
        { title: "Bags and packs", body: "Durable packs in colors you will want to carry." },
      ],
    },
  };

  it("never shows the hero photo again lower in the email", () => {
    const doc = compose({
      brandKit: kitWith({ sourceImages: [{ url: PHOTO_A }, { url: PHOTO_B }] }),
      sections: [HERO_SPLIT, TOPO_ROWS],
    });
    const srcs = imagesOf(doc).map((image) => image.properties.src);
    expect(srcs[0]).toBe(PHOTO_A);
    expect(srcs.filter((src) => src === PHOTO_A)).toHaveLength(1);
    expect(new Set(srcs).size).toBe(srcs.length);
    expect(srcs.some(isSampleImageSrc)).toBe(false);
  });

  it("never repeats a hero photo the caller set", () => {
    const doc = compose({
      brandKit: kitWith({ sourceImages: [{ url: PHOTO_A }, { url: PHOTO_B }, { url: PHOTO_C }] }),
      sections: [{ templateId: "hero-split", params: { ...COPY, imageSrc: CALLER_PHOTO } }, TOPO_ROWS],
    });
    const srcs = imagesOf(doc).map((image) => image.properties.src);
    expect(srcs.filter((src) => src === CALLER_PHOTO)).toHaveLength(1);
    expect(srcs.filter((src) => src === PHOTO_A)).toHaveLength(1);
  });
});

describe("fillBrandImagesInOps: renderer-drawn images are not photos", () => {
  it("never fills a photo tile with a shaped divider already in the ops", () => {
    const command = resolveCreateDraftCommand({
      drafts: [
        {
          sections: [
            HERO_SPLIT,
            {
              templateId: "image-trio",
              params: { items: [{ title: "Pinto", body: "Creamy." }, { title: "Ayocote", body: "Big." }, { title: "Eye of the Goat", body: "Rich." }] },
            },
          ],
        },
      ],
    });
    const [composed] = buildComposedDrafts({ sourceDoc: createEmptyDocument(), command, shouldCarryOverSourceCopy: false });
    const divider = buildDividerSection({
      spec: buildDividerSpec({ style: { shape: "slant", direction: "down" }, colors: { topColor: "#ffffff", bottomColor: "#b64c26" } }),
      contentWidth: 600,
    });
    const dividerOp = { name: "addSection", index: 1, section: divider.section, children: divider.children } as Operation;
    const [first, ...rest] = composed!.ops;
    const shifted = rest.map((op) => (op.name === "addSection" && op.index !== undefined ? { ...op, index: op.index + 1 } : op));
    const ops = [first!, dividerOp, ...shifted];
    const result = applyOperations(createEmptyDocument(), fillBrandImagesInOps({ ops, brandKit: kitWith({}) }));
    if (!result.isOk) throw new Error(JSON.stringify(result).slice(0, 600));
    const dividerSrcs = imagesOf(result.doc).filter((image) => image.properties.src.includes("/d/v1/"));
    expect(dividerSrcs).toHaveLength(1);
    expect(dividerSrcs[0]!.properties.divider).toBeDefined();
  });
});

describe("buildMcpImagePool", () => {
  it("orders kit photos, then library photos, and never takes a logo for a photo", () => {
    const pool = buildMcpImagePool({
      ops: [],
      brandKit: kitWith({
        logoUrl: LOGO,
        sourceUrl: "https://acme.test",
        sourceImages: [{ url: PHOTO_A, width: 1200, height: 600 }, { url: "data:image/png;base64,AAAA" }],
      }),
      libraryImages: [
        { url: "https://lib.test/g.jpg", kind: "generated", sourceUrl: "https://acme.test/new" },
        { url: "https://lib.test/logo.png", kind: "logo", sourceUrl: "https://acme.test" },
      ],
    });
    expect(pool.photos).toEqual([PHOTO_A, "https://lib.test/g.jpg"]);
    expect(pool.logo).toBe(LOGO);
    expect(pool.aspects?.get(PHOTO_A)).toBe(2);
  });
});

describe("buildMcpImagePool: only photos are photos (batch 03)", () => {
  const WOLF = "https://store.test/api/storage/wolf";
  const SPOTIFY = "https://store.test/api/storage/spotify";

  it("leaves out the logo, its variants, icons, social badges and SVGs", () => {
    const pool = buildMcpImagePool({
      ops: [],
      brandKit: kitWith({
        logoUrl: LOGO,
        logoVariants: [{ url: "https://cdn.acme.test/brand/mark.png", kind: "mark" }],
        sourceImages: [
          { url: PHOTO_A, alt: "Two loaves on a board" },
          { url: LOGO },
          { url: "https://cdn.acme.test/brand/mark.png" },
          { url: SPOTIFY, alt: "spotify" },
          { url: "https://cdn.acme.test/icons/cart-icon.png" },
          { url: "https://cdn.acme.test/art/badge.svg" },
        ],
      }),
    });
    expect(pool.photos).toEqual([PHOTO_A]);
  });

  it("leaves out an image too small to be a photo, from its stored or its measured size", () => {
    const pool = buildMcpImagePool({
      ops: [],
      brandKit: kitWith({
        sourceImages: [{ url: PHOTO_A }, { url: WOLF }, { url: PHOTO_B, width: 120, height: 90 }, { url: PHOTO_C }],
      }),
      imageFacts: new Map([
        [WOLF, { format: "png" as const, width: 250, height: 164, hasAlpha: true }],
        [PHOTO_C, { format: "svg" as const }],
        [PHOTO_A, { format: "jpeg" as const, width: 1500, height: 1000 }],
      ]),
    });
    expect(pool.photos).toEqual([PHOTO_A]);
    expect(pool.aspects?.get(PHOTO_A)).toBe(1.5);
  });

  it("offers the caller's photos from sibling drafts after the kit's, never this draft's own again", () => {
    const pool = buildMcpImagePool({
      ops: [],
      brandKit: kitWith({ sourceImages: [{ url: PHOTO_A }] }),
      siblingPhotos: [CALLER_PHOTO, PHOTO_A],
    });
    expect(pool.photos).toEqual([PHOTO_A, CALLER_PHOTO]);
  });

  it("judges a single address the same way", () => {
    expect(isPhotoForPool({ url: PHOTO_A, alt: "A loaf" })).toBe(true);
    expect(isPhotoForPool({ url: SPOTIFY, alt: "Spotify" })).toBe(false);
    expect(isPhotoForPool({ url: "https://cdn.acme.test/favicon.ico" })).toBe(false);
  });
});
