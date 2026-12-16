import { describe, expect, it } from "vitest";
import { sectionBlockSchema, type SectionBlock } from "../schema/blocks";
import type { GlobalStyles } from "../schema/globals";
import type { EmailDocument } from "../store/document";
import { renderToHTML } from "./render-to-html";
import { createGlobalsOnlyFixture } from "./render.fixtures";
import { resolveBlockStyles, resolveGlobalStyles, resolveSectionStylesInFlow } from "./styles";
import {
  BAND_MIN_CONTRAST,
  getSurfaceContrast,
  resolveSurfaceGlobals,
  resolveSurfacePalette,
  SURFACE_TEXT_MIN_CONTRAST,
} from "./surface";

/*
  Themes chosen to stress the derivation: a light brand theme, a dark one, a
  brand whose signature color is almost the ground (so a brand tint can never
  separate), a mid-grey ground (the hardest case for any contrast), and a
  theme with no globals at all.
*/
const THEMES: Record<string, GlobalStyles | undefined> = {
  classicLight: {
    contentBackgroundColor: "#ffffff",
    buttonBackgroundColor: "#3730a3",
    buttonTextColor: "#ffffff",
    heading1TextColor: "#111827",
    heading2TextColor: "#111827",
    heading3TextColor: "#111827",
    paragraphTextColor: "#374151",
    linkTextColor: "#3730a3",
  },
  midnight: {
    contentBackgroundColor: "#151c2c",
    buttonBackgroundColor: "#38bdf8",
    buttonTextColor: "#0b1120",
    heading1TextColor: "#f8fafc",
    heading2TextColor: "#f8fafc",
    heading3TextColor: "#f8fafc",
    paragraphTextColor: "#cbd5e1",
    linkTextColor: "#7dd3fc",
  },
  paleBrand: {
    contentBackgroundColor: "#fffdf7",
    buttonBackgroundColor: "#fdf6e3",
    buttonTextColor: "#5b4636",
    heading1TextColor: "#2b2118",
    paragraphTextColor: "#5b4636",
    linkTextColor: "#a0522d",
  },
  midGrey: {
    contentBackgroundColor: "#777777",
    buttonBackgroundColor: "#787878",
    buttonTextColor: "#000000",
    heading1TextColor: "#000000",
    paragraphTextColor: "#ffffff",
    linkTextColor: "#ffff00",
  },
  noGlobals: undefined,
};

function sectionOn(properties: SectionBlock["properties"]): SectionBlock {
  return { id: "sec_a1b2", type: "section", parentId: "root", childrenIds: [], properties };
}

describe("surface palette", () => {
  it.each(Object.entries(THEMES))("%s: the band differs clearly from the ground", (_name, globals) => {
    const palette = resolveSurfacePalette(globals);
    expect(getSurfaceContrast(palette.band, palette.ground)).toBeGreaterThanOrEqual(BAND_MIN_CONTRAST);
  });

  it("tints the band toward the brand when the brand can carry it", () => {
    const palette = resolveSurfacePalette(THEMES.classicLight);
    /*
      A tint of white toward indigo keeps more blue than red or green.
    */
    const [red, green, blue] = [1, 3, 5].map((offset) => Number.parseInt(palette.band.slice(offset, offset + 2), 16));
    expect(blue!).toBeGreaterThan(red!);
    expect(blue!).toBeGreaterThan(green!);
    expect(palette.inverse).toBe("#3730a3");
  });

  it("falls back to the theme's ink when the brand is too close to the ground to make a band", () => {
    const palette = resolveSurfacePalette(THEMES.paleBrand);
    expect(getSurfaceContrast(palette.band, palette.ground)).toBeGreaterThanOrEqual(BAND_MIN_CONTRAST);
    expect(palette.inverse).toBe("#2b2118");
  });
});

describe("text on a surface", () => {
  it.each(
    Object.entries(THEMES).flatMap(([name, globals]) =>
      (["band", "inverse"] as const).map((surface) => ({ name, surface, globals })),
    ),
  )("$name on $surface: every text and link color reads at 4.5:1 and the button stays visible", ({ surface, globals }) => {
    const section = sectionOn({ surface });
    const background = resolveBlockStyles(globals, section).innerBackgroundColor;
    const childGlobals = resolveGlobalStyles(resolveSurfaceGlobals({ globals, section }));
    for (const key of [
      "heading1TextColor",
      "heading2TextColor",
      "heading3TextColor",
      "paragraphTextColor",
      "linkTextColor",
    ] as const) {
      expect(getSurfaceContrast(childGlobals[key], background)).toBeGreaterThanOrEqual(SURFACE_TEXT_MIN_CONTRAST);
    }
    expect(getSurfaceContrast(childGlobals.buttonBackgroundColor, background)).toBeGreaterThanOrEqual(1.4);
    expect(
      getSurfaceContrast(childGlobals.buttonTextColor, childGlobals.buttonBackgroundColor),
    ).toBeGreaterThanOrEqual(SURFACE_TEXT_MIN_CONTRAST);
  });

  it("keeps the theme's own ink on a band where it still reads", () => {
    const childGlobals = resolveSurfaceGlobals({ globals: THEMES.classicLight, section: sectionOn({ surface: "band" }) })!;
    expect(childGlobals.heading1TextColor).toBe("#111827");
    expect(childGlobals.paragraphTextColor).toBe("#374151");
  });

  it("turns the page inside out on inverse: the ground color becomes the ink and the brand button flips onto the ground", () => {
    const childGlobals = resolveSurfaceGlobals({ globals: THEMES.classicLight, section: sectionOn({ surface: "inverse" }) })!;
    expect(childGlobals.heading1TextColor).toBe("#ffffff");
    expect(childGlobals.buttonBackgroundColor).toBe("#ffffff");
    expect(childGlobals.buttonTextColor).toBe("#3730a3");
  });
});

