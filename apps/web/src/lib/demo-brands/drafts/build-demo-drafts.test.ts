import {
  checkDocumentIntegrity,
  DEFAULT_GLOBAL_STYLES,
  emailDocumentSchema,
  type Block,
  type EmailDocument,
} from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { getContrastRatio } from "@/lib/brand-kit";
import { getStarterArchetypes } from "@/lib/brand-kit-archetypes";
import { DEMO_BRAND_KITS } from "../kits";
import { buildDemoDrafts } from "./build-demo-drafts";
import type { DemoBrandImage, DemoBrandInput } from "./types";

function buildImages(slug: string): DemoBrandImage[] {
  return [
    { src: `/demo-brands/${slug}/hero-1.jpg`, alt: "Hero", width: 1600, height: 1000, role: "hero" },
    { src: `/demo-brands/${slug}/life-1.jpg`, alt: "On location", width: 1600, height: 1000, role: "lifestyle" },
    { src: `/demo-brands/${slug}/life-2.jpg`, alt: "Out and about", width: 1600, height: 1000, role: "lifestyle" },
    { src: `/demo-brands/${slug}/product-1.jpg`, alt: "Product one", width: 900, height: 900, role: "product" },
    { src: `/demo-brands/${slug}/product-2.jpg`, alt: "Product two", width: 900, height: 900, role: "product" },
    { src: `/demo-brands/${slug}/detail-1.jpg`, alt: "Close detail", width: 900, height: 900, role: "detail" },
  ];
}

function buildBrands(): DemoBrandInput[] {
  const [daylight, gilded, nocturne] = getStarterArchetypes();
  return [
    {
      slug: "tidewater",
      name: "Tidewater",
      tagline: "Built for the long swell",
      kit: { ...daylight, logoUrl: "/demo-brands/tidewater/logo.svg" },
      images: buildImages("tidewater"),
      products: ["Drift Wetsuit", "Swell Board", "Harbor Hoodie"],
    },
    {
      slug: "hearth",
      name: "Hearth & Field",
      tagline: "Made slowly, kept for good",
      kit: { ...gilded, logoUrl: "https://cdn.example.com/hearth/logo.png" },
      images: buildImages("hearth"),
      products: ["Linen Throw", "Stoneware Set", "Oak Board", "Wool Blanket", "Candle", "Tray"],
    },
    {
      slug: "nocturne",
      name: "Nocturne",
      tagline: "Sound after dark",
      kit: { ...nocturne, logoUrl: "/demo-brands/nocturne/logo.png" },
      images: buildImages("nocturne"),
      products: ["Night One", "Studio Pro", "Pulse Buds"],
    },
  ];
}

function buildAllBrands(): DemoBrandInput[] {
  return [...buildBrands(), ...DEMO_BRAND_KITS];
}

const ASSET_ORIGIN = "https://flock.example";

