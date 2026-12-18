import { describe, expect, it } from "vitest";
import { applyOperation, applyOperations } from "../operations/apply";
import {
  getSurfaceContrast,
  isNearWhiteColor,
  resolveSurfaceGlobals,
  resolveSurfacePalette,
  SURFACE_TEXT_MIN_CONTRAST,
} from "../render/surface";
import type { SectionBlock } from "../schema/blocks";
import type { GlobalStyles } from "../schema/globals";
import { createEmptyDocument, type EmailDocument } from "../store/document";
import { buildComposedDrafts, resolveCreateDraftCommand, type DraftSectionPlan } from "./compose-draft";

/*
  Composition rule 7: a draft on a neutral ground from a brand with a real
  color carries one full-bleed colored band, with readable type on it.
*/

function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

const TERRACOTTA_BRAND: GlobalStyles = {
  emailBackgroundColor: "#f4efe6",
  contentBackgroundColor: "#fffdf8",
  buttonBackgroundColor: "#b5532f",
  buttonTextColor: "#ffffff",
  heading1TextColor: "#2b2a26",
  paragraphTextColor: "#4a463f",
  linkTextColor: "#8f3e20",
};

const MONOCHROME_BRAND: GlobalStyles = {
  contentBackgroundColor: "#ffffff",
  buttonBackgroundColor: "#111111",
  heading1TextColor: "#111111",
  paragraphTextColor: "#333333",
  linkTextColor: "#111111",
};

const plan: DraftSectionPlan[] = [
  { templateId: "header", params: { brandName: "Juniper", navLinks: [] } },
  {
    templateId: "hero",
    params: { headline: "Winter layers are in", body: "Picked by our staff.", imageAlt: "Shop", imageSrc: "https://cdn.example/hero.jpg" },
  },
  {
    templateId: "feature-columns",
    params: { features: [{ title: "Fitted", body: "In store." }, { title: "Repaired", body: "On site." }] },
  },
  { templateId: "testimonial", params: { quote: "They patched my shell in twenty minutes.", attribution: "Priya" } },
  { templateId: "footer", params: { companyName: "Juniper" } },
];

function composeOne({
  sections = plan,
  globals,
  imageColors,
}: {
  sections?: DraftSectionPlan[];
  globals: GlobalStyles;
  imageColors?: string[];
}): EmailDocument {
  const [draft] = buildComposedDrafts({
    sourceDoc: createEmptyDocument(),
    command: resolveCreateDraftCommand({ drafts: [{ sections }] }),
    shouldCarryOverSourceCopy: false,
    themeGlobals: globals,
    ...(imageColors === undefined ? {} : { imageColors }),
    random: createSeededRandom(5),
  });
  const applied = applyOperations(createEmptyDocument(), draft!.ops);
  if (!applied.isOk) throw new Error(JSON.stringify(applied.errors));
  return applied.doc;
}

function sectionsInOrder(doc: EmailDocument): SectionBlock[] {
  const root = doc.root;
  if (root?.type !== "root") throw new Error("no root");
  return root.childrenIds.map((id) => doc[id]).filter((block): block is SectionBlock => block?.type === "section");
}

function coloredSections(doc: EmailDocument): SectionBlock[] {
  return sectionsInOrder(doc).filter(
    (section) => section.properties.innerBackgroundColor !== undefined && section.childrenIds.some((id) => doc[id]?.type === "text"),
  );
}

