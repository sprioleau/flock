import { describe, expect, it } from "vitest";
import { buildComposedDrafts, resolveCreateDraftCommand, type DraftSectionPlan } from "../actions/compose-draft";
import { applyOperations } from "../operations/apply";
import { resolveBlockStyles } from "../render/styles";
import type { Block } from "../schema/blocks";
import type { GlobalStyles } from "../schema/globals";
import { createEmptyDocument, type EmailDocument } from "../store/document";
import { getIsDividerSection, getTopLevelSections } from "./divider-section";

/*
  Owner, batch 04 (Fellow): "big padding above a heading but the next
  divider sits much closer to the paragraph above it; spacing is
  inconsistent". Around every divider the space above matches the space
  below, which is the space the next heading gets.
*/

function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

const SITE = "https://shop.example.com";
const PHOTO = "https://cdn.example.com/hero.jpg";

const header: DraftSectionPlan = { templateId: "header", params: { brandName: "Juniper", navLinks: [] } };
const footer: DraftSectionPlan = { templateId: "footer", params: { companyName: "Juniper" } };
const lead: DraftSectionPlan = {
  templateId: "hero-split",
  params: { headline: "Gifts for everyone", body: "Two guides to help you choose.", imageSrc: PHOTO, imageAlt: "Gifts" },
};
const story: DraftSectionPlan = {
  templateId: "article",
  params: { headline: "Make the ritual better", body: "The best gifts make the drinks they already love a little better." },
};
const points: DraftSectionPlan = {
  templateId: "feature-columns",
  params: {
    headline: "Good to know",
    features: [
      { title: "Free shipping", body: "On orders over $75." },
      { title: "Easy returns", body: "Until January 31." },
    ],
  },
};
const closing: DraftSectionPlan = {
  templateId: "cta",
  params: { headline: "Everyday magic, wrapped", ctaLabel: "Shop the guide", ctaHref: SITE },
};

function compose({
  sections,
  dividers,
  globals,
  shouldSeparateSections = false,
}: {
  sections: DraftSectionPlan[];
  dividers: "none" | "wave";
  globals?: GlobalStyles;
  shouldSeparateSections?: boolean;
}): EmailDocument {
  const [draft] = buildComposedDrafts({
    sourceDoc: createEmptyDocument(),
    command: resolveCreateDraftCommand({ drafts: [{ sections, dividers }] }),
    shouldCarryOverSourceCopy: false,
    ...(globals === undefined ? {} : { themeGlobals: globals }),
    brandTreatment: { shouldOutlineButtons: false, shouldFrameImages: false, shouldSeparateSections },
    random: createSeededRandom(5),
  });
  const applied = applyOperations(createEmptyDocument(), draft!.ops);
  if (!applied.isOk) {
    throw new Error(JSON.stringify(applied.errors));
  }
  return applied.doc;
}

function globalsOf(doc: EmailDocument): GlobalStyles | undefined {
  const root = doc.root;
  return root?.type === "root" ? root.properties.globals : undefined;
}

function padding(doc: EmailDocument, block: Block): { top: number; bottom: number } {
  const styles = resolveBlockStyles(globalsOf(doc), block) as Partial<{ paddingTop: number; paddingBottom: number }>;
  return { top: styles.paddingTop ?? 0, bottom: styles.paddingBottom ?? 0 };
}

/*
  The space under a block's last line, as the renderer lays it out.
*/
function trailingGap(doc: EmailDocument, block: Block): number {
  if (block.type === "spacer") {
    return block.properties.height;
  }
  if (block.type === "row") {
    return padding(doc, block).bottom + Math.max(0, ...block.childrenIds.map((id) => trailingGap(doc, doc[id]!)));
  }
  if (block.type === "column") {
    const last = block.childrenIds[block.childrenIds.length - 1];
    return padding(doc, block).bottom + (last === undefined ? 0 : trailingGap(doc, doc[last]!));
  }
  return padding(doc, block).bottom;
}

/*
  Every plain rule's gap above and below, in reading order.
*/
function measureHairlines(doc: EmailDocument): { above: number; below: number }[] {
  const sections = getTopLevelSections(doc);
  return sections.flatMap((section, index) =>
    section.childrenIds.flatMap((id, childIndex) => {
      const rule = doc[id]!;
      if (rule.type !== "divider") {
        return [];
      }
      const own = padding(doc, rule);
      const sectionPadding = padding(doc, section);
      const isClosing = childIndex === section.childrenIds.length - 1;
      const previousSection = sections[index - 1];
      const above =
        own.top +
        (childIndex > 0
          ? trailingGap(doc, doc[section.childrenIds[childIndex - 1]!]!)
          : sectionPadding.top +
            (previousSection === undefined
              ? 0
              : padding(doc, previousSection).bottom +
                trailingGap(doc, doc[previousSection.childrenIds[previousSection.childrenIds.length - 1]!]!)));
      const nextSection = sections[index + 1];
      const below =
        own.bottom + (isClosing ? sectionPadding.bottom + (nextSection === undefined ? 0 : padding(doc, nextSection).top) : 0);
      return [{ above, below }];
    }),
  );
}

describe("vertical rhythm around dividers", () => {
  it("sets a separating rule as far under the copy above as over the heading below", () => {
    const doc = compose({ sections: [header, lead, story, points, closing, footer], dividers: "none", shouldSeparateSections: true });
    const gaps = measureHairlines(doc);
    expect(gaps.length).toBeGreaterThanOrEqual(3);
    for (const gap of gaps) {
      expect(gap.above).toBe(gap.below);
    }
  });

  it("gives the next heading the same space under a rule as a section with no rule", () => {
    const separated = compose({ sections: [header, lead, story, points, footer], dividers: "none", shouldSeparateSections: true });
    const plain = compose({ sections: [header, lead, story, points, footer], dividers: "none" });
    const headingInset = (doc: EmailDocument) => padding(doc, getTopLevelSections(doc)[3]!).top;
    expect(measureHairlines(separated)[0]!.below).toBe(headingInset(plain));
  });

  it("sits a wave as far from the copy above as from the heading below", () => {
    const quote: DraftSectionPlan = { templateId: "quote-band", params: { quote: "Olive oil the way it should be.", attribution: "Graza" } };
    const doc = compose({
      sections: [header, lead, story, quote, closing, footer],
      dividers: "wave",
      globals: { contentBackgroundColor: "#fff4ec", buttonBackgroundColor: "#d1e030", heading1TextColor: "#3c422e" },
    });
    const sections = getTopLevelSections(doc);
    const waves = sections.flatMap((section, index) => (getIsDividerSection(doc, section) ? [index] : []));
    expect(waves.length).toBeGreaterThan(0);
    for (const index of waves) {
      const above = sections[index - 1]!;
      const below = sections[index + 1]!;
      const gapAbove =
        padding(doc, above).bottom + trailingGap(doc, doc[above.childrenIds[above.childrenIds.length - 1]!]!);
      expect(gapAbove).toBe(padding(doc, below).top);
    }
  });
});
