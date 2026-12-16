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
  usePhotosToSpare,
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
      params: { features: [{ title: "Free repairs", body: "For life, at any of our stores or by post." }, { title: "Free returns", body: "Within 60 days, no questions asked, ever." }] },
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
      params: { features: [{ title: "Free repairs", body: "For life, at any of our stores or by post." }, { title: "Free returns", body: "For 30 days, no questions asked, ever." }] },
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

  it("keeps a specific label the caller wrote, even for the lead's destination", () => {
    const { sections } = unifyPrimaryAction([header, hero({}), features, sameDestination, footer]);
    expect((sections[3] as { params: Record<string, unknown> }).params.ctaLabel).toBe("Buy now");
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

  it("keeps the caller's closing call to action word for word and link for link", () => {
    /*
      Batch 02, Allbirds C: the lead said "Shop Women" and the closing
      section "Shop Men" to the men's collection; the closing button came
      out as "Shop Women" to the women's collection.
    */
    const women = hero({ imageSrc: PHOTO, ctaLabel: "Shop Women", ctaHref: `${SITE}/collections/womens` });
    const men: DraftSectionPlan = {
      templateId: "cta",
      params: { headline: "Shopping for him?", ctaLabel: "Shop Men", ctaHref: `${SITE}/collections/mens` },
    };
    const [doc] = compose([{ sections: [header, women, features, men, footer] }]);
    expect(blocksOfType(doc!, "button").map((button) => [button.properties.label, button.properties.href])).toEqual([
      ["Shop Women", `${SITE}/collections/womens`],
      ["Shop Men", `${SITE}/collections/mens`],
    ]);
  });

  it("keeps a closing call to action with another verb as a real button", () => {
    const [doc] = compose([{ sections: [header, hero({ imageSrc: PHOTO }), features, closing, footer] }]);
    const buttons = blocksOfType(doc!, "button").map((button) => button.properties);
    expect(buttons.map((button) => [button.label, button.href])).toEqual([
      ["Shop the boots", SITE],
      ["Explore the range", `${SITE}/range`],
    ]);
    expect(blocksOfType(doc!, "link").map((link) => link.properties.text)).not.toContain("Explore the range");
  });

  it("keeps the closing button in every sibling, even where variation re-cut the closing section", () => {
    const plan = [header, hero({ imageSrc: PHOTO }), features, closing, footer];
    for (const doc of compose([{ sections: plan }, { sections: plan }])) {
      expect(blocksOfType(doc, "button").map((button) => button.properties.label)).toEqual([
        "Shop the boots",
        "Explore the range",
      ]);
    }
  });

  it("sets a content section's other action as a text link, leaving one button verb", () => {
    const repeat: DraftSectionPlan = {
      templateId: "cta",
      params: { headline: "Find your pair", ctaLabel: "Shop the boots", ctaHref: SITE },
    };
    const [doc] = compose([{ sections: [header, hero({ imageSrc: PHOTO }), productCard, repeat, footer] }]);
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
    expect(leads).toEqual(["hero-arch", "hero", "hero-split"]);
    const shapes = result.map((sections) => templateIds(sections).join(">"));
    expect(new Set(shapes).size).toBe(3);
    const editorial = result[leads.indexOf("hero-split")]!;
    expect(templateIds(editorial)).toContain("image-mosaic");
    /*
      The color-panel sibling turns its text-only points into shaped photos.
    */
    expect(templateIds(result[0]!)).toContain("image-trio");
    expect(templateIds(result[1]!)).toContain("feature-columns");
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

describe("rule 10: the first draft leads on a color panel", () => {
  /*
    Owner, batch 04: the arch on a brand-color panel with a shaped edge won
    21 of 29 decided pairs, so it is the first draft's default lead. The
    siblings still open on other layouts.
  */
  it("opens the first draft on the arch panel and its siblings on other leads", () => {
    const plan = [header, hero({ imageSrc: PHOTO }), features, footer];
    const leads = applyCompositionRules([plan, plan, plan]).map((sections) => templateIds(sections)[1]);
    expect(leads[0]).toBe("hero-arch");
    expect(new Set(leads).size).toBe(3);
    expect(leads).toContain("hero");
  });

  it("edges the panel with one wave pair when the plan leaves dividers to the composer", () => {
    const plan = [header, hero({ imageSrc: PHOTO }), features, footer];
    const [first] = buildComposedDrafts({
      sourceDoc: createEmptyDocument(),
      command: resolveCreateDraftCommand({ drafts: [{ sections: plan }, { sections: plan }] }),
      shouldCarryOverSourceCopy: false,
      themeGlobals: { contentBackgroundColor: "#fff4ec", buttonBackgroundColor: "#d1e030", heading1TextColor: "#3c422e" },
      random: createSeededRandom(11),
    });
    const shapes = first!.ops.flatMap((op) =>
      op.name === "addSection"
        ? (op.children ?? []).flatMap((block) =>
            block.type === "image" && block.properties.divider !== undefined ? [block.properties.divider.shape] : [],
          )
        : [],
    );
    expect(shapes).toEqual(["wave", "wave"]);
  });

  it("opens a single draft on the panel when the host asks for it", () => {
    const [sections] = applyCompositionRules([[header, hero({ imageSrc: PHOTO }), footer]], { shouldPreferSinglePanelLead: true });
    expect(templateIds(sections!)[1]).toBe("hero-arch");
  });

  it("keeps a single draft's photo lead, which may still take its type on the photo", () => {
    const [sections] = applyCompositionRules([[header, hero({ imageSrc: PHOTO }), footer]]);
    expect(templateIds(sections!)[1]).toBe("hero");
  });

  it("takes the arch when the brand has photos to fill it, though the plan set none", () => {
    const [sections] = applyCompositionRules([[header, hero({}), footer], [header, hero({}), footer]], { hasBrandPhotos: true });
    expect(templateIds(sections!)[1]).toBe("hero-arch");
  });

  it("never draws an arch around a placeholder", () => {
    const [sections] = applyCompositionRules([[header, hero({}), footer], [header, hero({}), footer]]);
    expect(templateIds(sections!)[1]).toBe("headline-product");
  });

  it("keeps copy too long for the panel's half column in a split", () => {
    const longBody = "Our new boots are out now, resoled by hand in the same workshop, with waxed leather that sheds rain all day and laces that last for years.";
    const [sections] = applyCompositionRules([[header, hero({ imageSrc: PHOTO, body: longBody }), footer], [header, hero({ imageSrc: PHOTO }), footer]]);
    expect(templateIds(sections!)[1]).toBe("hero-split");
  });

  it("leaves a lead the plan chose on purpose", () => {
    const split: DraftSectionPlan = { templateId: "hero-split", params: { headline: "Short", body: "Out now.", imageSrc: PHOTO } };
    const [sections] = applyCompositionRules([[header, split, footer], [header, hero({ imageSrc: PHOTO }), footer]]);
    expect(templateIds(sections!)[1]).toBe("hero-split");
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

describe("no stacked rules", () => {
  /*
    Batch 02, Fellow A to C: with "separate sections" on, the closing cta
    ended on its own rule and the footer opened on another, so two plain
    rules sat on top of each other with a blank band between them.
  */
  function composeSeparated(sections: DraftSectionPlan[]): EmailDocument {
    const [draft] = buildComposedDrafts({
      sourceDoc: createEmptyDocument(),
      command: resolveCreateDraftCommand({ drafts: [{ sections, dividers: "none" }] }),
      shouldCarryOverSourceCopy: false,
      brandTreatment: { shouldOutlineButtons: false, shouldFrameImages: false, shouldSeparateSections: true },
      random: createSeededRandom(11),
    });
    const applied = applyOperations(createEmptyDocument(), draft!.ops);
    if (!applied.isOk) {
      throw new Error(JSON.stringify(applied.errors));
    }
    return applied.doc;
  }

  function readSectionEdges(doc: EmailDocument): { first?: string; last?: string }[] {
    const root = doc.root;
    if (root === undefined || root.type !== "root") {
      return [];
    }
    return root.childrenIds.map((sectionId) => {
      const childIds = doc[sectionId]?.childrenIds ?? [];
      return {
        first: doc[childIds[0] ?? ""]?.type,
        last: doc[childIds[childIds.length - 1] ?? ""]?.type,
      };
    });
  }

  it("never ends a section on a rule when the next one opens on a rule", () => {
    const closing: DraftSectionPlan = {
      templateId: "cta",
      params: { headline: "Everyday magic, wrapped", ctaLabel: "Shop the boots", ctaHref: SITE },
    };
    const doc = composeSeparated([header, hero({ imageSrc: PHOTO }), features, closing, footer]);
    const edges = readSectionEdges(doc);
    const stacked = edges.filter(
      (edge, index) => edge.last === "divider" && edges[index + 1]?.first === "divider",
    );
    expect(stacked).toEqual([]);
    expect(edges[edges.length - 1]?.first).toBe("divider");
  });

  it("still separates body sections that meet without a rule of their own", () => {
    const quote: DraftSectionPlan = { templateId: "testimonial", params: { quote: "They lasted ten years.", attribution: "Ana" } };
    const doc = composeSeparated([header, hero({ imageSrc: PHOTO }), features, quote, footer]);
    const edges = readSectionEdges(doc);
    expect(edges[2]?.last).toBe("divider");
    expect(edges[3]?.last).not.toBe("divider");
  });
});

describe("a short draft still shows a photo", () => {
  /*
    Batch 02, PERC C and Patagonia C: the short "Compact" drafts led with
    type alone and carried only text sections, so a brand with photos sent
    an email with none.
  */
  const typeLead: DraftSectionPlan = {
    templateId: "hero-type",
    params: { headline: "Holiday Havoc just dropped!", body: "Fresh roasted in Savannah.", ctaLabel: "Shop now", ctaHref: SITE },
  };
  const visit: DraftSectionPlan = {
    templateId: "cta",
    params: { headline: "In Savannah or Atlanta?", body: "Visit our shops!", ctaLabel: "Find a shop", ctaHref: `${SITE}/shops` },
  };

  function composeWith({ plans, hasBrandPhotos }: { plans: DraftSectionPlan[][]; hasBrandPhotos?: boolean }) {
    return buildComposedDrafts({
      sourceDoc: createEmptyDocument(),
      command: resolveCreateDraftCommand({ drafts: plans.map((sections) => ({ sections })) }),
      shouldCarryOverSourceCopy: false,
      ...(hasBrandPhotos === undefined ? {} : { hasBrandPhotos }),
      random: createSeededRandom(11),
    }).map((draft) => {
      const applied = applyOperations(createEmptyDocument(), draft.ops);
      if (!applied.isOk) {
        throw new Error(JSON.stringify(applied.errors));
      }
      return applied.doc;
    });
  }

  function countPhotoSlots(doc: EmailDocument): number {
    return blocksOfType(doc, "image").filter(
      (image) =>
        image.properties.divider === undefined &&
        image.properties.role !== "logo" &&
        !/logo$/i.test(image.properties.alt ?? ""),
    ).length;
  }

  it("gives an all-text draft an image slot when the brand has photos, keeping every word", () => {
    const [doc] = composeWith({ plans: [[header, typeLead, visit, footer]], hasBrandPhotos: true });
    expect(countPhotoSlots(doc!)).toBeGreaterThanOrEqual(1);
    const copy = blocksOfType(doc!, "text").map((text) => JSON.stringify(text.properties.text)).join(" ");
    expect(copy).toContain("Holiday Havoc just dropped!");
    expect(copy).toContain("Fresh roasted in Savannah.");
    expect(copy).toContain("Visit our shops!");
  });

  it("sets the new photo across the full width, however small the source", () => {
    /*
      PERC's only photo is 300 pixels wide: shown at its own size it sat as
      a small square under a full-width headline.
    */
    const [doc] = composeWith({ plans: [[header, typeLead, visit, footer]], hasBrandPhotos: true });
    const photo = blocksOfType(doc!, "image").find((image) => image.properties.divider === undefined && !/logo$/i.test(image.properties.alt ?? ""));
    expect(photo?.properties.width).toBeGreaterThanOrEqual(552);
  });

  it("keeps the draft short: no section is added", () => {
    const [withPhoto] = composeWith({ plans: [[header, typeLead, visit, footer]], hasBrandPhotos: true });
    const [textOnly] = composeWith({ plans: [[header, typeLead, visit, footer]] });
    expect(blocksOfType(withPhoto!, "section")).toHaveLength(blocksOfType(textOnly!, "section").length);
  });

  it("leaves a type-only draft alone when the brand has no photos to show", () => {
    const [doc] = composeWith({ plans: [[header, typeLead, visit, footer]], hasBrandPhotos: false });
    expect(countPhotoSlots(doc!)).toBe(0);
  });

  it("gives the short sibling a photo lead its siblings did not use", () => {
    const docs = composeWith({
      plans: [
        [header, hero({}), features, footer],
        [header, typeLead, visit, footer],
      ],
      hasBrandPhotos: true,
    });
    expect(countPhotoSlots(docs[1]!)).toBeGreaterThanOrEqual(1);
  });

  it("re-cuts a text body section as a picture-led sibling when the lead cannot take a photo", () => {
    const letterLead: DraftSectionPlan = {
      templateId: "feature-list",
      params: {
        headline: "Why they last",
        features: [
          { title: "Waxed leather", body: "Sheds rain all day." },
          { title: "Resoleable", body: "A new sole, not new boots." },
        ],
      },
    };
    const sections = applyCompositionRules([[header, letterLead, footer]], { hasBrandPhotos: true })[0]!;
    expect(templateIds(sections)[1]).not.toBe("feature-list");
  });
});

describe("rule 8: photos to spare become photo tiles", () => {
  const lead: DraftSectionPlan = {
    templateId: "hero",
    params: { headline: "Pre-order. Pick up. Done.", body: "A pre-order is the way to guarantee your loaf.", imageAlt: "Bakery", ctaLabel: "Pre-order", ctaHref: SITE },
  };
  const list: DraftSectionPlan = {
    templateId: "feature-list",
    params: { features: [{ title: "Pre-order bread", body: "Skip the line." }, { title: "Or subscribe", body: "A loaf every week." }] },
  };

  it("re-cuts a text tile list as photo tiles when unused photos cover every tile", () => {
    const sections = usePhotosToSpare({ sections: [header, lead, list, footer], photoCount: 4 });
    expect((sections[2] as { templateId: string }).templateId).toBe("image-rows");
    const copy = JSON.stringify(sections[2]);
    expect(copy).toContain("Pre-order bread");
    expect(copy).toContain("Or subscribe");
  });

  it("leaves the text tiles alone when the photos left over cannot cover them", () => {
    const sections = usePhotosToSpare({ sections: [header, lead, list, footer], photoCount: 2 });
    expect((sections[2] as { templateId: string }).templateId).toBe("feature-list");
  });
});

describe("rule 9: copy picks the layout it fills", () => {
  const SHORT = "Walk in and pick up.";
  const LONG =
    "Every loaf is shaped by hand the night before and baked at dawn, so the crust is still crackling when you pick it up on the way to work. We hold back nothing.";

  function items(body: string) {
    return [
      { title: "Bread", body },
      { title: "Pastry", body },
      { title: "Coffee", body },
    ];
  }

  it("sets photo rows with one-line copy as columns", () => {
    const [fitted] = applyCompositionRules([[header, { templateId: "image-rows", params: { features: items(SHORT) } }, footer]]);
    expect(fitted![1]).toEqual({ templateId: "image-trio", params: { features: items(SHORT) } });
  });

  it("sets columns whose copy runs long as photo rows", () => {
    const [fitted] = applyCompositionRules([[header, { templateId: "image-trio", params: { features: items(LONG) } }, footer]]);
    expect(fitted![1]).toEqual({ templateId: "image-rows", params: { features: items(LONG) } });
  });

  it("keeps rows whose copy fills them", () => {
    const [fitted] = applyCompositionRules([[header, { templateId: "image-rows", params: { features: items(LONG) } }, footer]]);
    expect(fitted![1]).toEqual({ templateId: "image-rows", params: { features: items(LONG) } });
  });

  it("turns a stacked list of fragments into text columns", () => {
    const [fitted] = applyCompositionRules([[header, { templateId: "feature-list", params: { features: items(SHORT) } }, footer]]);
    expect(fitted![1]!).toMatchObject({ templateId: "feature-columns" });
  });

  it("never re-cuts a repeated layout into one its copy misfits", () => {
    const rows: DraftSectionPlan = { templateId: "image-rows", params: { features: items(LONG) } };
    const [fitted] = applyCompositionRules([[header, rows, { templateId: "image-rows", params: { features: items(LONG) } }, footer]]);
    expect(fitted!.map((section) => ("templateId" in section ? section.templateId : "custom"))).not.toContain("image-trio");
  });
});
