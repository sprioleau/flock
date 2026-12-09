import {
  checkDocumentIntegrity,
  DEFAULT_GLOBAL_STYLES,
  DISPLAY_HEADLINE_FLOOR_FONT_SIZE,
  emailDocumentSchema,
  estimateHeadlineLineCount,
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

/*
  Font sizes of a text block's runs, with the heading default for unsized runs.
*/
function runSizesOf(block: Block): number[] {
  if (block.type !== "text") {
    return [];
  }
  return block.properties.text.content.flatMap((node) =>
    (node.content ?? []).flatMap((inline) => {
      if (inline.type !== "text") {
        return [];
      }
      const style = inline.marks?.find((mark) => mark.type === "textStyle");
      return [style?.type === "textStyle" && style.attrs.fontSize !== undefined ? parseInt(style.attrs.fontSize, 10) : 32];
    }),
  );
}

/*
  The section a block belongs to.
*/
function sectionOf(doc: EmailDocument, block: Block): string | undefined {
  let current: Block | undefined = block;
  while (current !== undefined && current.parentId !== null && current.parentId !== "root") {
    current = doc[current.parentId];
  }
  return current?.type === "section" ? current.id : undefined;
}

/*
  Every action the reader can take: button labels, link blocks and linked
  text. Chrome is left out: the footer's legal links and the masthead's
  navigation (any section carrying the logo).
*/
function actionLabelsOf(doc: EmailDocument): string[] {
  const sectionIds = sectionIdsOf(doc);
  const footerId = sectionIds[sectionIds.length - 1];
  const chromeIds = new Set([
    footerId,
    ...Object.values(doc).flatMap((block) =>
      block.type === "image" && block.properties.role === "logo" ? [sectionOf(doc, block)] : [],
    ),
  ]);
  return Object.values(doc).flatMap((block) => {
    if (chromeIds.has(sectionOf(doc, block))) {
      return [];
    }
    if (block.type === "button") {
      return [block.properties.label];
    }
    if (block.type === "link") {
      return [block.properties.text];
    }
    if (block.type === "text") {
      return block.properties.text.content.flatMap((node) =>
        (node.content ?? []).flatMap((inline) =>
          inline.type === "text" && inline.marks?.some((mark) => mark.type === "link") === true ? [inline.text] : [],
        ),
      );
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

      it("opens the launch draft with type set on the photo, readable over its scrim", () => {
        const doc = drafts[0].doc;
        const hero = doc[doc.root.childrenIds[1]];
        expect(hero?.type).toBe("section");
        if (hero?.type !== "section") {
          return;
        }
        expect(hero.properties.backgroundImageUrl).toBeDefined();
        const overlay = hero.properties.backgroundOverlay;
        expect(overlay).toBeDefined();
        if (overlay === undefined) {
          return;
        }
        /*
          The scrim is strong enough to quiet the photo, and every word on it
          reads on the solid scrim color clients fall back to.
        */
        expect(overlay.opacity).toBeGreaterThanOrEqual(0.4);
        const texts = hero.childrenIds.map((id) => doc[id]).filter((block) => block.type === "text");
        expect(texts.length).toBeGreaterThanOrEqual(3);
        for (const text of texts) {
          for (const textRun of coloredRunsOf(doc, text)) {
            expect(contrastOf(textRun.color, overlay.color), textRun.text).toBeGreaterThanOrEqual(4.5);
          }
        }
        const [eyebrow] = texts;
        expect(eyebrow?.type === "text" && eyebrow.properties.textTransform).toBe("uppercase");
        expect(eyebrow?.type === "text" && (eyebrow.properties.letterSpacing ?? 0)).toBeGreaterThanOrEqual(2);
      });

      it("sets every draft's headline at display scale with tight leading", () => {
        for (const draft of drafts) {
          const headlines = blocksOfType(draft.doc, "text").flatMap((block) =>
            block.type === "text" && block.properties.text.content.some((node) => node.type === "heading" && node.attrs.level === 1)
              ? [block]
              : [],
          );
          expect(headlines, draft.name).toHaveLength(1);
          const [headline] = headlines;
          if (headline?.type !== "text") {
            return;
          }
          const size = Math.max(...runSizesOf(headline));
          /*
            At least the display floor (about 2x the 16px body), and fitted
            so it holds three lines in the narrowest headline column the
            drafts use (600px less 48px a side).
          */
          expect(size, draft.name).toBeGreaterThanOrEqual(DISPLAY_HEADLINE_FLOOR_FONT_SIZE);
          const text = headline.properties.text.content
            .flatMap((node) => node.content ?? [])
            .map((inline) => (inline.type === "text" ? inline.text : ""))
            .join("");
          expect(estimateHeadlineLineCount({ text, fontSize: size, measure: 504 }), draft.name).toBeLessThanOrEqual(3);
          expect(headline.properties.lineHeight ?? 1.3, draft.name).toBeLessThanOrEqual(1.15);
        }
      });

      it("sets small labels as tracked caps, never as copy typed in capitals", () => {
        for (const draft of drafts) {
          const eyebrows = blocksOfType(draft.doc, "text").filter(
            (block) => block.type === "text" && block.properties.textTransform === "uppercase",
          );
          expect(eyebrows.length, draft.name).toBeGreaterThanOrEqual(2);
          for (const block of eyebrows) {
            expect(block.type === "text" && (block.properties.letterSpacing ?? 0), draft.name).toBeGreaterThanOrEqual(2);
          }
          for (const block of blocksOfType(draft.doc, "text")) {
            if (block.type !== "text" || block.properties.textTransform === "uppercase") {
              continue;
            }
            for (const node of block.properties.text.content) {
              for (const inline of node.content ?? []) {
                if (inline.type !== "text" || !/[a-z]/i.test(inline.text) || inline.text.trim().split(/\s+/).length < 2) {
                  continue;
                }
                expect(inline.text, `${draft.name}: hand-capitalized label`).not.toBe(inline.text.toUpperCase());
              }
            }
          }
        }
      });

      it("repeats one action verb across each draft's buttons and links", () => {
        for (const draft of drafts) {
          const actions = actionLabelsOf(draft.doc);
          expect(actions.length, draft.name).toBeGreaterThanOrEqual(2);
          const verbs = new Set(actions.map((label) => label.trim().split(/\s+/)[0]?.toLowerCase()));
          expect([...verbs], `${draft.name}: ${actions.join(" | ")}`).toHaveLength(1);
        }
      });

      it("keeps one ground or changes it by a clear band, never a near-identical tint", () => {
        for (const draft of drafts) {
          const surfaces = sectionIdsOf(draft.doc).map((sectionId) => {
            const section = draft.doc[sectionId];
            if (section?.type !== "section") {
              return undefined;
            }
            return section.properties.backgroundOverlay?.color ?? section.properties.innerBackgroundColor;
          });
          surfaces.forEach((surface, index) => {
            const previous = surfaces[index - 1];
            if (index === 0 || surface === undefined || previous === undefined || surface === previous) {
              return;
            }
            expect(contrastOf(surface, previous), `${draft.name}: ${previous} then ${surface}`).toBeGreaterThanOrEqual(1.4);
          });
        }
      });

      it("never stacks two sections with the same layout signature", () => {
        for (const draft of drafts) {
          const signatures = structureOf(draft.doc).split("|");
          signatures.forEach((signature, index) => {
            expect(signature, `${draft.name} section ${index}`).not.toBe(signatures[index - 1]);
          });
        }
      });

      it("cuts at least one photo to a shape", () => {
        const shapes = drafts.flatMap((draft) =>
          blocksOfType(draft.doc, "image").flatMap((block) =>
            block.type === "image" && block.properties.shape !== undefined ? [block.properties.shape] : [],
          ),
        );
        expect(shapes.length).toBeGreaterThan(0);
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

  it("steps a long product-name headline down from 48px, and keeps short ones at full size", () => {
    function headlineSizeOf(doc: EmailDocument): number {
      const headline = blocksOfType(doc, "text").find(
        (block) =>
          block.type === "text" &&
          block.properties.text.content.some((node) => node.type === "heading" && node.attrs.level === 1),
      );
      return headline === undefined ? 0 : Math.max(...runSizesOf(headline));
    }
    const patagonia = DEMO_BRAND_KITS.find((kit) => kit.slug === "patagonia");
    expect(patagonia).toBeDefined();
    if (patagonia === undefined) {
      return;
    }
    const [, journal, sale] = buildDemoDrafts(patagonia, { assetOrigin: ASSET_ORIGIN });
    /*
      "The making of Lightweight Synchilla® Snap-T® Pullover" ran to four
      lines at 48px.
    */
    expect(headlineSizeOf(journal.doc)).toBeLessThan(48);
    expect(headlineSizeOf(sale.doc)).toBe(64);
  });

  it("gives different brands different block ids", () => {
    const [first, second] = buildBrands();
    const firstIds = new Set(Object.keys(buildDemoDrafts(first)[0].doc));
    const secondIds = Object.keys(buildDemoDrafts(second)[0].doc).filter((id) => id !== "root");
    expect(secondIds.some((id) => !firstIds.has(id))).toBe(true);
  });
});