describe("rule 7: color", () => {
  it("sets the quote on one band of the brand color", () => {
    const doc = composeOne({ globals: TERRACOTTA_BRAND });
    const bands = coloredSections(doc);
    expect(bands).toHaveLength(1);
    const [band] = bands;
    expect(band!.properties.innerBackgroundColor).not.toBe(TERRACOTTA_BRAND.contentBackgroundColor);
    const bandText = band!.childrenIds.map((id) => doc[id]).find((block) => block?.type === "text");
    expect(JSON.stringify(bandText)).toContain("twenty minutes");
  });

  it("keeps every text color on the band readable", () => {
    const doc = composeOne({ globals: TERRACOTTA_BRAND });
    const [band] = coloredSections(doc);
    const onBand = resolveSurfaceGlobals({ globals: TERRACOTTA_BRAND, section: band! })!;
    for (const color of [onBand.paragraphTextColor, onBand.heading1TextColor, onBand.heading2TextColor]) {
      expect(getSurfaceContrast(color!, band!.properties.innerBackgroundColor!)).toBeGreaterThanOrEqual(
        SURFACE_TEXT_MIN_CONTRAST,
      );
    }
  });

  it("draws the band from the lead photo's color when the host measured one", () => {
    const brandBand = coloredSections(composeOne({ globals: TERRACOTTA_BRAND }))[0]!;
    const photoBand = coloredSections(
      composeOne({ globals: TERRACOTTA_BRAND, imageColors: ["#f5f5f5", "#1f6f8b"] }),
    )[0]!;
    /*
      A teal photo pulls the band away from the terracotta brand: less red.
    */
    const red = (color: string) => Number.parseInt(color.slice(1, 3), 16);
    expect(red(photoBand.properties.innerBackgroundColor!)).toBeLessThan(
      red(brandBand.properties.innerBackgroundColor!) - 20,
    );
  });

  it("never paints the lead, the header or the footer", () => {
    const doc = composeOne({ globals: TERRACOTTA_BRAND, sections: [plan[0]!, plan[1]!, plan[4]!] });
    expect(coloredSections(doc)).toHaveLength(0);
  });

  it("adds no grey band for a wholly neutral brand", () => {
    expect(coloredSections(composeOne({ globals: MONOCHROME_BRAND }))).toHaveLength(0);
  });

  it("leaves a brand whose page is already a color alone", () => {
    const greenPage = { ...TERRACOTTA_BRAND, contentBackgroundColor: "#1e3932", paragraphTextColor: "#ffffff" };
    expect(coloredSections(composeOne({ globals: greenPage }))).toHaveLength(0);
  });

  it("keeps a band the plan chose instead of adding a second one", () => {
    const withQuoteBand: DraftSectionPlan[] = [
      ...plan.slice(0, 3),
      { templateId: "quote-band", params: { quote: "Best shop in town.", attribution: "Ana" } },
      plan[4]!,
    ];
    const sections = sectionsInOrder(composeOne({ globals: TERRACOTTA_BRAND, sections: withQuoteBand }));
    const banded = sections.filter((section) => section.properties.surface === "band");
    expect(banded).toHaveLength(1);
    expect(coloredSections(composeOne({ globals: TERRACOTTA_BRAND, sections: withQuoteBand }))).toHaveLength(0);
  });

  it("follows a new theme: applying one strips the colors and the band keeps its role", () => {
    const doc = composeOne({ globals: TERRACOTTA_BRAND });
    const result = applyOperation(doc, { name: "applyTheme", globals: MONOCHROME_BRAND });
    if (!result.isOk) throw new Error("applyTheme failed");
    const banded = sectionsInOrder(result.doc).filter((section) => section.properties.surface !== undefined);
    expect(banded.length).toBeGreaterThan(0);
    expect(banded.every((section) => section.properties.innerBackgroundColor === undefined)).toBe(true);
    expect(banded.every((section) => section.properties.outerBackgroundColor === undefined)).toBe(true);
  });
});

