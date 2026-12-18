import { describe, expect, it } from "vitest";
import { applyCompositionRules, diversifyLeads, recastSection } from "../actions/composition-rules";
import { applyOperation } from "../operations/apply";
import { renderToHTML } from "../render/render-to-html";
import type { Block, ColumnBlock, ImageBlock } from "../schema/blocks";
import type { RandomFn } from "../schema/ids";
import { createEmptyDocument } from "../store/document";
import { getSectionTemplate } from "./catalog";
import { hasContentForTemplate } from "./content-fit";

/*
  The 2026-12-15 Email Love audit set: hero-inset, hero-type, circle-list,
  steps and link-index. Each one is checked for the thing that makes it look
  different from the templates it sits beside.
*/

function createSeededRandom(seed = 11): RandomFn {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function buildFrom(templateId: string, params: Record<string, unknown> = {}) {
  const template = getSectionTemplate(templateId)!;
  return template.build({ params: template.paramsSchema.parse(params), random: createSeededRandom() });
}

function imagesOf(blocks: readonly Block[]): ImageBlock[] {
  return blocks.flatMap((block) => (block.type === "image" ? [block] : []));
}

function columnsOf(blocks: readonly Block[]): ColumnBlock[] {
  return blocks.flatMap((block) => (block.type === "column" ? [block] : []));
}

function childOf(blocks: readonly Block[], column: ColumnBlock): Block | undefined {
  return blocks.find((block) => block.id === column.childrenIds[0]);
}

async function renderBuilt(built: ReturnType<typeof buildFrom>): Promise<string> {
  const result = applyOperation(createEmptyDocument(), {
    name: "addSection",
    section: built.section,
    index: 0,
    children: built.children,
  });
  if (!result.isOk) throw new Error("addSection failed");
  return renderToHTML(result.doc);
}

describe("hero-inset", () => {
  it("puts the headline before a soft-cornered photo on the tinted band", () => {
    const built = buildFrom("hero-inset", { eyebrow: "New season" });
    expect(built.section.properties.surface).toBe("band");
    const order = built.section.childrenIds.map((id) => built.children.find((block) => block.id === id)!.type);
    expect(order).toEqual(["text", "text", "image", "text"]);
    const [photo] = imagesOf(built.children);
    expect(photo?.properties.shape).toBe("soft");
    expect(photo?.properties.aspect).toBe("3:2");
  });

  it("takes a hero-overlay's copy word for word, so a lead can move between them", () => {
    const section = {
      templateId: "hero-overlay",
      params: { eyebrow: "Just in", headline: "Built for the cold", body: "Our warmest layer yet.", imageAlt: "Hiker" },
    };
    expect(recastSection({ section, templateId: "hero-inset" })).toEqual({
      templateId: "hero-inset",
      params: section.params,
    });
  });

  it("gives a third sibling draft a different lead once hero and arch are taken", () => {
    const lead = (templateId: string) => [
      { templateId, params: { headline: "Fresh roast", body: "Out Tuesday.", imageAlt: "Beans" } },
    ];
    const leads = diversifyLeads([lead("hero-split"), lead("hero-split"), lead("hero-split"), lead("hero-split")]).map(
      (plan) => ("templateId" in plan[0]! ? plan[0].templateId : "custom"),
    );
    expect(new Set(leads).size).toBe(4);
  });
});

describe("hero-type", () => {
  it("leads with type alone: no image, a centred display headline on the band", async () => {
    const built = buildFrom("hero-type", { ctaLabel: "Read the update", ctaHref: "https://example.com" });
    expect(imagesOf(built.children)).toHaveLength(0);
    expect(built.section.properties.surface).toBe("band");
    expect(built.section.properties.spacing).toBe("roomy");
    const html = await renderBuilt(built);
    expect(html).toContain("font-size:60px");
    expect(html).not.toContain("placehold");
  });

  it("needs a headline and a line of its own: sample copy never ships", () => {
    const template = getSectionTemplate("hero-type")!;
    expect(hasContentForTemplate({ template, params: {} })).toBe(false);
    expect(hasContentForTemplate({ template, params: { headline: "Now in beta", body: "Try it today." } })).toBe(true);
  });
});

describe("circle-list", () => {
  const features = [
    { title: "Peppermint", body: "Cool and bright." },
    { title: "Chestnut", body: "Toasty and sweet." },
    { title: "Gingerbread", body: "Warm spice." },
  ];

  it("sets a round photo on the left of every row, described by its name", () => {
    const built = buildFrom("circle-list", { features });
    const images = imagesOf(built.children);
    expect(images.map((image) => image.properties.shape)).toEqual(["circle", "circle", "circle"]);
    expect(images.map((image) => image.properties.alt)).toEqual(["Peppermint", "Chestnut", "Gingerbread"]);
    const rows = built.children.filter((block) => block.type === "row");
    const firstColumns = rows.map(
      (row) => built.children.find((block) => block.id === row.childrenIds[0]) as ColumnBlock,
    );
    expect(firstColumns.map((column) => childOf(built.children, column)?.type)).toEqual(["image", "image", "image"]);
  });

  it("re-cuts a feature list without losing a word", () => {
    const section = { templateId: "feature-list", params: { headline: "This season's menu", features } };
    expect(recastSection({ section, templateId: "circle-list" })).toEqual({
      templateId: "circle-list",
      params: section.params,
    });
  });

  it("stays side by side on phones: a small circle beside short copy reads at any width", async () => {
    const html = await renderBuilt(buildFrom("circle-list", { features }));
    expect(html).toContain("border-radius");
    expect(html).not.toContain('class="flock-stack');
  });
});

describe("steps", () => {
  it("numbers the steps in order beside their copy, on the ground so it never merges with a band", () => {
    const built = buildFrom("steps", {
      features: [
        { title: "Order", body: "Pick a bag." },
        { title: "Roast", body: "We roast Tuesday." },
        { title: "Brew", body: "It arrives Friday." },
      ],
    });
    expect(built.section.properties.surface).toBeUndefined();
    const numerals = columnsOf(built.children)
      .filter((_, index) => index % 2 === 0)
      .map((column) => {
        const text = childOf(built.children, column);
        return text?.type === "text" ? JSON.stringify(text.properties.text) : "";
      });
    expect(numerals.map((json) => json.match(/"text":"(\d)"/)?.[1])).toEqual(["1", "2", "3"]);
  });

  it("is never imposed on a feature list: ordered steps are the model's call", () => {
    const plan = [
      { templateId: "header", params: {} },
      { templateId: "hero-split", params: { headline: "Fresh", body: "Roasted weekly." } },
      { templateId: "feature-list", params: { features: [{ title: "A", body: "a" }, { title: "B", body: "b" }] } },
      { templateId: "feature-list", params: { features: [{ title: "C", body: "c" }, { title: "D", body: "d" }] } },
    ];
    const ruled = applyCompositionRules([plan])[0]!;
    expect(ruled.map((section) => ("templateId" in section ? section.templateId : "custom"))).not.toContain("steps");
  });
});

describe("link-index", () => {
  const links = [
    { label: "Shop gifts", href: "https://example.com/gifts" },
    { label: "New arrivals", href: "https://example.com/new" },
    { label: "Find a store", href: "https://example.com/stores" },
  ];

  it("rules every row but the last, so it never stacks a rule on the next section's", () => {
    const built = buildFrom("link-index", { links });
    const leafTypes = built.section.childrenIds.map((id) => built.children.find((block) => block.id === id)!.type);
    expect(leafTypes).toEqual(["divider", "row", "divider", "row", "divider", "row"]);
    const linkBlocks = built.children.filter((block) => block.type === "link");
    expect(linkBlocks.map((block) => block.type === "link" && block.properties.href)).toEqual(
      links.map((link) => link.href),
    );
  });

  it("refuses fewer than three real destinations", () => {
    const template = getSectionTemplate("link-index")!;
    expect(hasContentForTemplate({ template, params: { links: links.slice(0, 2) } })).toBe(false);
    expect(hasContentForTemplate({ template, params: { links } })).toBe(true);
  });
});
