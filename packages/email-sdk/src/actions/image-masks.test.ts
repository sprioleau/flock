import { describe, expect, it } from "vitest";
import type { Operation } from "../operations/ops";
import type { Block, ImageBlock } from "../schema/blocks";
import type { ImageSafeZone } from "../render/safe-zone";
import { buildComposedDrafts, resolveCreateDraftCommand, type DraftSectionPlan } from "./compose-draft";
import { chooseOverlayLeads, getIsMaskedImage, getShouldLeadOnPanel, settleImageMasks } from "./image-masks";
import { createEmptyDocument } from "../store/document";

/*
  Owner, calibration round 2: the leaf was "strange and overused"; shapes are
  "nice in moderation" and must "make sense for the image content". And on
  Pistils: the lead "could be an overlay since nothing in the image is the
  main subject".
*/

function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

const SITE = "https://shop.example.com";
const header: DraftSectionPlan = { templateId: "header", params: { brandName: "Juniper", navLinks: [] } };
const footer: DraftSectionPlan = { templateId: "footer", params: { companyName: "Juniper" } };

const trio: DraftSectionPlan = {
  templateId: "image-trio",
  params: {
    features: [
      { title: "Sizzle", body: "For cooking." },
      { title: "Drizzle", body: "For finishing." },
      { title: "Frizzle", body: "For frying." },
    ],
  },
};
const circles: DraftSectionPlan = {
  templateId: "circle-list",
  params: {
    features: [
      { title: "Ana", body: "Runs the mill." },
      { title: "Bo", body: "Runs the shop." },
    ],
  },
};

function compose(drafts: DraftSectionPlan[][], seed = 3): Operation[][] {
  return buildComposedDrafts({
    sourceDoc: createEmptyDocument(),
    command: resolveCreateDraftCommand({ drafts: drafts.map((sections) => ({ sections })) }),
    shouldCarryOverSourceCopy: false,
    random: createSeededRandom(seed),
  }).map((draft) => draft.ops);
}

/*
  Stand-in for the fill: every content image gets a real address, numbered
  in reading order.
*/
function fill(ops: Operation[], prefix: string): Operation[] {
  let count = 0;
  let sectionCount = 0;
  return ops.map((op) => {
    if (op.name !== "addSection" || op.children === undefined) return op;
    sectionCount += 1;
    if (sectionCount === 1) return op;
    const children = op.children.map((block): Block => {
      if (block.type !== "image" || block.properties.role === "logo") return block;
      count += 1;
      return { ...block, properties: { ...block.properties, src: `https://cdn.test/${prefix}-${count}.jpg` } };
    });
    return {
      ...op,
      section:
        op.section.properties.backgroundImageUrl === undefined
          ? op.section
          : { ...op.section, properties: { ...op.section.properties, backgroundImageUrl: `https://cdn.test/${prefix}-bg.jpg` } },
      children,
    };
  });
}

function imagesBySection(ops: Operation[]): ImageBlock[][] {
  return ops.flatMap((op) =>
    op.name === "addSection" ? [(op.children ?? []).filter((block): block is ImageBlock => block.type === "image")] : [],
  );
}

function maskedSectionCount(ops: Operation[]): number {
  return imagesBySection(ops).filter((images) => images.some((image) => getIsMaskedImage(image.properties))).length;
}

function zone({
  subject,
  size = { width: 800, height: 1000 },
  faces = [],
}: {
  subject: ImageSafeZone["regions"]["subject"];
  size?: { width: number; height: number };
  faces?: ImageSafeZone["regions"]["faces"];
}): ImageSafeZone {
  return { regions: { text: [], faces, logo: [], subject }, ...size, isPhoto: true };
}

const BOTTLE = zone({ subject: [{ x: 0.38, y: 0.1, width: 0.24, height: 0.8 }] });
const PORTRAIT = zone({ subject: [{ x: 0.3, y: 0.25, width: 0.4, height: 0.4 }], size: { width: 1000, height: 1000 } });
const CROWD = zone({ subject: [{ x: 0, y: 0.3, width: 1, height: 0.5 }], size: { width: 1600, height: 900 } });