function toKebab(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function blocksOfType(doc: EmailDocument, type: string) {
  return Object.values(doc).filter((block) => block.type === type);
}

function sectionIdsOf(doc: EmailDocument): string[] {
  return doc.root.childrenIds;
}

function footerJsonOf(doc: EmailDocument): string {
  const sectionIds = sectionIdsOf(doc);
  const footerId = sectionIds[sectionIds.length - 1];
  return JSON.stringify(Object.values(doc).filter((block) => block.parentId === footerId));
}

/*
  A layout fingerprint: each section's shape as "rows x columns" or leaf types.
*/
function structureOf(doc: EmailDocument): string {
  return sectionIdsOf(doc)
    .map((sectionId) =>
      doc[sectionId].childrenIds
        .map((childId) => {
          const child = doc[childId];
          return child.type === "row" ? `row${child.childrenIds.length}` : child.type;
        })
        .join(","),
    )
    .join("|");
}


/*
  The color actually painted behind a block: the nearest ancestor (or the
  block itself) with a background, falling back to the content background.
*/
function backgroundBehind(doc: EmailDocument, block: Block): string {
  const globals = { ...DEFAULT_GLOBAL_STYLES, ...(doc.root.type === "root" ? doc.root.properties.globals : {}) };
  let current: Block | undefined = block;
  while (current !== undefined && current.type !== "root") {
    const properties = current.properties as { backgroundColor?: string; innerBackgroundColor?: string };
    const color = current.type === "section" ? properties.innerBackgroundColor : properties.backgroundColor;
    if (color !== undefined) {
      return color;
    }
    current = current.parentId === null ? undefined : doc[current.parentId];
  }
  return globals.contentBackgroundColor;
}

type ColoredRun = { text: string; color: string; isLarge: boolean };

function coloredRunsOf(doc: EmailDocument, block: Block): ColoredRun[] {
  const globals = { ...DEFAULT_GLOBAL_STYLES, ...(doc.root.type === "root" ? doc.root.properties.globals : {}) };
  if (block.type === "link") {
    return [{ text: block.properties.text, color: block.properties.textColor ?? globals.linkTextColor, isLarge: false }];
  }
  if (block.type !== "text") {
    return [];
  }
  return block.properties.text.content.flatMap((node) => {
    const nodeColor =
      block.properties.textColor ??
      (node.type === "heading" ? globals[`heading${node.attrs.level}TextColor`] : globals.paragraphTextColor);
    return (node.content ?? []).flatMap((inline) => {
      if (inline.type !== "text") {
        return [];
      }
      const style = inline.marks?.find((mark) => mark.type === "textStyle");
      const isLink = inline.marks?.some((mark) => mark.type === "link") === true;
      const color = style?.type === "textStyle" && style.attrs.color !== undefined ? style.attrs.color : isLink ? globals.linkTextColor : nodeColor;
      const size = style?.type === "textStyle" && style.attrs.fontSize !== undefined ? parseInt(style.attrs.fontSize, 10) : node.type === "heading" ? 24 : 14;
      return [{ text: inline.text, color, isLarge: node.type === "heading" && size >= 18 }];
    });
  });
}

function contrastOf(foreground: string, background: string): number {
  return getContrastRatio({ foreground, background }) ?? 1;
}

function photoSourcesOf(doc: EmailDocument): string[] {
  return Object.values(doc).flatMap((block) => {
    if (block.type === "image") {
      return block.properties.role === "logo" ? [] : [block.properties.src];
    }
    if (block.type === "section" || block.type === "column" || block.type === "row") {
      return block.properties.backgroundImageUrl === undefined ? [] : [block.properties.backgroundImageUrl];
    }
    return [];
  });
}

describe("buildDemoDrafts", () => {
  for (const brand of buildAllBrands()) {
    describe(brand.name, () => {
      const drafts = buildDemoDrafts(brand, { assetOrigin: ASSET_ORIGIN });

      it("returns exactly three named drafts", () => {
        expect(drafts.map((draft) => draft.name)).toEqual(["Hero launch", "Field journal", "Season sale"]);
      });

      it("produces documents that pass the schema and integrity checks", () => {
        for (const draft of drafts) {
          expect(emailDocumentSchema.safeParse(draft.doc).success).toBe(true);
          expect(checkDocumentIntegrity(draft.doc).errors).toEqual([]);
        }
      });

      it("closes every draft with a footer carrying a Resend unsubscribe link", () => {
        for (const draft of drafts) {
          const footerJson = footerJsonOf(draft.doc);
          expect(footerJson).toContain('"href":"{{{RESEND_UNSUBSCRIBE_URL}}}"');
          expect(footerJson).not.toContain("*|UNSUB|*");
        }
      });

      it("signs every footer with the Atlanta line instead of a postal address", () => {
        for (const draft of drafts) {
          expect(footerJsonOf(draft.doc)).toContain("Made in Atlanta.");
        }
      });

      it("uses the brand's own photography and logo with absolute URLs", () => {
        const brandSources = new Set(brand.images.map((image) => `${ASSET_ORIGIN}${image.src}`));
        const expectedLogo = brand.kit.logoUrl?.startsWith("/")
          ? `${ASSET_ORIGIN}${brand.kit.logoUrl}`
          : brand.kit.logoUrl;
        for (const draft of drafts) {
          const logos = blocksOfType(draft.doc, "image").filter(
            (block) => block.type === "image" && block.properties.role === "logo",
          );
          const photos = photoSourcesOf(draft.doc);
          expect(logos.length).toBeGreaterThan(0);
          expect(logos.every((logo) => logo.type === "image" && logo.properties.src === expectedLogo)).toBe(true);
          expect(photos.length).toBeGreaterThanOrEqual(3);
          expect(photos.every((photo) => brandSources.has(photo))).toBe(true);
        }
      });

      it("keeps every text, link and button label readable on the surface it sits on", () => {
        for (const draft of drafts) {
          for (const block of Object.values(draft.doc)) {
            const background = backgroundBehind(draft.doc, block);
            for (const textRun of coloredRunsOf(draft.doc, block)) {
              const minimum = textRun.isLarge ? 3 : 4.5;
              expect(
                contrastOf(textRun.color, background),
                `${draft.name}: "${textRun.text}" ${textRun.color} on ${background}`,
              ).toBeGreaterThanOrEqual(minimum);
            }
            if (block.type === "button") {
              const fill = block.properties.backgroundColor ?? background;
              expect(
                contrastOf(block.properties.textColor ?? "#ffffff", fill),
                `${draft.name}: button "${block.properties.label}"`,
              ).toBeGreaterThanOrEqual(4.5);
            }
          }
        }
      });

      it("spans the hero photo across the full content width", () => {
        const doc = drafts[0].doc;
        /*
          Header first, hero photo second.
        */
        const heroSection = doc[doc.root.childrenIds[1]];
        expect(heroSection?.type).toBe("section");
        if (heroSection?.type !== "section") {
          return;
        }
        expect([heroSection.properties.paddingLeft, heroSection.properties.paddingRight]).toEqual([0, 0]);
        const contentWidth = doc.root.type === "root" ? doc.root.properties.globals?.contentWidth : undefined;
        const heroImage = heroSection.childrenIds.map((id) => doc[id]).find((block) => block.type === "image");
        const isPaintedEdgeToEdge = heroSection.properties.backgroundSize === "cover";
        const isFullWidthImage = heroImage?.type === "image" && heroImage.properties.width === contentWidth;
        expect(isPaintedEdgeToEdge || isFullWidthImage).toBe(true);
      });

      it("gives each draft its own dominant surface color", () => {
        const surfaces = drafts.map((draft) => {
          const sections = draft.doc.root.childrenIds.map((id) => draft.doc[id]);
          const colors = sections.flatMap((block) =>
            block.type === "section" && block.properties.innerBackgroundColor !== undefined
              ? [block.properties.innerBackgroundColor]
              : [],
          );
          return [...new Set(colors)].sort().join(",");
        });
        expect(new Set(surfaces).size).toBe(3);
      });

      it("names the brand's products in the copy", () => {
        /*
          Photographed products lead the copy, in shot order: product, detail,
          then lifestyle shots of a named product.
        */
        const photographedNames = (["product", "detail", "lifestyle", "hero"] as const).flatMap((role) =>
          brand.images.flatMap((image) => (image.role === role && image.label !== undefined ? [image.label] : [])),
        );
        const expectedName = photographedNames[1] ?? brand.products[1];
        for (const draft of drafts) {
          expect(JSON.stringify(draft.doc)).toContain(expectedName);
        }
      });

      it("never shows the same photo twice in one draft", () => {
        for (const draft of drafts) {
          const photos = photoSourcesOf(draft.doc);
          expect(photos, draft.name).toEqual([...new Set(photos)]);
        }
      });

      it("links each photo of a named product to that product's page", () => {
        const labelBySource = new Map<string, string>(
          brand.images.flatMap((image): [string, string][] =>
            image.label !== undefined ? [[`${ASSET_ORIGIN}${image.src}`, image.label]] : [],
          ),
        );
        for (const draft of drafts) {
          for (const block of blocksOfType(draft.doc, "image")) {
            if (block.type !== "image") {
              continue;
            }
            const label = labelBySource.get(block.properties.src);
            if (label === undefined || block.properties.href === undefined) {
              continue;
            }
            if (!block.properties.href.includes("/products/")) {
              continue;
            }
            expect(block.properties.href, `${draft.name}: ${label}`).toMatch(new RegExp(`/products/${toKebab(label)}$`));
          }
        }
      });

      it("keeps header navigation free of underlines", () => {
        const doc = drafts[0].doc;
        const headerBlocks = Object.values(doc).filter((block) => {
          let current: Block | undefined = block;
          while (current !== undefined && current.parentId !== null && current.parentId !== "root") {
            current = doc[current.parentId];
          }
          return current?.id === doc.root.childrenIds[0];
        });
        expect(JSON.stringify(headerBlocks.filter((block) => block.type === "text"))).not.toContain('"type":"link"');
        const navLinks = headerBlocks.filter((block) => block.type === "link");
        expect(navLinks.length).toBeGreaterThan(0);
        expect(navLinks.every((block) => block.type === "link" && block.properties.isUnderlined === false)).toBe(true);
      });

      it("gives each draft a structurally different layout", () => {
        const structures = drafts.map((draft) => structureOf(draft.doc));
        expect(new Set(structures).size).toBe(3);
      });

      it("is deterministic for the same brand", () => {
        expect(buildDemoDrafts(brand, { assetOrigin: ASSET_ORIGIN })).toEqual(drafts);
      });
    });
  }

  it("keeps site-relative image paths relative when no asset origin is given", () => {
    const [brand] = buildBrands();
    const [draft] = buildDemoDrafts(brand);
    const sources = blocksOfType(draft.doc, "image").flatMap((block) =>
      block.type === "image" ? [block.properties.src] : [],
    );
    expect(sources.every((src) => src.startsWith("/demo-brands/tidewater/"))).toBe(true);
  });

  it("gives different brands different block ids", () => {
    const [first, second] = buildBrands();
    const firstIds = new Set(Object.keys(buildDemoDrafts(first)[0].doc));
    const secondIds = Object.keys(buildDemoDrafts(second)[0].doc).filter((id) => id !== "root");
    expect(secondIds.some((id) => !firstIds.has(id))).toBe(true);
  });
});
