import { describe, expect, it } from "vitest";
import { z } from "zod";
import { applyOperation } from "../operations/apply";
import type { GlobalStyles } from "../schema/globals";
import type { RandomFn } from "../schema/ids";
import type { TextDoc } from "../schema/text";
import { estimateFillRowRatios } from "../render/estimate-fill-row";
import { renderToHTML } from "../render/render-to-html";
import {
  BAND_MIN_CONTRAST,
  getSurfaceContrast,
  resolveSurfaceGlobals,
  resolveSurfacePalette,
  SURFACE_TEXT_MIN_CONTRAST,
} from "../render/surface";
import { SECTION_SPACINGS, SECTION_SURFACES, type Block } from "../schema/blocks";
import { createEmptyDocument, emailDocumentSchema, type EmailDocument } from "../store/document";
import { checkDocumentIntegrity } from "../store/integrity";
import { getSectionTemplate, SECTION_TEMPLATE_IDS, SECTION_TEMPLATES } from "./catalog";
import { chunkGalleryImages } from "./templates/image-gallery";
import {
  SECTION_CATEGORIES,
  getContentRequirements,
  getPreviewParams,
  type SectionTemplate,
} from "./types";

/*
  Deterministic LCG so ids (and therefore HTML snapshots) are stable.
*/
function createSeededRandom(seed = 7): RandomFn {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/*
  The params the CATALOG GALLERY builds from: a template's sample copy, plus
  the sample values for the params that deliberately carry no default (a
  button's destination, a nav bar, a postal address). Every test below that
  asks what a template LOOKS like builds this way — which is why undefaulting
  those params left the HTML snapshots byte-identical.
*/
function parseDemoParams(
  template: SectionTemplate,
  overrides: Record<string, unknown> = {},
): unknown {
  return template.paramsSchema.parse({ ...getPreviewParams(template), ...overrides });
}

/*
  Build a template with default params into an empty document.
*/
function scaffoldIntoEmptyDocument(template: SectionTemplate, seed = 7): EmailDocument {
  const params: unknown = parseDemoParams(template, {});
  const built = template.build({ params, random: createSeededRandom(seed) });
  const result = applyOperation(createEmptyDocument(), {
    name: "addSection",
    section: built.section,
    index: 0,
    children: built.children,
  });
  expect(result.isOk).toBe(true);
  if (!result.isOk) throw new Error("unreachable");
  return result.doc;
}

/*
  Theme fixtures mirroring the app's Classic Light / Midnight brand-kit
  variations — the theme-native contract: the SAME scaffolded section must
  take ALL its colors/fonts from whichever globals the document carries.
*/
const CLASSIC_LIGHT: GlobalStyles = {
  emailBackgroundColor: "#eef1f6",
  contentBackgroundColor: "#ffffff",
  buttonBackgroundColor: "#3730a3",
  buttonTextColor: "#ffffff",
  heading1TextColor: "#111827",
  heading2TextColor: "#111827",
  heading3TextColor: "#111827",
  paragraphTextColor: "#374151",
  linkTextColor: "#3730a3",
  dividerColor: "#e5e7eb",
};

const MIDNIGHT: GlobalStyles = {
  emailBackgroundColor: "#0b1120",
  contentBackgroundColor: "#151c2c",
  buttonBackgroundColor: "#38bdf8",
  buttonTextColor: "#0b1120",
  heading1TextColor: "#f8fafc",
  heading2TextColor: "#f8fafc",
  heading3TextColor: "#f8fafc",
  paragraphTextColor: "#cbd5e1",
  linkTextColor: "#7dd3fc",
  dividerColor: "#2b3548",
};

function withGlobals(doc: EmailDocument, globals: GlobalStyles): EmailDocument {
  const result = applyOperation(doc, { name: "applyTheme", globals });
  expect(result.isOk).toBe(true);
  if (!result.isOk) throw new Error("unreachable");
  return result.doc;
}

/*
  Property keys the templates must NEVER emit — themes own these.
*/
const THEME_OWNED_PROPERTY_KEYS = [
  "textColor",
  "backgroundColor",
  "innerBackgroundColor",
  "outerBackgroundColor",
  "color",
  "borderColor",
  "borderRadius",
  "borderSize",
  "fontFamily",
  "horizontalPadding",
  "verticalPadding",
  "thickness",
  "paddingTop",
  "paddingBottom",
  "paddingLeft",
  "paddingRight",
] as const;

describe("the section catalog", () => {
  it("ships the forty-one templates, in composition order with variations beside their base", () => {
    expect(SECTION_TEMPLATE_IDS).toEqual([
      "header",
      "header-centered",
      "hero",
      "hero-split",
      "hero-overlay",
      "hero-corner",
      "hero-arch",
      "hero-collage",
      "hero-inset",
      "hero-type",
      "headline-product",
      "feature-columns",
      "feature-list",
      "steps",
      "deadline-cards",
      "article",
      "letter",
      "image-gallery",
      "image-mosaic",
      "image-mosaic-flip",
      "image-trio",
      "image-rows",
      "circle-list",
      "numbered-grid",
      "cta",
      "link-index",
      "offer",
      "product",
      "product-grid",
      "pricing",
      "comparison",
      "code-sample",
      "testimonial",
      "testimonial-columns",
      "quote-band",
      "quote-portrait",
      "stats",
      "stats-grid",
      "footer",
      "footer-social",
      "footer-detailed",
    ]);
  });

  it("gives every template a category, a one-sentence useWhen, and a resolvable id", () => {
    for (const template of SECTION_TEMPLATES) {
      expect(SECTION_CATEGORIES).toContain(template.category);
      expect(template.useWhen.trim().length).toBeGreaterThan(20);
      /*
        One crisp sentence: a single terminal period.
      */
      expect(template.useWhen.trim().split(". ")).toHaveLength(1);
      expect(getSectionTemplate(template.id)).toBe(template);
    }
    expect(getSectionTemplate("promo-code")).toBeUndefined();
  });

  it("defaults every params field: parse({}) yields a complete params object", () => {
    for (const template of SECTION_TEMPLATES) {
      expect(template.paramsSchema.safeParse({}).success).toBe(true);
    }
  });
});

describe.each(SECTION_TEMPLATES.map((template) => [template.id, template] as const))(
  "template %s",
  (_id, template) => {
    it("builds a document that passes the full schema and the integrity checker", () => {
      const doc = scaffoldIntoEmptyDocument(template);
      expect(emailDocumentSchema.safeParse(doc).success).toBe(true);
      expect(checkDocumentIntegrity(doc).errors).toEqual([]);
    });

    it("emits only theme-native blocks: no theme-owned property overrides, no color/font marks", () => {
      const params: unknown = parseDemoParams(template, {});
      const built = template.build({ params, random: createSeededRandom() });
      /*
        The one structural exception: type set on a scrimmed background photo
        sits on the photo, not on the theme's surface, so its ink is paired
        with the scrim. Only text in a section that carries an overlay may
        set textColor.
      */
      const isOnScrim = built.section.properties.backgroundOverlay !== undefined;
      /*
        Surface and spacing ROLES are allowed — they name an intent the theme
        resolves — but only from the closed role vocabulary, never a color.
      */
      const { surface, spacing } = built.section.properties;
      if (surface !== undefined) expect(SECTION_SURFACES).toContain(surface);
      if (spacing !== undefined) expect(SECTION_SPACINGS).toContain(spacing);
      /*
        The second: a column's side padding and a fixed-aspect tile's gutters are part of its layout's
        geometry (a mosaic's sides only meet with known gaps), so an image
        with an aspect may set its own padding.
      */
      const isTileGutter = (block: Block, key: string): boolean =>
        block.type === "image" && (block.properties.aspect !== undefined || block.properties.fillRow !== undefined) && key.startsWith("padding");
      const isColumnGutter = (block: Block, key: string): boolean =>
        block.type === "column" && (key === "paddingLeft" || key === "paddingRight");
      for (const block of [built.section, ...built.children]) {
        const propertyKeys = Object.keys(block.properties).filter(
          (key) =>
            !(isOnScrim && block.type === "text" && key === "textColor") &&
            !isTileGutter(block, key) &&
            !isColumnGutter(block, key),
        );
        for (const themeOwnedKey of THEME_OWNED_PROPERTY_KEYS) {
          expect(propertyKeys).not.toContain(themeOwnedKey);
        }
        if (block.type === "text") {
          const doc: TextDoc = block.properties.text;
          for (const node of doc.content) {
            for (const inline of node.content ?? []) {
              if (inline.type !== "text") continue;
              for (const mark of inline.marks ?? []) {
                /*
                  fontSize-only textStyle marks are allowed (structural small
                  print); colors and font families belong to the theme.
                */
                if (mark.type === "textStyle") {
                  expect(mark.attrs.color).toBeUndefined();
                  expect(mark.attrs.fontFamily).toBeUndefined();
                }
                expect(mark.type).not.toBe("highlight");
              }
            }
          }
        }
      }
    });

    it("gives every image a placehold.co PNG src and non-empty alt text", () => {
      const params: unknown = parseDemoParams(template, {});
      const built = template.build({ params, random: createSeededRandom() });
      for (const block of built.children) {
        if (block.type !== "image") continue;
        expect(block.properties.src).toMatch(/^https:\/\/placehold\.co\/\d+x\d+\.png$/);
        expect(block.properties.alt.trim().length).toBeGreaterThan(0);
      }
    });

    it("renders default-params HTML that matches its snapshot", async () => {
      const doc = scaffoldIntoEmptyDocument(template);
      const html = await renderToHTML(doc, { isPretty: true });
      expect(html).toMatchSnapshot();
    });

    it("is theme-native: the SAME build restyles fully under Classic Light and Midnight", async () => {
      const doc = scaffoldIntoEmptyDocument(template);
      const lightHtml = await renderToHTML(withGlobals(doc, CLASSIC_LIGHT));
      const darkHtml = await renderToHTML(withGlobals(doc, MIDNIGHT));
      /*
        The dark render must carry ZERO of the light theme's palette and
        vice versa — proof that no color was baked into the scaffold. The
        ink paired with a photo's scrim is structural (see above), so it is
        the one color allowed to appear under both themes.
      */
      const scrimInks = new Set(
        Object.values(doc).flatMap((block) =>
          block.type === "text" && block.properties.textColor !== undefined ? [block.properties.textColor] : [],
        ),
      );
      for (const lightColor of Object.values(CLASSIC_LIGHT)) {
        if (scrimInks.has(String(lightColor))) continue;
        expect(darkHtml).not.toContain(String(lightColor));
      }
      /*
        A section painted with a photo shows the photo, not the content
        background, so there the theme proves itself through the button. A
        section on a band or inverse surface proves it through the surface
        color each theme derives.
      */
      const surface = Object.values(doc).find((block) => block.type === "section")?.properties.surface;
      if (surface === "band" || surface === "inverse") {
        expect(darkHtml).toContain(resolveSurfacePalette(MIDNIGHT)[surface]);
        expect(lightHtml).toContain(resolveSurfacePalette(CLASSIC_LIGHT)[surface]);
        return;
      }
      const themeMarker = scrimInks.size > 0 ? "buttonBackgroundColor" : "contentBackgroundColor";
      expect(darkHtml).toContain(MIDNIGHT[themeMarker] as string);
      expect(lightHtml).toContain(CLASSIC_LIGHT[themeMarker] as string);
    });
  },
);

describe("template-specific structure", () => {
  it("header: logo-only when navLinks is empty; 40/60 middle-aligned split otherwise", () => {
    const header = getSectionTemplate("header")!;
    const logoOnly = header.build({
      params: parseDemoParams(header, { brandName: "Northwind", navLinks: [] }),
      random: createSeededRandom(),
    });
    expect(logoOnly.children).toHaveLength(1);
    expect(logoOnly.children[0]!.type).toBe("image");
    expect((logoOnly.children[0] as { properties: { alt: string } }).properties.alt).toBe(
      "Northwind logo",
    );

    const withNav = header.build({
      params: parseDemoParams(header, {}),
      random: createSeededRandom(),
    });
    const columns = withNav.children.filter((block) => block.type === "column");
    expect(columns.map((column) => column.properties.widthPercent)).toEqual([40, 60]);
  });

  it("article: image appears only when imageAlt is given", () => {
    const article = getSectionTemplate("article")!;
    const withoutImage = article.build({
      params: parseDemoParams(article, {}),
      random: createSeededRandom(),
    });
    expect(withoutImage.children.some((block) => block.type === "image")).toBe(false);

    const withImage = article.build({
      params: parseDemoParams(article, { imageAlt: "Team photo" }),
      random: createSeededRandom(),
    });
    expect(withImage.children.filter((block) => block.type === "image")).toHaveLength(1);
  });

  it("feature-columns: column count follows the features given (2 and 4)", () => {
    const featureColumns = getSectionTemplate("feature-columns")!;
    for (const count of [2, 4]) {
      const built = featureColumns.build({
        params: parseDemoParams(featureColumns, {
          features: Array.from({ length: count }, (_, i) => ({
            title: `Feature ${i + 1}`,
            body: `Why feature ${i + 1} matters.`,
          })),
        }),
        random: createSeededRandom(),
      });
      expect(built.children.filter((block) => block.type === "column")).toHaveLength(count);
    }
  });

  it("image-gallery: chunks 2/3/4/5/6 images into the documented row shapes", () => {
    expect(chunkGalleryImages([1, 2]).map((row) => row.length)).toEqual([2]);
    expect(chunkGalleryImages([1, 2, 3]).map((row) => row.length)).toEqual([3]);
    expect(chunkGalleryImages([1, 2, 3, 4]).map((row) => row.length)).toEqual([2, 2]);
    expect(chunkGalleryImages([1, 2, 3, 4, 5]).map((row) => row.length)).toEqual([3, 2]);
    expect(chunkGalleryImages([1, 2, 3, 4, 5, 6]).map((row) => row.length)).toEqual([3, 3]);

    const gallery = getSectionTemplate("image-gallery")!;
    const built = gallery.build({
      params: parseDemoParams(gallery, {
        images: Array.from({ length: 4 }, (_, i) => ({ alt: `Look ${i + 1}` })),
      }),
      random: createSeededRandom(),
    });
    expect(built.children.filter((block) => block.type === "row")).toHaveLength(2);
    expect(built.children.filter((block) => block.type === "image")).toHaveLength(4);
    /*
      Every tile is cropped to one proportion, so photos of different shapes
      still make an even grid.
    */
    expect(
      built.children.flatMap((block) => (block.type === "image" ? [block.properties.aspect] : [])),
    ).toEqual(["4:5", "4:5", "4:5", "4:5"]);
  });

  it("image-mosaic: one large image at 60% beside two stacked images at 40%", () => {
    const mosaic = getSectionTemplate("image-mosaic")!;
    const built = mosaic.build({
      params: mosaic.paramsSchema.parse({
        images: [{ alt: "Lead" }, { alt: "Top" }, { alt: "Bottom" }],
      }),
      random: createSeededRandom(),
    });
    /*
      No heading was given, so the section holds the mosaic row and the
      space closing it.
    */
    expect(built.section.childrenIds).toHaveLength(2);
    const blocksById = new Map(built.children.map((block) => [block.id, block]));
    const row = blocksById.get(built.section.childrenIds[0]!)!;
    expect(row.type).toBe("row");
    const columns = row.childrenIds.map((columnId) => blocksById.get(columnId)!);
    expect(
      columns.map((column) => (column.properties as { widthPercent?: number }).widthPercent),
    ).toEqual([60, 40]);
    const altsByColumn = columns.map((column) =>
      column.childrenIds.map((leafId) => (blocksById.get(leafId)!.properties as { alt: string }).alt),
    );
    expect(altsByColumn).toEqual([["Lead"], ["Top", "Bottom"]]);
    /*
      The two stacked tiles are fixed 4:3 crops; the lead fills the row, so
      it is cut to the height of the stack and the sides meet.
    */
    const imageAt = (columnIndex: number, leafIndex: number) =>
      blocksById.get(columns[columnIndex]!.childrenIds[leafIndex]!)!.properties as {
        aspect?: string;
        fillRow?: object;
        paddingTop?: number;
        paddingBottom?: number;
        paddingLeft?: number;
        paddingRight?: number;
      };
    expect(imageAt(0, 0).fillRow).toBeDefined();
    expect([imageAt(1, 0).aspect, imageAt(1, 1).aspect]).toEqual(["4:3", "4:3"]);
    /*
      One gap in every direction: across (the lead column's right padding
      plus any side padding of the pictures) and down (between the tiles).
    */
    const columnPadding = (index: number) =>
      columns[index]!.properties as { paddingLeft?: number; paddingRight?: number };
    const gapAcross =
      (columnPadding(0).paddingRight ?? -1) +
      (columnPadding(1).paddingLeft ?? -1) +
      (imageAt(0, 0).paddingRight ?? 0) +
      (imageAt(1, 0).paddingLeft ?? 0);
    const gapDown = (imageAt(1, 0).paddingBottom ?? -1) + (imageAt(1, 1).paddingTop ?? 0);
    expect(gapAcross).toBeGreaterThan(0);
    expect(gapDown).toBe(gapAcross);
    /*
      Both sides end on the same space below, so neither runs lower.
    */
    expect(imageAt(0, 0).paddingBottom ?? 0).toBe(imageAt(1, 1).paddingBottom ?? 0);
    /*
      Laid out at several content widths, the lead (its estimated crop
      included) is as tall as the stack, and the tiles are as wide as the
      column leaves them.
    */
    const doc = scaffoldIntoEmptyDocument(mosaic);
    const root = doc.root!;
    const ratios = (width: number) => {
      const sized = {
        ...doc,
        root: { ...root, properties: { ...root.properties, globals: { contentWidth: width } } },
      } as EmailDocument;
      return estimateFillRowRatios(sized);
    };
    const leadId = Object.values(doc).find((block) => block.type === "image" && block.properties.fillRow !== undefined)!.id;
    for (const width of [600, 480, 360]) {
      const ratio = ratios(width).get(leadId)!;
      const innerWidth = width - 48;
      const leadWidth = (innerWidth * 60) / 100 - gapAcross;
      const tileWidth = (innerWidth * 40) / 100;
      const stackHeight = 2 * (tileWidth * 3) / 4 + gapDown + (imageAt(1, 1).paddingBottom ?? 0);
      expect(leadWidth / ratio + (imageAt(0, 0).paddingBottom ?? 0)).toBeCloseTo(stackHeight, 1);
    }
  });

  it("image-mosaic: stacks on phones, so the lead and the tiles cannot end at different heights", async () => {
    const mosaic = getSectionTemplate("image-mosaic")!;
    const html = await renderToHTML(scaffoldIntoEmptyDocument(mosaic));
    expect(html).toContain("@media only screen and (max-width:480px)");
    /*
      Both columns take the stacking class (full width on a phone).
    */
    expect(html.match(/class="flock-stack/g)?.length).toBeGreaterThanOrEqual(2);
    /*
      Stacked, the lead sits the same distance above the tiles as the tiles
      sit from each other: the desktop gap, not the theme's 24px stack gap.
    */
    const stackedGap = Number(/\.flock-stack-tight\{margin-bottom:(\d+)px/.exec(html)?.[1]);
    const tileGap = Number(/padding-bottom:(\d+)px[^"]*"[^>]*><img[^>]*aspect-ratio:1\.33/.exec(html)?.[1]);
    expect(stackedGap).toBe(tileGap);
    expect(stackedGap).toBeGreaterThan(0);
  });

  it("image-mosaic: an optional heading leads the section, and the mosaic needs exactly three images", () => {
    const mosaic = getSectionTemplate("image-mosaic")!;
    const doc = scaffoldIntoEmptyDocument(mosaic);
    expect(checkDocumentIntegrity(doc).errors).toEqual([]);
    const section = Object.values(doc).find((block) => block.type === "section")!;
    expect(doc[section.childrenIds[0]!]!.type).toBe("text");
    expect(Object.values(doc).filter((block) => block.type === "image")).toHaveLength(3);
    expect(mosaic.paramsSchema.safeParse({ images: [{ alt: "A" }, { alt: "B" }] }).success).toBe(false);
  });

  it("footer: unsubscribe defaults to the *|UNSUB|* merge tag", () => {
    const footer = getSectionTemplate("footer")!;
    const built = footer.build({
      params: parseDemoParams(footer, {}),
      random: createSeededRandom(),
    });
    expect(JSON.stringify(built.children)).toContain("*|UNSUB|*");
    expect(built.children.some((block) => block.type === "divider")).toBe(true);
  });

  it("header-centered: logo-only when navLinks is empty; stacked centered leaves (no columns) otherwise", () => {
    const headerCentered = getSectionTemplate("header-centered")!;
    const logoOnly = headerCentered.build({
      params: parseDemoParams(headerCentered, { navLinks: [] }),
      random: createSeededRandom(),
    });
    expect(logoOnly.children).toHaveLength(1);
    expect(logoOnly.children[0]!.type).toBe("image");

    const withNav = headerCentered.build({
      params: parseDemoParams(headerCentered, {}),
      random: createSeededRandom(),
    });
    expect(withNav.children.map((block) => block.type)).toEqual(["image", "text"]);
    expect(
      (withNav.children[0] as { properties: { align?: string } }).properties.align,
    ).toBe("center");
  });

  it("hero-split: 55/45 middle-aligned split with the CTA left and the image right", () => {
    const heroSplit = getSectionTemplate("hero-split")!;
    const built = heroSplit.build({
      params: parseDemoParams(heroSplit, {}),
      random: createSeededRandom(),
    });
    const columns = built.children.filter((block) => block.type === "column");
    expect(columns.map((column) => column.properties.widthPercent)).toEqual([55, 45]);
    expect(columns.every((column) => column.properties.verticalAlign === "middle")).toBe(true);
    expect(built.children.some((block) => block.type === "button")).toBe(true);
    expect(built.children.some((block) => block.type === "image")).toBe(true);
  });

  it("feature-list: features stack vertically with dividers between (not around) them", () => {
    const featureList = getSectionTemplate("feature-list")!;
    const built = featureList.build({
      params: parseDemoParams(featureList, {}),
      random: createSeededRandom(),
    });
    /*
      3 default features → text, divider, text, divider, text.
    */
    expect(built.children.map((block) => block.type)).toEqual([
      "text",
      "divider",
      "text",
      "divider",
      "text",
    ]);
  });

  it("cta: centered text, a spacer for air, and exactly one button", () => {
    const cta = getSectionTemplate("cta")!;
    const built = cta.build({
      params: parseDemoParams(cta, {}),
      random: createSeededRandom(),
    });
    expect(built.children.map((block) => block.type)).toEqual(["text", "spacer", "button"]);
  });

  it("product: 45/55 split with a bold display price and a buy button", () => {
    const product = getSectionTemplate("product")!;
    const built = product.build({
      params: parseDemoParams(product, { price: "€39.90" }),
      random: createSeededRandom(),
    });
    const columns = built.children.filter((block) => block.type === "column");
    expect(columns.map((column) => column.properties.widthPercent)).toEqual([45, 55]);
    expect(JSON.stringify(built.children)).toContain("€39.90");
    expect(built.children.some((block) => block.type === "button")).toBe(true);
  });

  it("pricing: one ✓ line per feature and a signup button", () => {
    const pricing = getSectionTemplate("pricing")!;
    const built = pricing.build({
      params: parseDemoParams(pricing, { features: ["Everything", "And more"] }),
      random: createSeededRandom(),
    });
    const serialized = JSON.stringify(built.children);
    expect(serialized).toContain("✓  Everything");
    expect(serialized).toContain("✓  And more");
    expect(built.children.some((block) => block.type === "button")).toBe(true);
  });

  it("code-sample: emits a code block with the chosen language and a standalone docs link", () => {
    const codeSample = getSectionTemplate("code-sample")!;
    const built = codeSample.build({
      params: parseDemoParams(codeSample, { language: "python", code: "print('hi')" }),
      random: createSeededRandom(),
    });
    const codeBlock = built.children.find((block) => block.type === "code");
    expect(codeBlock).toBeDefined();
    expect((codeBlock as { properties: { language: string } }).properties.language).toBe("python");
    expect(built.children.some((block) => block.type === "link")).toBe(true);
  });

  it("testimonial-columns: one column per quote (2 and 3)", () => {
    const testimonialColumns = getSectionTemplate("testimonial-columns")!;
    for (const count of [2, 3]) {
      const built = testimonialColumns.build({
        params: parseDemoParams(testimonialColumns, {
          testimonials: Array.from({ length: count }, (_, i) => ({
            quote: `Quote ${i + 1}`,
            attribution: `Person ${i + 1}`,
          })),
        }),
        random: createSeededRandom(),
      });
      expect(built.children.filter((block) => block.type === "column")).toHaveLength(count);
    }
  });

  it("footer-social: social links plus a standalone centered unsubscribe link block", () => {
    const footerSocial = getSectionTemplate("footer-social")!;
    const built = footerSocial.build({
      params: parseDemoParams(footerSocial, {}),
      random: createSeededRandom(),
    });
    const linkBlock = built.children.find((block) => block.type === "link");
    expect(linkBlock).toBeDefined();
    const linkProperties = (linkBlock as { properties: { text: string; href: string; align?: string } })
      .properties;
    expect(linkProperties.text).toBe("Unsubscribe");
    expect(linkProperties.href).toBe("*|UNSUB|*");
    expect(linkProperties.align).toBe("center");
    expect(built.children.some((block) => block.type === "divider")).toBe(true);
  });

  it("footer-detailed: 60/40 columns and both unsubscribe + preferences merge tags", () => {
    const footerDetailed = getSectionTemplate("footer-detailed")!;
    const built = footerDetailed.build({
      params: parseDemoParams(footerDetailed, {}),
      random: createSeededRandom(),
    });
    const columns = built.children.filter((block) => block.type === "column");
    expect(columns.map((column) => column.properties.widthPercent)).toEqual([60, 40]);
    const serialized = JSON.stringify(built.children);
    expect(serialized).toContain("*|UNSUB|*");
    expect(serialized).toContain("*|UPDATE_PROFILE|*");
  });
});

/*
  THE SECOND HALF OF THE FABRICATION FIX.

  `contentRequirements` stops a section being KEPT on the strength of its own
  sample copy, and it deliberately does not require the chrome: requiring a
  postal address or a button label would drop nearly every hero and every
  footer, and a footer carries the unsubscribe link.

  So the chrome takes the other route. A param that names a PLACE — a
  destination to click through to, a street to post a letter to — carries no
  default at all, and `build` renders that element only when the caller
  supplied one. A hero nobody gave a call to action shows no button; a footer
  nobody gave an address shows no address line. Nothing is invented, and
  nothing legally required is dropped.

  The two literals below are the shipped incident itself: a footer naming a
  street nobody occupies, and a button pointing at a domain nobody owns.
*/
const SAMPLE_POSTAL_ADDRESS = "123 Market Street";
const UNOWNED_DESTINATION_DOMAIN = "example.com";

/*
  ONE INSTANCE IS KNOWINGLY STILL STANDING, and it is named here rather than
  quietly left out of the sweep below.

  Both header variants default `navLinks` to three example.com destinations —
  the same defect. Undefaulting it was tried and reverted on evidence: with no
  links to show, `header` and `header-centered` emit the same blocks, and
  createDraft's guarantee that several drafts in one call are genuinely
  different collapsed to two drafts separated only by the logo's alignment.
  The nav bar needs diversification to gain another axis to vary before its
  default can go, which is a different piece of work.
*/
const TEMPLATES_STILL_DEFAULTING_A_DESTINATION: readonly string[] = ["header", "header-centered"];

/*
  Rewrite one sample value into something only the CALLER could have written,
  keeping its shape. Recursing rather than special-casing each list element
  type is what lets the sweep below need no per-template fixture.
*/
function toCallerSuppliedShape(value: unknown, label: string): unknown {
  if (typeof value === "string") {
    return `Caller supplied ${label}`;
  }
  if (Array.isArray(value)) {
    return value.map((entry, index) => toCallerSuppliedShape(entry, `${label} ${index}`));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        toCallerSuppliedShape(entry, `${label} ${key}`),
      ]),
    );
  }
  return value;
}

/*
  Exactly the params a real caller had to supply to keep this template, and
  not one more — the shape a composed draft actually reaches `build` with.
*/
function toRequiredParamsOnly(template: SectionTemplate): Record<string, unknown> {
  const sample = z.record(z.string(), z.unknown()).parse(template.paramsSchema.parse({}));
  const requirements = getContentRequirements(template);
  const params: Record<string, unknown> = {};
  for (const copyParam of requirements.copyParams) {
    params[copyParam] = `Caller supplied ${copyParam}`;
  }
  for (const listParam of requirements.listParams) {
    params[listParam.param] = z
      .array(z.unknown())
      .parse(sample[listParam.param])
      .slice(0, listParam.minimumCount)
      .map((entry, index) => toCallerSuppliedShape(entry, `${listParam.param} ${index}`));
  }
  return params;
}

describe("a section built from only the content its caller supplied", () => {
  const sweptTemplates = SECTION_TEMPLATES.filter(
    (template) => !TEMPLATES_STILL_DEFAULTING_A_DESTINATION.includes(template.id),
  );

  it.each(sweptTemplates.map((template) => [template.id, template] as const))(
    "%s: invents no destination and no postal address, and still says the caller's words",
    (_id, template) => {
      const suppliedParams = toRequiredParamsOnly(template);
      const params: unknown = template.paramsSchema.parse(suppliedParams);
      const built = template.build({ params, random: createSeededRandom() });
      const serialized = JSON.stringify([built.section, ...built.children]);

      expect(serialized).not.toContain(UNOWNED_DESTINATION_DOMAIN);
      expect(serialized).not.toContain(SAMPLE_POSTAL_ADDRESS);

      expect(built.children.length).toBeGreaterThan(0);
      for (const value of Object.values(suppliedParams)) {
        if (typeof value === "string") {
          expect(serialized).toContain(value);
        }
      }
    },
  );
});

describe("chrome the caller did not supply is left out, not invented", () => {
  /*
    Build one template from exactly these params, with stable ids.
  */
  function buildFrom(templateId: string, params: Record<string, unknown>) {
    const template = getSectionTemplate(templateId)!;
    const parsed: unknown = template.paramsSchema.parse(params);
    return template.build({ params: parsed, random: createSeededRandom() });
  }

  const HERO_COPY = { headline: "About Wes Bos", body: "Web developer and teacher." };

  it.each([
    ["hero", HERO_COPY],
    ["hero-split", HERO_COPY],
    ["hero-overlay", HERO_COPY],
    ["headline-product", HERO_COPY],
    ["product", { name: "No. 4 smoother", description: "A hand plane.", price: "$210" }],
    ["pricing", { planName: "Pro", price: "$29", pricePeriod: "per month", features: ["One"] }],
  ] as const)("%s: no button at all when the plan named no call to action", (templateId, copy) => {
    const built = buildFrom(templateId, { ...copy });
    expect(built.children.some((block) => block.type === "button")).toBe(false);
    /*
      …and the section is still worth having: its real copy is all there.
    */
    const serialized = JSON.stringify(built.children);
    for (const value of Object.values(copy)) {
      if (typeof value === "string") expect(serialized).toContain(value);
    }
  });

  it.each([
    ["hero", HERO_COPY],
    ["hero-split", HERO_COPY],
    ["hero-overlay", HERO_COPY],
    ["headline-product", HERO_COPY],
    ["product", { name: "No. 4 smoother", description: "A hand plane.", price: "$210" }],
    ["pricing", { planName: "Pro", price: "$29", pricePeriod: "per month", features: ["One"] }],
  ] as const)("%s: renders the button when the caller supplied both halves", (templateId, copy) => {
    const built = buildFrom(templateId, {
      ...copy,
      ctaLabel: "See the plane",
      ctaHref: "https://ashgrove-toolworks.example/planes",
    });
    const button = built.children.find((block) => block.type === "button");
    expect(button).toBeDefined();
    expect(JSON.stringify(button)).toContain("https://ashgrove-toolworks.example/planes");
  });

  it.each(["hero", "hero-split", "hero-overlay", "headline-product"] as const)(
    "%s: half a call to action is still no button — a label with nowhere to go is a dead button",
    (templateId) => {
      expect(
        buildFrom(templateId, { ...HERO_COPY, ctaLabel: "Get in touch" }).children.some(
          (block) => block.type === "button",
        ),
      ).toBe(false);
      expect(
        buildFrom(templateId, { ...HERO_COPY, ctaHref: "https://wesbos.com" }).children.some(
          (block) => block.type === "button",
        ),
      ).toBe(false);
    },
  );

  it.each(["footer", "footer-social"] as const)(
    "%s: the company line stands alone when no postal address was supplied",
    (templateId) => {
      const params =
        templateId === "footer"
          ? { companyName: "Wes Bos" }
          : { companyName: "Wes Bos", socialLinks: [{ label: "X", href: "https://x.com/wesbos" }] };
      const withoutAddress = JSON.stringify(buildFrom(templateId, params).children);
      expect(withoutAddress).toContain("Wes Bos");
      expect(withoutAddress).not.toContain("·  ");
      expect(withoutAddress).not.toContain("Wes Bos · ");

      const withAddress = JSON.stringify(
        buildFrom(templateId, { ...params, address: "17 Hawthorn Lane, Hamilton ON" }).children,
      );
      expect(withAddress).toContain("Wes Bos · 17 Hawthorn Lane, Hamilton ON");
    },
  );

  it("footer-detailed: no address paragraph when none was supplied, and the columns still stand", () => {
    const params = {
      companyName: "Wes Bos",
      links: [{ label: "Courses", href: "https://wesbos.com/courses" }],
    };
    const built = buildFrom("footer-detailed", params);
    const serialized = JSON.stringify(built.children);
    expect(serialized).not.toContain(SAMPLE_POSTAL_ADDRESS);
    expect(serialized).toContain("Wes Bos");
    expect(serialized).toContain("Courses");
    /*
      The unsubscribe merge tag is legally required chrome and never dropped.
    */
    expect(serialized).toContain("*|UNSUB|*");
    expect(built.children.filter((block) => block.type === "column")).toHaveLength(2);

    const withAddress = JSON.stringify(
      buildFrom("footer-detailed", { ...params, address: "17 Hawthorn Lane" }).children,
    );
    expect(withAddress).toContain("17 Hawthorn Lane");
  });

  it("footer: no secondary-links row when the caller named no links", () => {
    const serialized = JSON.stringify(buildFrom("footer", { companyName: "Wes Bos" }).children);
    expect(serialized).not.toContain("Privacy");
    expect(serialized).not.toContain("Terms");
    /*
      The unsubscribe link is legally required chrome and never dropped.
    */
    expect(serialized).toContain("*|UNSUB|*");
  });

  /*
    The gap, pinned so it cannot widen and cannot be fixed silently. When the
    nav bar's default finally goes, this test fails and its template moves into
    the sweep above — which is exactly the prompt it exists to give.
  */
  it.each(TEMPLATES_STILL_DEFAULTING_A_DESTINATION)(
    "%s: still shows its sample nav bar — the one place a caller-less destination survives",
    (templateId) => {
      const built = buildFrom(templateId, { brandName: "Wes Bos" });
      const serialized = JSON.stringify(built.children);
      expect(serialized).toContain("Wes Bos logo");
      expect(serialized).not.toContain(SAMPLE_POSTAL_ADDRESS);
      /*
        Every surviving destination is a nav link, and nothing else is.
      */
      const destinations = [...serialized.matchAll(/"href":"([^"]*)"/g)].map((match) => match[1]!);
      expect(destinations.length).toBeGreaterThan(0);
      expect(
        destinations.every((href) => href.startsWith(`https://${UNOWNED_DESTINATION_DOMAIN}/`)),
      ).toBe(true);
      /*
        …and the caller can still ask for a header with no nav bar at all.
      */
      expect(buildFrom(templateId, { brandName: "Wes Bos", navLinks: [] }).children).toHaveLength(1);
    },
  );

  it("hero-overlay: paints the photo behind a scrim and sets tracked caps and white display type on it", () => {
    const built = buildFrom("hero-overlay", {
      eyebrow: "New season",
      headline: "Made for the long way round",
      body: "Out now.",
      imageSrc: "https://storage.example.com/rehosted/coast.jpg",
      ctaLabel: "Shop the collection",
      ctaHref: "https://example.com/new",
    });
    expect(built.section.properties.backgroundImageUrl).toBe("https://storage.example.com/rehosted/coast.jpg");
    expect(built.section.properties.backgroundSize).toBe("cover");
    expect(built.section.properties.backgroundOverlay).toEqual({ color: "#000000", opacity: 0.55 });
    const texts = built.children.flatMap((block) => (block.type === "text" ? [block] : []));
    const [eyebrow, headline] = texts;
    expect(JSON.stringify(eyebrow!.properties.text)).toContain("New season");
    expect(eyebrow!.properties.textTransform).toBe("uppercase");
    expect(eyebrow!.properties.letterSpacing).toBeGreaterThanOrEqual(2);
    expect(headline!.properties.text.content[0]!.type).toBe("heading");
    expect(headline!.properties.lineHeight).toBeLessThanOrEqual(1.15);
    expect(JSON.stringify(headline!.properties.text)).toContain('"fontSize":"52px"');
    /*
      Every word on the photo is white over the black scrim, the pair that
      reads both over the photo and on the scrim-colored fallback.
    */
    expect(texts.every((text) => text.properties.textColor === "#ffffff")).toBe(true);
    expect(built.children.filter((block) => block.type === "button")).toHaveLength(1);
  });

  it("hero-overlay: falls back to a sized placeholder photo and shows no eyebrow or button it was not given", () => {
    const built = buildFrom("hero-overlay", { headline: "Hello", body: "There." });
    expect(built.section.properties.backgroundImageUrl).toBe("https://placehold.co/1200x900.png");
    expect(built.children.some((block) => block.type === "button")).toBe(false);
    expect(built.children.filter((block) => block.type === "text")).toHaveLength(2);
  });

  it("headline-product: the oversized headline comes before the one large product image", () => {
    const built = buildFrom("headline-product", { headline: "The runner, rebuilt", body: "Lighter." });
    const leaves = built.children.filter((block) => block.type !== "spacer");
    expect(leaves.map((block) => block.type)).toEqual(["text", "image", "text"]);
    const headline = leaves[0]!;
    expect(headline.type === "text" && JSON.stringify(headline.properties.text)).toContain('"fontSize":"52px"');
  });

  it("letter: cuts the portrait to a circle, keeps each paragraph apart, and has no button", () => {
    const built = buildFrom("letter", {
      note: "First thought.\n\nSecond thought.",
      signatureName: "Sam Park",
      signatureRole: "Founder",
    });
    const portrait = built.children.find((block) => block.type === "image");
    expect(portrait?.type === "image" && portrait.properties.shape).toBe("circle");
    const texts = built.children.filter((block) => block.type === "text");
    expect(texts.slice(0, 2).map((block) => JSON.stringify(block.properties))).toEqual([
      expect.stringContaining("First thought."),
      expect.stringContaining("Second thought."),
    ]);
    const role = texts.at(-1);
    expect(role?.type === "text" && role.properties.textTransform).toBe("uppercase");
    expect(built.children.some((block) => block.type === "button")).toBe(false);
  });

  it("quote-band: sets the quote at display size with tight leading over a tracked caps attribution", () => {
    const built = buildFrom("quote-band", { quote: "Less, but better.", attribution: "Dana Wu", role: "Design lead" });
    const [quote, attribution] = built.children.flatMap((block) => (block.type === "text" ? [block] : []));
    expect(JSON.stringify(quote!.properties.text)).toContain('"fontSize":"34px"');
    expect(quote!.properties.lineHeight).toBeLessThanOrEqual(1.2);
    expect(JSON.stringify(attribution!.properties.text)).toContain("Dana Wu, Design lead");
    expect(attribution!.properties.textTransform).toBe("uppercase");
    expect(attribution!.properties.letterSpacing).toBeGreaterThanOrEqual(2);
  });

  it("quote-band: sits on the theme's band surface, which differs clearly from the ground and keeps its text readable", async () => {
    const built = buildFrom("quote-band", { quote: "Less, but better.", attribution: "Dana Wu" });
    expect(built.section.properties).toMatchObject({ surface: "band", spacing: "roomy" });
    expect(built.section.properties.innerBackgroundColor).toBeUndefined();
    expect(built.children.some((block) => block.type === "spacer")).toBe(false);

    for (const theme of [CLASSIC_LIGHT, MIDNIGHT]) {
      const palette = resolveSurfacePalette(theme);
      expect(getSurfaceContrast(palette.band, palette.ground)).toBeGreaterThanOrEqual(BAND_MIN_CONTRAST);
      const bandGlobals = resolveSurfaceGlobals({ globals: theme, section: built.section })!;
      expect(getSurfaceContrast(bandGlobals.heading2TextColor!, palette.band)).toBeGreaterThanOrEqual(
        SURFACE_TEXT_MIN_CONTRAST,
      );
      const html = await renderToHTML(withGlobals(scaffoldIntoEmptyDocument(getSectionTemplate("quote-band")!), theme));
      expect(html).toContain(`background-color:${palette.band}`);
    }
  });

  it("hero-overlay: gets its height from the spacious spacing role, not spacer blocks", () => {
    const built = buildFrom("hero-overlay", { headline: "Hello", body: "There." });
    expect(built.section.properties.spacing).toBe("spacious");
    expect(built.children.some((block) => block.type === "spacer")).toBe(false);
  });

  it("code-sample: no docs link when the caller pointed at no docs", () => {
    const built = buildFrom("code-sample", {
      headline: "Install it",
      body: "One command.",
      code: "npm i flock",
    });
    expect(built.children.some((block) => block.type === "link")).toBe(false);
    expect(built.children.some((block) => block.type === "code")).toBe(true);

    const withDocs = buildFrom("code-sample", {
      headline: "Install it",
      body: "One command.",
      code: "npm i flock",
      docsLabel: "Read the docs",
      docsHref: "https://wesbos.com/docs",
    });
    expect(withDocs.children.some((block) => block.type === "link")).toBe(true);
  });
});

describe("neighbouring band sections", () => {
  function scaffoldSequence(templateIds: readonly string[]): EmailDocument {
    let doc = createEmptyDocument();
    templateIds.forEach((templateId, index) => {
      const template = getSectionTemplate(templateId);
      if (template === undefined) throw new Error(`missing template ${templateId}`);
      const built = template.build({ params: parseDemoParams(template, {}), random: createSeededRandom(index + 3) });
      const result = applyOperation(doc, {
        name: "addSection",
        section: built.section,
        index,
        children: built.children,
      });
      if (!result.isOk) throw new Error("unreachable");
      doc = result.doc;
    });
    return withGlobals(doc, CLASSIC_LIGHT);
  }

  /*
    The roomy band's section container: top padding dropped to 0 only when
    it continues the band above, so the shared band keeps one even inset.
  */
  const FLUSH_BAND_CONTAINER = "padding-top:0px;padding-bottom:24px;padding-left:24px";

  it("start the continuing band flush in the rendered email, and leave a lone band its full inset", async () => {
    const joined = await renderToHTML(scaffoldSequence(["quote-band", "stats"]));
    const alone = await renderToHTML(scaffoldSequence(["stats"]));
    expect(joined).toContain(FLUSH_BAND_CONTAINER);
    expect(alone).not.toContain(FLUSH_BAND_CONTAINER);
  });
});

/*
  A split layout's photo fills the height of the copy beside it, so it runs
  from the top of the headline to the last line instead of floating in dead
  space above and below.
*/
describe("split layouts fill the row with their photo", () => {
  it.each(["hero-split"])("%s crops its photo to the row's height", async (templateId) => {
    const doc = scaffoldIntoEmptyDocument(getSectionTemplate(templateId)!);
    const image = Object.values(doc).find((block) => block.type === "image");
    expect(image?.type === "image" && image.properties.fillRow).toEqual({});
    const html = await renderToHTML(doc);
    expect(html).toContain("object-fit:cover");
    expect(html).toContain('class="flock-fill-row"');
  });

  /*
    A product card's copy is short, so filling its row would crop the photo
    wide and cut the product itself. A product is shown whole.
  */
  it("shows a product's photo whole", () => {
    const doc = scaffoldIntoEmptyDocument(getSectionTemplate("product")!);
    const image = Object.values(doc).find((block) => block.type === "image");
    expect(image?.type === "image" && image.properties.fillRow).toBeUndefined();
  });
});

describe("the gutter between side-by-side columns", () => {
  /*
    The opening tag of the rendered cell for one column, found by the id the
    analysis render stamps on it.
  */
  function columnCell(html: string, columnId: string): string {
    const cell = new RegExp(`<td[^>]*data-flock-block-id="${columnId}"[^>]*>`).exec(html)?.[0];
    if (cell === undefined) throw new Error(`no rendered cell for ${columnId}`);
    return cell;
  }

  function columnCellStyle(html: string, columnId: string): string {
    return /style="([^"]*)"/.exec(columnCell(html, columnId))?.[1] ?? "";
  }

  async function renderSplit(templateId: string, globals: GlobalStyles = CLASSIC_LIGHT) {
    const doc = withGlobals(scaffoldIntoEmptyDocument(getSectionTemplate(templateId)!), globals);
    const row = Object.values(doc).find((block) => block.type === "row")!;
    const [first, second] = row.childrenIds.map((columnId) => {
      const kinds = doc[columnId]!.childrenIds.map((childId) => doc[childId]!.type);
      return { id: columnId, isImage: kinds.includes("image") };
    });
    const html = await renderToHTML(doc, { isBlockAnnotated: true });
    return { html, first: first!, second: second! };
  }

  /*
    Text on the left of the picture (hero-split) and on the right of it
    (product): either way the copy stops half the theme's base spacing short
    of the shared edge and the picture starts half of it in, so the two sit a
    full base spacing (24px by default) apart, and neither column is inset
    from the section's own edges.
  */
  it.each([
    ["hero-split", false],
    ["product", true],
  ])("%s leaves a base-spacing gutter between the copy and the picture", async (templateId, isImageFirst) => {
    const { html, first, second } = await renderSplit(templateId);
    expect(first.isImage).toBe(isImageFirst);
    expect(second.isImage).toBe(!isImageFirst);
    const firstStyle = columnCellStyle(html, first.id);
    const secondStyle = columnCellStyle(html, second.id);
    expect(firstStyle).toContain("padding-left:0px");
    expect(firstStyle).toContain("padding-right:12px");
    expect(secondStyle).toContain("padding-left:12px");
    expect(secondStyle).toContain("padding-right:0px");
  });

  it("follows the theme's base spacing", async () => {
    const { html, first, second } = await renderSplit("hero-split", { ...CLASSIC_LIGHT, baseSpacing: 40 });
    expect(columnCellStyle(html, first.id)).toContain("padding-right:20px");
    expect(columnCellStyle(html, second.id)).toContain("padding-left:20px");
  });

  /*
    On a phone the split stacks: the gutter must not survive as a side inset
    on the full-width parts, only as the gap between them.
  */
  it("turns into vertical space, not a side inset, when the split stacks on a phone", async () => {
    const { html, first, second } = await renderSplit("hero-split");
    expect(columnCell(html, second.id)).toContain('class="flock-stack"');
    expect(html).toMatch(/\.flock-stack\{[^}]*padding-left:0!important;padding-right:0!important/);
    /*
      The copy ends on its button's 24px inset, which is the gap: no second
      gap is stacked on top of it.
    */
    expect(columnCell(html, first.id)).toContain('class="flock-stack"');
    expect(columnCell(html, first.id)).not.toContain("flock-stack-gap");
  });
});