describe("masks follow the pictures", () => {
  it("never ships a mask on a picture nobody has analysed", () => {
    const [ops] = compose([[header, trio, circles, footer]]);
    const settled = settleImageMasks({ ops: fill(ops!, "a"), safeZones: new Map() });
    expect(maskedSectionCount(settled)).toBe(0);
  });

  it("keeps the trio's level row of tiles when its arches go", () => {
    const [ops] = compose([[header, trio, footer]]);
    const settled = settleImageMasks({ ops: fill(ops!, "a"), safeZones: new Map() });
    const tiles = imagesBySection(settled).find((images) => images.length === 3)!;
    expect(tiles.map((image) => image.properties.aspect)).toEqual(["4:5", "4:5", "4:5"]);
    expect(tiles.every((image) => (image.properties.borderRadius ?? 0) > 0)).toBe(true);
  });

  it("keeps an arch over tall centred bottles", () => {
    const [ops] = compose([[header, trio, footer]]);
    const safeZones = new Map([1, 2, 3].map((n) => [`https://cdn.test/a-${n}.jpg`, BOTTLE] as const));
    const settled = settleImageMasks({ ops: fill(ops!, "a"), safeZones });
    const tiles = imagesBySection(settled).find((images) => images.length === 3)!;
    expect(tiles.map((image) => image.properties.shape)).toEqual(["arch-top", "arch-top", "arch-top"]);
  });

  it("drops an arch that would cut a wide crowd into a blob", () => {
    const [ops] = compose([[header, trio, footer]]);
    const safeZones = new Map([1, 2, 3].map((n) => [`https://cdn.test/a-${n}.jpg`, CROWD] as const));
    expect(maskedSectionCount(settleImageMasks({ ops: fill(ops!, "a"), safeZones }))).toBe(0);
  });

  it("keeps one masked section per email even when a second would suit too", () => {
    const [ops] = compose([[header, trio, circles, footer]]);
    const filled = fill(ops!, "a");
    const srcs = imagesBySection(filled).flat().map((image) => image.properties.src);
    const safeZones = new Map(srcs.map((src, index) => [src, index < 3 ? BOTTLE : PORTRAIT] as const));
    expect(maskedSectionCount(filled)).toBe(2);
    expect(maskedSectionCount(settleImageMasks({ ops: filled, safeZones }))).toBe(1);
  });

  it("follows a brand that keeps its pictures rectangular", () => {
    const [ops] = compose([[header, trio, footer]]);
    const safeZones = new Map([1, 2, 3].map((n) => [`https://cdn.test/a-${n}.jpg`, BOTTLE] as const));
    const settled = settleImageMasks({ ops: fill(ops!, "a"), safeZones, treatment: { mask: "none" } });
    expect(maskedSectionCount(settled)).toBe(0);
  });
});

