import { describe, expect, it } from "vitest";
import {
  BRAND_CATALOG_MAX_SCRAPED_IMAGES,
  BRAND_EMAIL_DESIGN_MAX_CHARS,
  buildBrandContextFromKit,
  formatBrandSocialContextLine,
  formatBrandThemeContextLine,
  trimMarkdownToBudget,
} from "./brand-context";
import { formatBrandEmailDesignContextLine } from "@/lib/brand-email-design";
import { formatBrandImageStyleContextLine } from "@/lib/brand-image-style";
import { buildSystemContext } from "./system-context";

describe("formatBrandSocialContextLine", () => {
  it("formats a compact platform=url line", () => {
    const line = formatBrandSocialContextLine({
      brandName: "CNN",
      socialLinks: [
        { platform: "x", url: "https://x.com/cnn" },
        { platform: "instagram", url: "https://instagram.com/cnn" },
      ],
    });
    expect(line).toBe(
      'Brand social links (from the user\'s saved brand kit "CNN" — use these exact URLs when adding or updating social/footer links): x=https://x.com/cnn, instagram=https://instagram.com/cnn',
    );
  });

  it("returns null when the kit has no links", () => {
    expect(formatBrandSocialContextLine({ brandName: "CNN", socialLinks: [] })).toBeNull();
  });
});

describe("formatBrandThemeContextLine", () => {
  it("exposes active-kit state and only live saved theme names", () => {
    expect(
      formatBrandThemeContextLine({
        brandName: "Flock",
        variations: [
          { name: "Midnight" },
          { name: "Archived", deletedAtMs: 123 },
        ],
      }),
    ).toContain('live saved email themes are: Midnight');
    expect(
      formatBrandThemeContextLine({
        brandName: "Flock",
        variations: [{ name: "Midnight" }, { name: "Archived", deletedAtMs: 123 }],
      }),
    ).not.toContain("Archived");
  });

  it("still reports an active kit when it has no live themes", () => {
    expect(
      formatBrandThemeContextLine({
        brandName: "Flock",
        variations: [{ name: "Archived", deletedAtMs: 123 }],
      }),
    ).toContain('active saved brand kit is bound to this canvas: "Flock"');
    expect(
      formatBrandThemeContextLine({
        brandName: "Flock",
        variations: [{ name: "Archived", deletedAtMs: 123 }],
      }),
    ).toContain("live saved email themes are: none");
  });

  it("reports kit metadata without forcing a style clarification", () => {
    const line = formatBrandThemeContextLine({
      brandName: "Flock",
      variations: [{ name: "Midnight" }],
    });

    expect(line).toContain('active saved brand kit is bound to this canvas: "Flock"');
    expect(line).not.toMatch(/ask the user|askForClarification|Which visual style/i);
  });
});

describe("buildSystemContext brand line placement", () => {
  const doc = {
    root: { id: "root", type: "root", parentId: null, childrenIds: [], properties: {} },
  } as never;

  it("appends the brand line to the FRESH document context only", () => {
    const withLine = buildSystemContext({ doc, brandContextLine: "Brand social links: x=https://x.com/cnn" });
    const withoutLine = buildSystemContext({ doc });
    expect(withLine.documentContext).toContain("Brand social links: x=https://x.com/cnn");
    expect(withoutLine.documentContext).not.toContain("Brand social links");
    /*
      The cached static prefix must be byte-identical with and without it.
    */
    expect(withLine.staticInstructions).toBe(withoutLine.staticInstructions);
    expect(withLine.staticInstructions).not.toContain("x.com/cnn");
  });

  it("rides the email-design guidance on the FRESH layer, never the cached prefix", () => {
    /*
      The email-design block is composed exactly like the shipped brand line:
      it is one entry in buildBrandContextBlock's assembled brandContextLine,
      so it must land in the per-request documentContext and leave the cached
      static prefix byte-identical — mirroring how system-context pins the
      design law out of SYSTEM_STATIC.
    */
    const emailDesignLine = formatBrandEmailDesignContextLine({
      brandName: "CNN",
      emailDesignDoc: { markdown: "# Layout\n\nSingle column, generous whitespace.", origin: "user" },
    })!;
    const withLine = buildSystemContext({ doc, brandContextLine: emailDesignLine });
    const withoutLine = buildSystemContext({ doc });
    expect(withLine.documentContext).toContain("<brand-email-design>");
    expect(withLine.documentContext).toContain("Single column, generous whitespace.");
    expect(withoutLine.documentContext).not.toContain("<brand-email-design>");
    /*
      Not one byte of the design block leaks into the cached instruction prefix.
    */
    expect(withLine.staticInstructions).toBe(withoutLine.staticInstructions);
    expect(withLine.staticInstructions).not.toContain("<brand-email-design>");
    expect(withLine.staticInstructions).not.toContain("Single column, generous whitespace.");
  });

  it("rides image-style guidance on the fresh layer rather than the cached prefix", () => {
    const imageStyleLine = formatBrandImageStyleContextLine({
      brandName: "Acme",
      imageStyleDoc: {
        markdown: "## Overview\n\nGraphic product imagery with generous negative space.",
        origin: "agent",
      },
    });
    const withLine = buildSystemContext({ doc, brandContextLine: imageStyleLine });

    expect(withLine.staticInstructions).not.toContain("Graphic product imagery");
    expect(withLine.documentContext).toContain("Graphic product imagery");
    expect(withLine.documentContext).toContain("<brand-image-style>");
  });

  it("attaches HTML importer losses only for imported drafts", () => {
    const imported = buildSystemContext({
      doc,
      htmlImportContextLine:
        "[HTML IMPORT CONTEXT]\nWarnings:\n- style_removed: The style block was omitted.",
    });
    const ordinary = buildSystemContext({ doc });

    expect(imported.documentContext).toContain("[HTML IMPORT CONTEXT]");
    expect(imported.documentContext).toContain("style_removed");
    expect(ordinary.documentContext).not.toContain("HTML IMPORT CONTEXT");
    expect(ordinary.documentContext).not.toContain("style_removed");
    expect(imported.staticInstructions).toBe(ordinary.staticInstructions);
    expect(imported.staticInstructions).toContain("## Refining imported HTML");
  });
});

