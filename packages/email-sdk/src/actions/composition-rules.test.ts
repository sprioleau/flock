import { describe, expect, it } from "vitest";
import { applyOperations } from "../operations/apply";
import type { Block } from "../schema/blocks";
import { createEmptyDocument, type EmailDocument } from "../store/document";
import {
  buildComposedDrafts,
  resolveCreateDraftCommand,
  type DraftSectionPlan,
} from "./compose-draft";
import {
  applyCompositionRules,
  applyLeadRule,
  chooseLeadTemplateId,
  limitBandSurfaces,
  recastSection,
  separateAdjacentLayouts,
  unifyPrimaryAction,
  isVagueActionLabel,
} from "./composition-rules";

/*
  The composition rules from the 2026-12-09 pattern study: what code decides
  so a composed draft reads as a considered marketing email instead of one
  templated skeleton, without changing a word the plan wrote.
*/

function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

const PHOTO = "https://cdn.example.com/hero.jpg";
const SITE = "https://shop.example.com";

const header: DraftSectionPlan = { templateId: "header", params: { brandName: "Juniper", navLinks: [] } };
const footer: DraftSectionPlan = { templateId: "footer", params: { companyName: "Juniper" } };

function hero(params: Record<string, unknown>): DraftSectionPlan {
  return {
    templateId: "hero",
    params: {
      headline: "Made for long walks",
      body: "Our new boots are out now.",
      imageAlt: "Boots on a trail",
      ctaLabel: "Shop the boots",
      ctaHref: SITE,
      ...params,
    },
  };
}

const features: DraftSectionPlan = {
  templateId: "feature-columns",
  params: {
    headline: "Why they last",
    features: [
      { title: "Waxed leather", body: "Sheds rain all day." },
      { title: "Resoleable", body: "A new sole, not new boots." },
    ],
  },
};

function templateIds(sections: DraftSectionPlan[]): (string | undefined)[] {
  return sections.map((section) => ("templateId" in section ? section.templateId : undefined));
}

function compose(drafts: { name?: string; sections: DraftSectionPlan[] }[]): EmailDocument[] {
  return buildComposedDrafts({
    sourceDoc: createEmptyDocument(),
    command: resolveCreateDraftCommand({ drafts }),
    shouldCarryOverSourceCopy: false,
    random: createSeededRandom(11),
  }).map((draft) => {
    const applied = applyOperations(createEmptyDocument(), draft.ops);
    if (!applied.isOk) {
      throw new Error(JSON.stringify(applied.errors));
    }
    return applied.doc;
  });
}

function blocksOfType<T extends Block["type"]>(doc: EmailDocument, type: T): Extract<Block, { type: T }>[] {
  return Object.values(doc).filter((block): block is Extract<Block, { type: T }> => block.type === type);
}

describe("rule 1: the lead", () => {
  it("keeps a strong photo lead as planned instead of setting type on it", () => {
    expect(chooseLeadTemplateId({ headline: "Made for long walks", body: "Out now.", imageSrc: PHOTO })).toBe("hero");
    const plan = [header, hero({ imageSrc: PHOTO }), footer];
    expect(applyLeadRule(plan)).toEqual(plan);
  });

  it("keeps type on a photo when the plan chose it", () => {
    const overlay: DraftSectionPlan = {
      templateId: "hero-overlay",
      params: { headline: "Made for long walks", body: "Out now.", imageSrc: PHOTO },
    };
    expect(templateIds(applyLeadRule([header, overlay, footer]))[1]).toBe("hero-overlay");
  });

  it("leads with the headline when there is no photo to set type on", () => {
    expect(chooseLeadTemplateId({ headline: "Made for long walks", body: "Out now." })).toBe("headline-product");
    expect(templateIds(applyLeadRule([header, hero({}), footer]))[1]).toBe("headline-product");
  });

  it("rescues an overlay the plan gave no photo", () => {
    const overlay: DraftSectionPlan = { templateId: "hero-overlay", params: { headline: "Made for long walks", body: "Out now." } };
    expect(templateIds(applyLeadRule([header, overlay, footer]))[1]).toBe("headline-product");
  });

  it("splits a lead whose headline is too long for display type", () => {
    const longHeadline = "Everything you need for a winter of long walks in the hills";
    expect(templateIds(applyLeadRule([header, hero({ headline: longHeadline, imageSrc: PHOTO }), footer]))[1]).toBe(
      "hero-split",
    );
  });

  it("leaves a lead the plan chose on purpose", () => {
    const split: DraftSectionPlan = { templateId: "hero-split", params: { headline: "Short", body: "Out now.", imageSrc: PHOTO } };
    expect(applyLeadRule([header, split, footer])[1]).toBe(split);
  });
});