describe("a panel on a colored page is a brand color, never white", () => {
  /*
    Owner, batch 04 (Starbucks C): "the white wavy section should be a color
    band, another shade of green matching the matcha in the photo or another
    brand color". On a green page the inverse surface is white, so the arch
    panel read as a white hole between two waves.
  */
  const GREEN_PAGE: GlobalStyles = {
    emailBackgroundColor: "#f5f1eb",
    contentBackgroundColor: "#006141",
    buttonBackgroundColor: "#00754a",
    buttonTextColor: "#ffffff",
    heading1TextColor: "#ffffff",
    paragraphTextColor: "#ffffff",
    linkTextColor: "#b3d6c9",
  };
  const archPanel: DraftSectionPlan = {
    templateId: "hero-arch",
    params: { headline: "Bring your cup", body: "Earn 2x Stars.", imageAlt: "Drinks", imageSrc: "https://cdn.example/cup.jpg" },
  };
  const panelPlan: DraftSectionPlan[] = [plan[0]!, archPanel, plan[2]!, plan[4]!];

  function composePanel(paletteColors?: string[]): { doc: EmailDocument; panel: SectionBlock } {
    const [draft] = buildComposedDrafts({
      sourceDoc: createEmptyDocument(),
      command: resolveCreateDraftCommand({ drafts: [{ sections: panelPlan, dividers: "wave" }] }),
      shouldCarryOverSourceCopy: false,
      themeGlobals: GREEN_PAGE,
      ...(paletteColors === undefined ? {} : { paletteColors }),
      random: createSeededRandom(5),
    });
    const applied = applyOperations(createEmptyDocument(), draft!.ops);
    if (!applied.isOk) throw new Error(JSON.stringify(applied.errors));
    const panel = sectionsInOrder(applied.doc).find((section) => section.properties.surface === "inverse");
    if (panel === undefined) throw new Error("no panel");
    return { doc: applied.doc, panel };
  }

  function fillOf(panel: SectionBlock): string {
    return panel.properties.innerBackgroundColor ?? resolveSurfacePalette(GREEN_PAGE).inverse;
  }

  it("paints the panel a brand color that stands apart from the page", () => {
    const { panel } = composePanel(["#006141", "#00754a", "#f5f1eb"]);
    const fill = fillOf(panel);
    expect(isNearWhiteColor(fill)).toBe(false);
    expect(getSurfaceContrast(fill, GREEN_PAGE.contentBackgroundColor!)).toBeGreaterThanOrEqual(1.5);
  });

  it("takes a palette color that stands apart before deriving a shade", () => {
    const { panel } = composePanel(["#006141", "#9cbf6e"]);
    expect(fillOf(panel)).toBe("#9cbf6e");
  });

  it("passes over a brand green too close to the page for a divider to mark its edge", () => {
    const { panel } = composePanel(["#008248", "#9cbf6e"]);
    expect(fillOf(panel)).toBe("#9cbf6e");
  });

  it("derives a shade of the page when no brand color stands apart", () => {
    const [draft] = buildComposedDrafts({
      sourceDoc: createEmptyDocument(),
      command: resolveCreateDraftCommand({ drafts: [{ sections: panelPlan }] }),
      shouldCarryOverSourceCopy: false,
      themeGlobals: { ...GREEN_PAGE, buttonBackgroundColor: "#00754a", linkTextColor: "#ffffff" },
      paletteColors: ["#006141", "#f5f1eb"],
      random: createSeededRandom(5),
    });
    const applied = applyOperations(createEmptyDocument(), draft!.ops);
    if (!applied.isOk) throw new Error(JSON.stringify(applied.errors));
    const panel = sectionsInOrder(applied.doc).find((section) => section.properties.surface === "inverse")!;
    const fill = panel.properties.innerBackgroundColor!;
    expect(isNearWhiteColor(fill)).toBe(false);
    expect(getSurfaceContrast(fill, GREEN_PAGE.contentBackgroundColor!)).toBeGreaterThanOrEqual(1.5);
  });

  it("keeps the panel's type readable on its new color", () => {
    const { panel } = composePanel(["#9cbf6e"]);
    const onPanel = resolveSurfaceGlobals({ globals: GREEN_PAGE, section: panel })!;
    for (const color of [onPanel.paragraphTextColor, onPanel.heading1TextColor]) {
      expect(getSurfaceContrast(color!, fillOf(panel))).toBeGreaterThanOrEqual(SURFACE_TEXT_MIN_CONTRAST);
    }
  });

  it("leaves a dark panel on a light page as the theme draws it", () => {
    const [draft] = buildComposedDrafts({
      sourceDoc: createEmptyDocument(),
      command: resolveCreateDraftCommand({ drafts: [{ sections: panelPlan }] }),
      shouldCarryOverSourceCopy: false,
      themeGlobals: TERRACOTTA_BRAND,
      paletteColors: ["#9cbf6e"],
      random: createSeededRandom(5),
    });
    const applied = applyOperations(createEmptyDocument(), draft!.ops);
    if (!applied.isOk) throw new Error(JSON.stringify(applied.errors));
    const panel = sectionsInOrder(applied.doc).find((section) => section.properties.surface === "inverse");
    expect(panel?.properties.innerBackgroundColor).toBeUndefined();
  });
});

