import { describe, expect, it } from "vitest";
import { applyOperation, applyOperations } from "../operations/apply";
import { getSurfaceContrast, resolveSurfaceGlobals, SURFACE_TEXT_MIN_CONTRAST } from "../render/surface";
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
