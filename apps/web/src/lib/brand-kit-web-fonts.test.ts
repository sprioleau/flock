import { describe, expect, it } from "vitest";
import {
  applyBrandWebFonts,
  applyBrandWebFontsToVariations,
  getBrandWebFontsValidationErrors,
  rewriteFallbackFontsInBlocks,
  type BrandWebFont,
} from "./brand-kit-web-fonts";
import type { Block } from "@flock/email-sdk";
import { MOCK_BRAND_KIT } from "./brand-kit";

const FONTS = {
  heading: "Helvetica, Arial, sans-serif",
  body: "Georgia, 'Times New Roman', serif",
};
const POPPINS: BrandWebFont = {
  family: "Poppins",
  url: "https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap",
  roles: ["heading"],
};

describe("applyBrandWebFonts", () => {
  it("returns nothing to change for a kit without web fonts", () => {
    expect(applyBrandWebFonts({ fonts: FONTS, webFonts: undefined })).toBeNull();
    expect(applyBrandWebFonts({ fonts: FONTS, webFonts: [] })).toBeNull();
  });

  it("puts the web font first in front of the role's email-safe stack", () => {
    const plan = applyBrandWebFonts({ fonts: FONTS, webFonts: [POPPINS] });
    expect(plan?.rootWebFonts).toEqual([{ family: "Poppins", url: POPPINS.url }]);
    expect(plan?.globals).toEqual({
      heading1FontFamily: "Poppins, Helvetica, Arial, sans-serif",
      heading2FontFamily: "Poppins, Helvetica, Arial, sans-serif",
      heading3FontFamily: "Poppins, Helvetica, Arial, sans-serif",
    });
  });

  it("gives body roles to paragraphs and buttons", () => {
    const plan = applyBrandWebFonts({
      fonts: FONTS,
      webFonts: [{ family: "Inter", url: "https://fonts.bunny.net/css?family=inter:400", roles: ["body"] }],
    });
    expect(plan?.globals).toEqual({
      paragraphFontFamily: "Inter, Georgia, 'Times New Roman', serif",
      buttonFontFamily: "Inter, Georgia, 'Times New Roman', serif",
    });
  });

  it("quotes a family name with spaces, and one that starts with a digit", () => {
    const plan = applyBrandWebFonts({
      fonts: FONTS,
      webFonts: [
        { family: "Open Sans", url: "https://fonts.googleapis.com/css2?family=Open+Sans", roles: ["body"] },
        { family: "3Dumb", url: "https://fonts.googleapis.com/css2?family=3Dumb", roles: ["heading"] },
      ],
    });
    expect(plan?.globals.paragraphFontFamily).toBe("'Open Sans', Georgia, 'Times New Roman', serif");
    expect(plan?.globals.heading1FontFamily).toBe("'3Dumb', Helvetica, Arial, sans-serif");
  });

  it("loads one font once when it serves both roles", () => {
    const plan = applyBrandWebFonts({ fonts: FONTS, webFonts: [{ ...POPPINS, roles: ["heading", "body"] }] });
    expect(plan?.rootWebFonts).toHaveLength(1);
    expect(plan?.globals.heading1FontFamily).toBe("Poppins, Helvetica, Arial, sans-serif");
    expect(plan?.globals.paragraphFontFamily).toBe("Poppins, Georgia, 'Times New Roman', serif");
  });

  it("ignores an entry the SDK would refuse to load", () => {
    expect(
      applyBrandWebFonts({ fonts: FONTS, webFonts: [{ family: "Poppins", url: "http://fonts.googleapis.com/css2?family=Poppins", roles: ["heading"] }] }),
    ).toBeNull();
  });
});

describe("getBrandWebFontsValidationErrors", () => {
  it("accepts no web fonts and a valid list", () => {
    expect(getBrandWebFontsValidationErrors(undefined)).toEqual([]);
    expect(getBrandWebFontsValidationErrors([POPPINS])).toEqual([]);
  });

  it("refuses more than four, a non-https address, an entry with no role and a role claimed twice", () => {
    expect(getBrandWebFontsValidationErrors(Array.from({ length: 5 }, () => POPPINS))).not.toEqual([]);
    expect(getBrandWebFontsValidationErrors([{ ...POPPINS, url: "http://x.test/a.css" }])).not.toEqual([]);
    expect(getBrandWebFontsValidationErrors([{ ...POPPINS, roles: [] }])).not.toEqual([]);
    expect(
      getBrandWebFontsValidationErrors([POPPINS, { family: "Inter", url: "https://fonts.googleapis.com/css2?family=Inter", roles: ["heading"] }]),
    ).not.toEqual([]);
  });
});