describe("trimMarkdownToBudget", () => {
  const markdown = [
    "Intro line.",
    "## Typography",
    "t".repeat(300),
    "## Components",
    "### Header",
    "h".repeat(300),
    "### Footer",
    "f".repeat(300),
    "## Voice & Tone",
    "Warm and direct. Never say synergy.",
  ].join("\n");
  const dropOrder = ["level:3", "components", "typography"];

  it("returns a document inside the budget untouched", () => {
    expect(trimMarkdownToBudget({ markdown, maxChars: 10_000, dropOrder })).toBe(markdown);
  });

  it("drops the lowest-value sections first and keeps voice", () => {
    const trimmed = trimMarkdownToBudget({ markdown, maxChars: 450, dropOrder });
    expect(trimmed.length).toBeLessThanOrEqual(450);
    expect(trimmed).not.toContain("### Footer");
    expect(trimmed).toContain("Never say synergy.");
    expect(trimmed).toContain("Intro line.");
  });

  it("never drops a section that is not in the drop order", () => {
    const trimmed = trimMarkdownToBudget({ markdown, maxChars: 120, dropOrder });
    expect(trimmed).toContain("## Voice & Tone");
    expect(trimmed).toContain("Never say synergy.");
  });
});

describe("buildBrandContextFromKit budget", () => {
  const longDoc = ["## Layout & Structure", "x".repeat(2400), "## Voice & Tone", "Do not say cheap."].join("\n");
  const kit = {
    name: "Acme",
    fonts: { heading: "Georgia", body: "Arial" },
    colors: [{ name: "Brand", hex: "#112233", category: "brand" }],
    variations: [{ name: "Default" }],
    notes: "Never use the word cheap.",
    toneOfVoice: { descriptors: ["warm"], avoid: ["synergy"] },
    emailDesignDoc: { markdown: longDoc, origin: "user" },
    imageStyleDoc: { markdown: "## Overview\n\nBold flat illustration.", origin: "agent" },
    sourceImages: Array.from({ length: 5 }, (_, index) => ({ url: `https://cdn.example.com/${index}.jpg`, alt: `img ${index}` })),
    logoUrl: "https://cdn.example.com/logo.png",
  } as never;

  it("keeps the image-style document out of the block", () => {
    const resolved = buildBrandContextFromKit(kit);
    expect(resolved.block).not.toContain("<brand-image-style>");
    expect(resolved.imageStyleBlock).toContain("Bold flat illustration.");
  });

  it("caps the email-design doc but keeps colors, fonts, notes, voice and banned words", () => {
    const { block } = buildBrandContextFromKit(kit);
    const design = block.slice(block.indexOf("<brand-email-design>"), block.indexOf("</brand-email-design>"));
    expect(design.length).toBeLessThan(BRAND_EMAIL_DESIGN_MAX_CHARS + 50);
    expect(design).toContain("Do not say cheap.");
    expect(block).toContain("#112233");
    expect(block).toContain("heading=Georgia");
    expect(block).toContain("Never use the word cheap.");
    expect(block).toContain("synergy");
  });

  it("lists the logo and only a few scraped images in the catalog", () => {
    const { block, generation } = buildBrandContextFromKit(kit);
    expect(block).toContain("logo.png");
    expect(block.match(/cdn\.example\.com\/\d\.jpg/g)).toHaveLength(BRAND_CATALOG_MAX_SCRAPED_IMAGES);
    expect(generation.assets.filter((asset) => asset.kind === "scraped")).toHaveLength(5);
  });

  it("adds a few words per analysed image on which masks keep it whole, and nothing for one never analysed", () => {
    const analysed = {
      ...(kit as object),
      sourceImages: [
        {
          url: "https://cdn.example.com/poster.jpg",
          alt: "Sale poster",
          width: 1000,
          height: 1000,
          regions: {
            text: [{ x: 0.3, y: 0.45, width: 0.4, height: 0.1 }],
            faces: [],
            logo: [{ x: 0.02, y: 0.03, width: 0.18, height: 0.09 }],
            subject: [],
          },
          analysisVersion: 1,
        },
        { url: "https://cdn.example.com/plain.jpg", alt: "Plain", width: 1000, height: 800 },
      ],
    } as never;
    const { block } = buildBrandContextFromKit(analysed);
    const lines = block.split("\n");
    expect(lines.find((line) => line.includes("poster.jpg"))).toMatch(/\| ok 16:9; circle\/arch cut logo; has text$/);
    expect(lines.find((line) => line.includes("plain.jpg"))).toMatch(/plain\.jpg$/);
  });
});