describe("rule 2: rhythm", () => {
  it("never repeats a body layout further down the email either", () => {
    const quote: DraftSectionPlan = { templateId: "testimonial", params: { quote: "They lasted ten years.", attribution: "Ana" } };
    const moreFeatures: DraftSectionPlan = {
      templateId: "feature-columns",
      params: { features: [{ title: "Free repairs", body: "For life." }, { title: "Free returns", body: "Within 60 days." }] },
    };
    const result = separateAdjacentLayouts([header, features, quote, moreFeatures, footer]);
    expect(templateIds(result)).toEqual(["header", "feature-columns", "testimonial", "feature-list", "footer"]);
  });

  it("keeps an intended repeat that no sibling layout can hold", () => {
    const grid = (heading: string): DraftSectionPlan => ({
      templateId: "product-grid",
      params: {
        heading,
        products: [1, 2].map((n) => ({ name: `Boot ${n}`, price: "$90", imageAlt: `Boot ${n}` })),
      },
    });
    const result = separateAdjacentLayouts([header, grid("For him"), features, grid("For her"), footer]);
    expect(templateIds(result)).toEqual(["header", "product-grid", "feature-columns", "product-grid", "footer"]);
  });

  it("never leaves two neighbouring sections on the same layout", () => {
    const secondFeatures: DraftSectionPlan = {
      templateId: "feature-columns",
      params: { features: [{ title: "Free repairs", body: "For life." }, { title: "Free returns", body: "For 30 days." }] },
    };
    const result = separateAdjacentLayouts([header, hero({}), features, secondFeatures, footer]);
    const ids = templateIds(result);
    ids.slice(1).forEach((id, index) => expect(id).not.toBe(ids[index]));
    expect(result[3]).toEqual({ templateId: "feature-list", params: secondFeatures.params });
  });

  it("refuses a re-cut that would drop something the plan wrote", () => {
    const cta: DraftSectionPlan = {
      templateId: "cta",
      params: { headline: "Ready?", body: "Free repairs for life.", ctaLabel: "Shop the boots", ctaHref: SITE },
    };
    expect(recastSection({ section: cta, templateId: "article" })).toBe(cta);
  });
});

describe("rule 3: one primary action", () => {
  const closing: DraftSectionPlan = {
    templateId: "cta",
    params: { headline: "Find your pair", ctaLabel: "Explore the range", ctaHref: `${SITE}/range` },
  };
  const sameDestination: DraftSectionPlan = {
    templateId: "cta",
    params: { headline: "Still deciding?", ctaLabel: "Buy now", ctaHref: SITE },
  };
  const productCard: DraftSectionPlan = {
    templateId: "product",
    params: {
      name: "Trail boot",
      description: "Waxed leather, resoleable.",
      price: "$180",
      ctaLabel: "View details",
      ctaHref: `${SITE}/trail-boot`,
    },
  };

  it("repeats the lead's label for every button to the same place", () => {
    const { sections } = unifyPrimaryAction([header, hero({}), features, sameDestination, footer]);
    expect((sections[3] as { params: Record<string, unknown> }).params.ctaLabel).toBe("Shop the boots");
  });

  it("gives every button to the main place the specific label when the lead's says nothing", () => {
    const vagueLead = hero({ ctaLabel: "Discover more" });
    const specificLater: DraftSectionPlan = {
      templateId: "cta",
      params: { headline: "Still deciding?", ctaLabel: "Shop the boots", ctaHref: SITE },
    };
    const { sections } = unifyPrimaryAction([header, vagueLead, features, specificLater, footer]);
    const labels = sections.map((section) => (section as { params?: Record<string, unknown> }).params?.ctaLabel);
    expect(labels[1]).toBe("Shop the boots");
    expect(labels[3]).toBe("Shop the boots");
  });

  it("recognises a label that names no action", () => {
    expect(isVagueActionLabel("Learn More!")).toBe(true);
    expect(isVagueActionLabel("Shop the boots")).toBe(false);
  });

  it("closes on the primary action as a real button, not a text link", () => {
    const [doc] = compose([{ sections: [header, hero({ imageSrc: PHOTO }), features, closing, footer] }]);
    const buttons = blocksOfType(doc!, "button").map((button) => button.properties);
    expect(buttons).toHaveLength(2);
    expect(buttons.every((button) => button.label === "Shop the boots" && button.href === SITE)).toBe(true);
    expect(blocksOfType(doc!, "link").map((link) => link.properties.text)).not.toContain("Explore the range");
  });

  it("closes on the primary button in every sibling, even where variation re-cut the closing section", () => {
    const plan = [header, hero({ imageSrc: PHOTO }), features, closing, footer];
    for (const doc of compose([{ sections: plan }, { sections: plan }])) {
      expect(blocksOfType(doc, "button").map((button) => button.properties.label)).toEqual([
        "Shop the boots",
        "Shop the boots",
      ]);
      expect(blocksOfType(doc, "link").map((link) => link.properties.text)).not.toContain("Explore the range");
    }
  });

  it("sets a content section's other action as a text link, leaving one button verb", () => {
    const [doc] = compose([{ sections: [header, hero({ imageSrc: PHOTO }), productCard, closing, footer] }]);
    const verbs = new Set(blocksOfType(doc!, "button").map((button) => button.properties.label.split(" ")[0]));
    expect(verbs).toEqual(new Set(["Shop"]));
    expect(blocksOfType(doc!, "link").map((link) => link.properties)).toContainEqual(
      expect.objectContaining({ text: "View details", href: `${SITE}/trail-boot` }),
    );
  });
});