describe("applyBrandWebFontsToVariations", () => {
  it("re-fonts the themes from the fallback plus the web font, and leaves a kit without web fonts alone", () => {
    const variations = MOCK_BRAND_KIT.variations;
    expect(applyBrandWebFontsToVariations({ variations, fonts: FONTS, webFonts: undefined })).toBe(variations);
    const fonted = applyBrandWebFontsToVariations({ variations, fonts: FONTS, webFonts: [POPPINS] });
    expect(fonted[0]?.globals.heading2FontFamily).toBe("Poppins, Helvetica, Arial, sans-serif");
    expect(fonted[0]?.globals.paragraphFontFamily).toBe(variations[0]?.globals.paragraphFontFamily);
    expect(fonted[0]?.globals.contentBackgroundColor).toBe(variations[0]?.globals.contentBackgroundColor);
  });
});

describe("rewriteFallbackFontsInBlocks", () => {
  function textBlock(nodeType: "heading" | "paragraph", fontFamily: string): Block {
    return {
      id: "txt_aaaaaaaa",
      type: "text",
      parentId: "sec_aaaaaaaa",
      childrenIds: [],
      properties: {
        text: {
          type: "doc",
          content: [
            {
              type: nodeType,
              ...(nodeType === "heading" ? { attrs: { level: 2 } } : {}),
              content: [{ type: "text", text: "Hello", marks: [{ type: "textStyle", attrs: { fontFamily, color: "#111111" } }] }],
            },
          ],
        },
      },
    } as Block;
  }
  function runFont(block: Block): string | undefined {
    const doc = (block.properties as { text: { content: Array<{ content: Array<{ marks: Array<{ attrs: { fontFamily?: string } }> }> }> } }).text;
    return doc.content[0]?.content[0]?.marks[0]?.attrs.fontFamily;
  }

  it("moves a heading run set in the fallback stack onto the web stack, ignoring case and spacing", () => {
    const [block] = rewriteFallbackFontsInBlocks({
      blocks: [textBlock("heading", "helvetica,arial,  SANS-SERIF")],
      fonts: FONTS,
      webFonts: [POPPINS],
    });
    expect(runFont(block!)).toBe("Poppins, Helvetica, Arial, sans-serif");
  });

  it("leaves a deliberate other font, and a role with no web font, alone", () => {
    const deliberate = textBlock("heading", "'Courier New', Courier, monospace");
    const paragraph = textBlock("paragraph", FONTS.body);
    const [first, second] = rewriteFallbackFontsInBlocks({ blocks: [deliberate, paragraph], fonts: FONTS, webFonts: [POPPINS] });
    expect(runFont(first!)).toBe("'Courier New', Courier, monospace");
    expect(runFont(second!)).toBe(FONTS.body);
  });

  /*
    Most kits use one email-safe stack for headings and body. A heading-only
    web font must then reach headings alone: body copy and buttons set in
    the same stack stay on it.
  */
  it("keeps body copy and buttons off a heading-only web font when both roles share one fallback stack", () => {
    const shared = "Helvetica, Arial, sans-serif";
    const fonts = { heading: shared, body: shared };
    const oswald = { family: "Oswald", url: "https://fonts.googleapis.com/css2?family=Oswald", roles: ["heading" as const] };
    const button = {
      id: "btn_aaaaaaaa",
      type: "button",
      parentId: "sec_aaaaaaaa",
      childrenIds: [],
      properties: { label: "Shop", href: "https://x.test", fontFamily: shared },
    } as unknown as Block;
    const [heading, paragraph, rewrittenButton] = rewriteFallbackFontsInBlocks({
      blocks: [textBlock("heading", shared), textBlock("paragraph", shared), button],
      fonts,
      webFonts: [oswald],
    });
    expect(runFont(heading!)).toBe("Oswald, Helvetica, Arial, sans-serif");
    expect(runFont(paragraph!)).toBe(shared);
    expect((rewrittenButton!.properties as { fontFamily?: string }).fontFamily).toBe(shared);
  });

  it("moves a button set in the body fallback onto the body web stack", () => {
    const button = {
      id: "btn_aaaaaaaa",
      type: "button",
      parentId: "sec_aaaaaaaa",
      childrenIds: [],
      properties: { label: "Shop", href: "https://x.test", fontFamily: FONTS.body },
    } as unknown as Block;
    const [rewritten] = rewriteFallbackFontsInBlocks({
      blocks: [button],
      fonts: FONTS,
      webFonts: [{ family: "Inter", url: "https://fonts.googleapis.com/css2?family=Inter", roles: ["body"] }],
    });
    expect((rewritten!.properties as { fontFamily?: string }).fontFamily).toBe("Inter, Georgia, 'Times New Roman', serif");
  });
});