/*
  Batch 04: hero-arch and circle-list never showed their shapes. Their
  shape is the whole template, so it is kept whenever it fits the pictures
  (cuts no face, words or logo), and those sections take the one masked
  section an email gets before any other.
*/
describe("templates whose shape is the template", () => {
  const heroArch: DraftSectionPlan = {
    templateId: "hero-arch",
    params: { headline: "Pressed this week", body: "Fresh oil from the new harvest.", ctaLabel: "Shop", ctaHref: SITE },
  };
  const WIDE_FACES = zone({
    subject: [{ x: 0, y: 0.3, width: 1, height: 0.5 }],
    faces: [
      { x: 0.02, y: 0.4, width: 0.08, height: 0.15 },
      { x: 0.9, y: 0.4, width: 0.08, height: 0.15 },
    ],
    size: { width: 1600, height: 900 },
  });

  function composeDraft(sections: DraftSectionPlan[]) {
    const [draft] = buildComposedDrafts({
      sourceDoc: createEmptyDocument(),
      command: resolveCreateDraftCommand({ drafts: [{ sections }] }),
      shouldCarryOverSourceCopy: false,
      random: createSeededRandom(3),
    });
    return { ops: fill(draft!.ops, "a"), sectionTemplateIds: draft!.sectionTemplateIds };
  }

  function zonesFor(ops: Operation[], pick: (index: number) => ImageSafeZone): Map<string, ImageSafeZone> {
    const srcs = imagesBySection(ops)
      .flat()
      .filter((image) => image.properties.role !== "logo")
      .map((image) => image.properties.src);
    return new Map(srcs.map((src, index) => [src, pick(index)] as const));
  }

  it("keeps circle-list's circles on tall bottles the circles do not cut", () => {
    const { ops, sectionTemplateIds } = composeDraft([header, circles, footer]);
    const settled = settleImageMasks({ ops, safeZones: zonesFor(ops, () => BOTTLE), sectionTemplateIds });
    const shapes = imagesBySection(settled).flat().map((image) => image.properties.shape);
    expect(shapes.filter((shape) => shape === "circle")).toHaveLength(2);
  });

  it("keeps hero-arch's arch on a wide photo the arch does not cut", () => {
    const { ops, sectionTemplateIds } = composeDraft([header, heroArch, footer]);
    const settled = settleImageMasks({ ops, safeZones: zonesFor(ops, () => CROWD), sectionTemplateIds });
    expect(imagesBySection(settled).flat().some((image) => image.properties.shape === "arch-top")).toBe(true);
  });

  it("gives the one masked section to the shaped template before a trio above it", () => {
    const { ops, sectionTemplateIds } = composeDraft([header, trio, circles, footer]);
    const settled = settleImageMasks({ ops, safeZones: zonesFor(ops, () => BOTTLE), sectionTemplateIds });
    const sections = imagesBySection(settled).filter((images) => images.length > 0);
    const trioTiles = sections.find((images) => images.length === 3)!;
    expect(trioTiles.some((image) => getIsMaskedImage(image.properties))).toBe(false);
    expect(sections.flat().filter((image) => image.properties.shape === "circle")).toHaveLength(2);
    expect(maskedSectionCount(settled)).toBe(1);
  });

  it("still drops the shape when it would cut a face", () => {
    const { ops, sectionTemplateIds } = composeDraft([header, circles, footer]);
    const settled = settleImageMasks({ ops, safeZones: zonesFor(ops, () => WIDE_FACES), sectionTemplateIds });
    expect(maskedSectionCount(settled)).toBe(0);
  });
});

describe("type on the lead photo when the photo allows it", () => {
  const hero: DraftSectionPlan = {
    templateId: "hero",
    params: {
      headline: "Spring plants are in",
      body: "Come see the new arrivals.",
      imageAlt: "Shop",
      imageSrc: "https://cdn.test/planned.jpg",
      ctaLabel: "Visit",
      ctaHref: SITE,
    },
  };
  const CALM = zone({ subject: [{ x: 0, y: 0.8, width: 0.3, height: 0.2 }], size: { width: 1600, height: 1000 } });
  const FACE = zone({ subject: [], size: { width: 1600, height: 1000 }, faces: [{ x: 0.45, y: 0.35, width: 0.1, height: 0.2 }] });

  function leadOf(ops: Operation[]) {
    return ops.flatMap((op) => (op.name === "addSection" ? [op] : []))[1]!;
  }

  it("sets the headline on a calm photo with no subject under the text", () => {
    const [ops] = compose([[header, hero, footer]]);
    const filled = fill(ops!, "a");
    const [overlaid] = chooseOverlayLeads({
      drafts: [filled],
      safeZones: new Map([["https://cdn.test/a-1.jpg", CALM]]),
      random: createSeededRandom(9),
    });
    const lead = leadOf(overlaid!);
    expect(lead.section.properties.backgroundImageUrl).toBe("https://cdn.test/a-1.jpg");
    expect(lead.section.properties.backgroundOverlay).toBeDefined();
    expect(JSON.stringify(lead.children)).toContain("Spring plants are in");
    expect(JSON.stringify(lead.children)).toContain("Visit");
  });

  it("keeps the photo above the type when a face sits under the text area", () => {
    const [ops] = compose([[header, hero, footer]]);
    const filled = fill(ops!, "a");
    const [kept] = chooseOverlayLeads({ drafts: [filled], safeZones: new Map([["https://cdn.test/a-1.jpg", FACE]]) });
    expect(leadOf(kept!).section.properties.backgroundImageUrl).toBeUndefined();
  });

  it("keeps the photo above the type when nobody has analysed the photo", () => {
    const [ops] = compose([[header, hero, footer]]);
    const [kept] = chooseOverlayLeads({ drafts: [fill(ops!, "a")], safeZones: new Map() });
    expect(leadOf(kept!).section.properties.backgroundImageUrl).toBeUndefined();
  });

  it("sets a headline-first lead on its calm photo too, eyebrow and all", () => {
    const [ops] = compose([
      [
        header,
        {
          templateId: "headline-product",
          params: { eyebrow: "New in", headline: "Plants for every person", body: "From our Portland flagship.", imageAlt: "Shop", ctaLabel: "Visit", ctaHref: SITE },
        },
        footer,
      ],
    ]);
    const [overlaid] = chooseOverlayLeads({
      drafts: [fill(ops!, "a")],
      safeZones: new Map([["https://cdn.test/a-1.jpg", CALM]]),
      random: createSeededRandom(9),
    });
    const lead = leadOf(overlaid!);
    expect(lead.section.properties.backgroundImageUrl).toBe("https://cdn.test/a-1.jpg");
    expect(JSON.stringify(lead.children)).toContain("New in");
    expect(lead.children!.some((block) => block.type === "image")).toBe(false);
  });

  it("leads at most one draft of a set on its photo", () => {
    const first = fill(compose([[header, hero, footer]], 3)[0]!, "a");
    const second = fill(compose([[header, hero, footer]], 5)[0]!, "b");
    const safeZones = new Map([
      ["https://cdn.test/a-1.jpg", CALM],
      ["https://cdn.test/b-1.jpg", CALM],
    ]);
    const overlaid = chooseOverlayLeads({ drafts: [first, second], safeZones, random: createSeededRandom(9) });
    expect(overlaid.filter((ops) => leadOf(ops).section.properties.backgroundImageUrl !== undefined)).toHaveLength(1);
  });
});