describe("explicit background overrides the role", () => {
  it("paints the explicit innerBackgroundColor and resolves text against it", () => {
    const section = sectionOn({ surface: "band", innerBackgroundColor: "#0a0a0a" });
    expect(resolveBlockStyles(THEMES.classicLight, section).innerBackgroundColor).toBe("#0a0a0a");
    const childGlobals = resolveSurfaceGlobals({ globals: THEMES.classicLight, section })!;
    expect(getSurfaceContrast(childGlobals.paragraphTextColor!, "#0a0a0a")).toBeGreaterThanOrEqual(
      SURFACE_TEXT_MIN_CONTRAST,
    );
  });
});

describe("spacing roles", () => {
  it("scale the section's vertical padding from baseSpacing, with explicit padding still winning", () => {
    const globals: GlobalStyles = { baseSpacing: 20 };
    expect(resolveBlockStyles(globals, sectionOn({}))).toMatchObject({ paddingTop: 30, paddingBottom: 10 });
    expect(resolveBlockStyles(globals, sectionOn({ spacing: "roomy" }))).toMatchObject({ paddingTop: 50, paddingBottom: 30 });
    expect(resolveBlockStyles(globals, sectionOn({ spacing: "spacious" }))).toMatchObject({ paddingTop: 110, paddingBottom: 90 });
    expect(resolveBlockStyles(globals, sectionOn({ spacing: "spacious", paddingTop: 8 })).paddingTop).toBe(8);
  });

  it("drops the top padding of a band that continues the band above it, so the shared band keeps even spacing", () => {
    const globals: GlobalStyles = { baseSpacing: 24 };
    const quote = sectionOn({ surface: "band", spacing: "roomy" });
    const stats = sectionOn({ surface: "band", spacing: "roomy" });
    expect(resolveSectionStylesInFlow({ globals, section: stats, previousSection: quote }).paddingTop).toBe(0);
    expect(resolveSectionStylesInFlow({ globals, section: stats, previousSection: undefined }).paddingTop).toBe(60);
    expect(
      resolveSectionStylesInFlow({ globals, section: stats, previousSection: sectionOn({ surface: "inverse" }) }).paddingTop,
    ).toBe(60);
    expect(
      resolveSectionStylesInFlow({ globals, section: sectionOn({ surface: "band", paddingTop: 8 }), previousSection: quote })
        .paddingTop,
    ).toBe(8);
    expect(
      resolveSectionStylesInFlow({ globals, section: sectionOn({}), previousSection: sectionOn({}) }).paddingTop,
    ).toBe(36);
  });

  it("rejects unknown roles at the schema", () => {
    expect(sectionBlockSchema.safeParse(sectionOn({ surface: "tinted" as never })).success).toBe(false);
    expect(sectionBlockSchema.safeParse(sectionOn({ surface: "band", spacing: "roomy" })).success).toBe(true);
  });
});

describe("rendering", () => {
  function withSectionProperties(doc: EmailDocument, properties: SectionBlock["properties"]): EmailDocument {
    const section = doc.sec_h1a1 as SectionBlock;
    return { ...doc, sec_h1a1: { ...section, properties: { ...section.properties, ...properties } } };
  }

  it("renders a document without a surface exactly as a ground surface", async () => {
    const doc = createGlobalsOnlyFixture();
    expect(await renderToHTML(withSectionProperties(doc, { surface: "ground" }))).toBe(await renderToHTML(doc));
  });

  it("paints a band section and recolors only that section's text", async () => {
    const doc = createGlobalsOnlyFixture();
    const html = await renderToHTML(withSectionProperties(doc, { surface: "inverse" }));
    const globals = (doc.root as { properties: { globals: GlobalStyles } }).properties.globals;
    const inverse = resolveSurfacePalette(globals).inverse;
    expect(html).toContain(`background-color:${inverse}`);
    /*
      The second section stays on the ground and keeps the theme's own ink.
    */
    expect(html).toContain(`color:${globals.paragraphTextColor}`);
    expect(html).toContain(`color:${globals.contentBackgroundColor}`);
  });
});
