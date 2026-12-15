import { describe, expect, it } from "vitest";
import {
  applyOperations,
  buildComposedDrafts,
  createEmptyDocument,
  resolveCreateDraftCommand,
  type EmailDocument,
  type ImageBlock,
} from "@flock/email-sdk";
import { MOCK_BRAND_KIT, type BrandKit } from "@/lib/brand-kit";
import { isSampleImageSrc } from "@/components/studio/add-blocks/preview-image-fill";
import { buildMcpImagePool, fillBrandImagesInOps } from "./brand-images";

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
  libraryImages?: { url: string; kind: string }[];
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

  it("takes the caller's uploaded and generated library images but not scraped ones", () => {
    const doc = compose({
      brandKit: kitWith({}),
      sections: [HERO_SPLIT, PRODUCT],
      libraryImages: [
        { url: "https://lib.test/scraped.jpg", kind: "scraped" },
        { url: "https://lib.test/uploaded.jpg", kind: "uploaded" },
      ],
    });
    const srcs = imagesOf(doc).map((image) => image.properties.src);
    expect(srcs).toContain("https://lib.test/uploaded.jpg");
    expect(srcs).not.toContain("https://lib.test/scraped.jpg");
    expect(srcs.some(isSampleImageSrc)).toBe(false);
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

describe("buildMcpImagePool", () => {
  it("orders kit photos, then library photos, then the caller's own, and never takes a logo for a photo", () => {
    const pool = buildMcpImagePool({
      ops: [],
      brandKit: kitWith({ logoUrl: LOGO, sourceImages: [{ url: PHOTO_A, width: 1200, height: 600 }, { url: "data:image/png;base64,AAAA" }] }),
      libraryImages: [
        { url: "https://lib.test/g.jpg", kind: "generated" },
        { url: "https://lib.test/logo.png", kind: "logo" },
      ],
    });
    expect(pool.photos).toEqual([PHOTO_A, "https://lib.test/g.jpg"]);
    expect(pool.logo).toBe(LOGO);
    expect(pool.aspects?.get(PHOTO_A)).toBe(2);
  });
});