/*
  Round 3: a single draft opens on the arch panel too, unless its photo
  takes type (the overlay), is a strip (the banner crop) or is a product on
  a plain backdrop (the subject crop).
*/
describe("a single draft leads on the panel where its photo asks for no other treatment", () => {
  const hero: DraftSectionPlan = {
    templateId: "hero",
    params: { headline: "Spring plants are in", body: "Come see the new arrivals.", imageAlt: "Shop", imageSrc: "https://cdn.test/planned.jpg", ctaLabel: "Visit", ctaHref: SITE },
  };
  const SRC = "https://cdn.test/a-1.jpg";
  const CALM = zone({ subject: [{ x: 0, y: 0.8, width: 0.3, height: 0.2 }], size: { width: 1600, height: 1000 } });
  const FACE = zone({ subject: [], size: { width: 1600, height: 1000 }, faces: [{ x: 0.45, y: 0.35, width: 0.1, height: 0.2 }] });

  function filledLead(): Operation[] {
    const [ops] = compose([[header, hero, footer]]);
    return fill(ops!, "a");
  }

  it("leads on the panel when type cannot sit on the photo", () => {
    expect(getShouldLeadOnPanel({ ops: filledLead(), safeZones: new Map([[SRC, FACE]]), imageAspects: new Map() })).toBe(true);
  });

  it("leaves a calm photo to take its type", () => {
    expect(getShouldLeadOnPanel({ ops: filledLead(), safeZones: new Map([[SRC, CALM]]), imageAspects: new Map() })).toBe(false);
  });

  it("leaves a strip of a photo to the banner crop", () => {
    expect(getShouldLeadOnPanel({ ops: filledLead(), safeZones: new Map(), imageAspects: new Map([[SRC, 3.6]]) })).toBe(false);
  });

  it("leaves a product on a plain backdrop to the subject crop", () => {
    expect(
      getShouldLeadOnPanel({ ops: filledLead(), safeZones: new Map(), imageAspects: new Map(), plainBackdropSrcs: new Set([SRC]) }),
    ).toBe(false);
  });

  it("leaves a lead with copy too long for the panel", () => {
    const [ops] = compose([[header, { ...hero, params: { ...hero.params, headline: "Every spring plant you could want, in from our growers this week" } }, footer]]);
    expect(getShouldLeadOnPanel({ ops: fill(ops!, "a"), safeZones: new Map([[SRC, FACE]]), imageAspects: new Map() })).toBe(false);
  });
});