/*
  Round 3: a sibling that loses the panel lead to the variety rule still
  carries a brand color band, so no draft of a set is one flat color, and
  the panel lead does not stop a quote taking its band.
*/
describe("every draft of a set carries a band", () => {
  const MONO: GlobalStyles = MONOCHROME_BRAND;
  const GREEN_PAGE: GlobalStyles = {
    contentBackgroundColor: "#006141",
    buttonBackgroundColor: "#00754a",
    heading1TextColor: "#ffffff",
    paragraphTextColor: "#ffffff",
    linkTextColor: "#b3d6c9",
  };
  const setPlan: DraftSectionPlan[] = [
    plan[0]!,
    plan[1]!,
    { templateId: "article", params: { headline: "Fitted in store", body: "Our staff fit every pair before it leaves." } },
    plan[2]!,
    plan[3]!,
    plan[4]!,
  ];

  function composeSet(globals: GlobalStyles): SectionBlock[][] {
    return buildComposedDrafts({
      sourceDoc: createEmptyDocument(),
      command: resolveCreateDraftCommand({ drafts: [{ sections: setPlan }, { sections: setPlan }, { sections: setPlan }] }),
      shouldCarryOverSourceCopy: false,
      themeGlobals: globals,
      paletteColors: ["#9cbf6e"],
      random: createSeededRandom(5),
    }).map((draft) => {
      const applied = applyOperations(createEmptyDocument(), draft.ops);
      if (!applied.isOk) throw new Error(JSON.stringify(applied.errors));
      return sectionsInOrder(applied.doc).filter((section) => section.childrenIds.length > 1 || section.childrenIds.some((id) => applied.doc[id]?.type !== "image"));
    });
  }

  function bandFlags(sections: SectionBlock[], ground: string): boolean[] {
    return sections.map(
      (section) =>
        section.properties.surface === "band" ||
        section.properties.surface === "inverse" ||
        (section.properties.innerBackgroundColor !== undefined && section.properties.innerBackgroundColor !== ground),
    );
  }

  for (const [name, globals] of [
    ["a monochrome brand", MONO],
    ["a brand whose page is green", GREEN_PAGE],
    ["a brand with a real color", TERRACOTTA_BRAND],
  ] as const) {
    it(`gives every draft a band, two at most and never two in a row, for ${name}`, () => {
      for (const sections of composeSet(globals)) {
        const flags = bandFlags(sections, globals.contentBackgroundColor!);
        expect(flags.filter(Boolean).length).toBeGreaterThanOrEqual(1);
        expect(flags.filter(Boolean).length).toBeLessThanOrEqual(2);
        expect(flags.some((flag, index) => flag && flags[index + 1] === true)).toBe(false);
      }
    });
  }

  it("still sets the quote on a band when the lead is the color panel", () => {
    const [draft] = buildComposedDrafts({
      sourceDoc: createEmptyDocument(),
      command: resolveCreateDraftCommand({ drafts: [{ sections: setPlan }] }),
      shouldCarryOverSourceCopy: false,
      themeGlobals: TERRACOTTA_BRAND,
      shouldPreferSinglePanelLead: true,
      random: createSeededRandom(5),
    });
    const applied = applyOperations(createEmptyDocument(), draft!.ops);
    if (!applied.isOk) throw new Error(JSON.stringify(applied.errors));
    expect(sectionsInOrder(applied.doc).some((section) => section.properties.surface === "inverse")).toBe(true);
    const bands = coloredSections(applied.doc);
    expect(bands).toHaveLength(1);
    expect(JSON.stringify(bands.map((band) => band.childrenIds.map((id) => applied.doc[id])))).toContain("twenty minutes");
  });
});