describe("no repeated headlines", () => {
  it("lets the closing call to action lead with its own line when its headline repeats the lead's", () => {
    const echo: DraftSectionPlan = {
      templateId: "cta",
      params: { headline: "Made for long walks.", body: "Free repairs for life.", ctaLabel: "Shop the boots", ctaHref: SITE },
    };
    const [doc] = compose([{ sections: [header, hero({ imageSrc: PHOTO }), features, echo, footer] }]);
    const copy = blocksOfType(doc!, "text").map((text) => JSON.stringify(text.properties.text));
    expect(copy.filter((text) => text.includes("Made for long walks"))).toHaveLength(1);
    expect(copy.some((text) => text.includes("Free repairs for life."))).toBe(true);
  });

  it("leaves out a closing call to action that has nothing to say but the lead's headline", () => {
    const echo: DraftSectionPlan = {
      templateId: "cta",
      params: { headline: "Made for long walks", ctaLabel: "Shop the boots", ctaHref: SITE },
    };
    const [doc] = compose([{ sections: [header, hero({ imageSrc: PHOTO }), features, echo, footer] }]);
    const copy = blocksOfType(doc!, "text").map((text) => JSON.stringify(text.properties.text));
    expect(copy.filter((text) => text.includes("Made for long walks"))).toHaveLength(1);
  });
});

describe("rule 4: surface", () => {
  it("keeps at most two bands and never two in a row", () => {
    expect(limitBandSurfaces(["band", "band", undefined, "inverse", undefined, "band"])).toEqual([
      "band",
      undefined,
      undefined,
      "inverse",
      undefined,
      undefined,
    ]);
  });

  it("leaves one calm ground alone", () => {
    expect(limitBandSurfaces([undefined, undefined, undefined])).toEqual([undefined, undefined, undefined]);
  });
});

describe("rule 5: variations differ in structure", () => {
  it("opens each sibling on its own lead layout and re-cuts its body to match", () => {
    const gallery: DraftSectionPlan = {
      templateId: "image-gallery",
      params: { images: [1, 2, 3].map((n) => ({ alt: `Boot ${n}`, src: `https://cdn.example.com/${n}.jpg` })) },
    };
    const plan = [header, hero({ imageSrc: PHOTO }), gallery, features, footer];
    const result = applyCompositionRules([plan, plan, plan]);
    const leads = result.map((sections) => templateIds(sections)[1]);
    expect(leads).toEqual(["hero", "hero-arch", "hero-split"]);
    const shapes = result.map((sections) => templateIds(sections).join(">"));
    expect(new Set(shapes).size).toBe(3);
    const editorial = result[leads.indexOf("hero-split")]!;
    expect(templateIds(editorial)).toContain("image-mosaic");
    /*
      The color-panel sibling turns its text-only points into shaped photos.
    */
    expect(templateIds(result[1]!)).toContain("image-trio");
    expect(templateIds(result[0]!)).toContain("feature-columns");
  });

  it("reaches a picture-led lead for every sibling of a long set before repeating one", () => {
    const plan = [header, hero({ imageSrc: PHOTO }), features, footer];
    const leads = applyCompositionRules([plan, plan, plan, plan, plan]).map((sections) => templateIds(sections)[1]);
    expect(new Set(leads).size).toBe(5);
    expect(leads).toEqual(expect.arrayContaining(["hero-arch", "hero-collage"]));
  });

  it("anchors type in a corner only on a real photo with short copy", () => {
    const plan = [header, hero({}), features, footer];
    const leads = applyCompositionRules([plan, plan, plan, plan, plan]).map((sections) => templateIds(sections)[1]);
    expect(leads).not.toContain("hero-corner");
    expect(leads).not.toContain("hero-overlay");
  });

  it("does not put type on a placeholder to make a sibling differ", () => {
    const plan = [header, hero({}), features, footer];
    const leads = applyCompositionRules([plan, plan]).map((sections) => templateIds(sections)[1]);
    expect(leads).not.toContain("hero-overlay");
    expect(new Set(leads).size).toBe(2);
  });
});

describe("rule 6: eyebrows", () => {
  it("shows no eyebrow rather than repeat the sender's name under the logo", () => {
    const [doc] = compose([{ sections: [header, { ...hero({ imageSrc: PHOTO }), templateId: "hero-overlay" }, footer] }]);
    const eyebrows = blocksOfType(doc!, "text").filter((text) => text.properties.textTransform === "uppercase");
    expect(eyebrows).toHaveLength(0);
  });

  it("keeps the eyebrow the plan wrote, in tracked capitals", () => {
    const [doc] = compose([
      { sections: [header, { ...hero({ imageSrc: PHOTO, eyebrow: "New season" }), templateId: "hero-overlay" }, footer] },
    ]);
    const eyebrow = blocksOfType(doc!, "text").find((text) => text.properties.textTransform === "uppercase");
    expect(JSON.stringify(eyebrow?.properties.text)).toContain("New season");
    expect(eyebrow?.properties.letterSpacing).toBeGreaterThan(0);
  });
});
