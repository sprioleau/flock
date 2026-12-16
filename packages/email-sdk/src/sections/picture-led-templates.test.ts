import { describe, expect, it } from "vitest";
import { recastSection } from "../actions/composition-rules";
import { applyOperation } from "../operations/apply";
import { renderToHTML } from "../render/render-to-html";
import type { Block, ColumnBlock, ImageBlock } from "../schema/blocks";
import type { RandomFn } from "../schema/ids";
import { createEmptyDocument } from "../store/document";
import { getSectionTemplate } from "./catalog";
import { hasContentForTemplate } from "./content-fit";

/*
  The 2026-12-15 picture-led set: hero-arch, hero-collage, hero-corner,
  image-trio, image-rows and quote-portrait. Each one is checked for the
  thing that makes it look different from the templates it sits beside.
*/

function createSeededRandom(seed = 7): RandomFn {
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

function columnHolding(blocks: readonly Block[], childType: Block["type"]): ColumnBlock | undefined {
  return columnsOf(blocks).find((column) =>
    column.childrenIds.some((id) => blocks.find((block) => block.id === id)?.type === childType),
  );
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

describe("hero-arch", () => {
  it("sets an arch-topped photo beside left-aligned copy on the inverse brand surface", () => {
    const built = buildFrom("hero-arch");
    expect(built.section.properties.surface).toBe("inverse");
    const [image] = imagesOf(built.children);
    expect(image?.properties.shape).toBe("arch-top");
    const [photoColumn, copyColumn] = columnsOf(built.children);
    expect(photoColumn?.childrenIds).toEqual([image?.id]);
    expect(copyColumn?.properties.widthPercent).toBeGreaterThan(photoColumn?.properties.widthPercent ?? 100);
    const copyTexts = built.children.filter(
      (block) => block.type === "text" && copyColumn?.childrenIds.includes(block.id),
    );
    expect(copyTexts.every((block) => block.type === "text" && block.properties.textAlign === "left")).toBe(true);
  });
});

describe("hero-collage", () => {
  it("offsets two differently shaped photos: the round one drops below the portrait's top", () => {
    const built = buildFrom("hero-collage");
    const images = imagesOf(built.children);
    expect(images.map((image) => image.properties.shape)).toEqual(["soft", "circle"]);
    const roundColumn = columnsOf(built.children)[1]!;
    const firstInRoundColumn = built.children.find((block) => block.id === roundColumn.childrenIds[0]);
    expect(firstInRoundColumn?.type).toBe("spacer");
  });

  it("renders both photos it was given, in order", async () => {
    const html = await renderBuilt(
      buildFrom("hero-collage", {
        imageSrc: "https://cdn.example/portrait.jpg",
        secondImageSrc: "https://cdn.example/detail.jpg",
      }),
    );
    expect(html.indexOf("portrait.jpg")).toBeGreaterThan(-1);
    expect(html.indexOf("detail.jpg")).toBeGreaterThan(html.indexOf("portrait.jpg"));
  });
});

describe("hero-corner", () => {
  it("anchors left-aligned type to the bottom of a narrow column under open photo", () => {
    const built = buildFrom("hero-corner");
    expect(built.section.properties.backgroundOverlay).toBeDefined();
    expect(built.children.find((block) => block.id === built.section.childrenIds[0])?.type).toBe("spacer");
    const copyColumn = columnHolding(built.children, "text")!;
    expect(copyColumn.properties.verticalAlign).toBe("bottom");
    expect(copyColumn.properties.widthPercent).toBeLessThan(70);
    const texts = built.children.filter((block) => block.type === "text");
    expect(texts.every((block) => block.type === "text" && block.properties.textAlign === "left")).toBe(true);
  });

  it("takes a hero-overlay's copy word for word, so a lead can move between them", () => {
    const overlay = {
      templateId: "hero-overlay",
      params: { headline: "Back on the trail", body: "New layers for cold starts.", imageAlt: "Hiker on a ridge" },
    };
    expect(recastSection({ section: overlay, templateId: "hero-corner" })).toEqual({
      templateId: "hero-corner",
      params: overlay.params,
    });
  });
});

describe("image-trio", () => {
  const features = [
    { title: "Single origin", body: "From one farm in Huila." },
    { title: "Roasted Tuesday", body: "Shipped the same week." },
    { title: "Whole bean", body: "Grind it how you like." },
  ];

  it("puts an arch-topped photo over every item, described by its title when no alt is given", () => {
    const built = buildFrom("image-trio", { features });
    const images = imagesOf(built.children);
    expect(images.map((image) => image.properties.shape)).toEqual(["arch-top", "arch-top", "arch-top"]);
    expect(images.map((image) => image.properties.alt)).toEqual(["Single origin", "Roasted Tuesday", "Whole bean"]);
  });

  it("re-cuts a feature-columns section without losing a word", () => {
    const section = { templateId: "feature-columns", params: { headline: "Why it tastes better", features } };
    expect(recastSection({ section, templateId: "image-trio" })).toEqual({
      templateId: "image-trio",
      params: section.params,
    });
  });
});

describe("image-rows", () => {
  /*
    Owner, calibration round 2: the leaf on every row was "strange and
    overused" and photos swapping sides zigzagged the eye.
  */
  it("keeps every photo on the left with plain rounded corners, never a leaf", () => {
    const built = buildFrom("image-rows", {
      features: [
        { title: "One", body: "First row." },
        { title: "Two", body: "Second row." },
        { title: "Three", body: "Third row." },
      ],
    });
    const rows = built.children.filter((block) => block.type === "row");
    const photoSides = rows.map((row) => {
      const firstColumn = built.children.find((block) => block.id === row.childrenIds[0])!;
      const firstChild = built.children.find((block) => block.id === firstColumn.childrenIds[0]);
      return firstChild?.type === "image" ? "left" : "right";
    });
    expect(photoSides).toEqual(["left", "left", "left"]);
    expect(imagesOf(built.children).map((image) => image.properties.shape)).toEqual(["soft", "soft", "soft"]);
  });

  it("refuses a feature list too long for it, so a re-cut never drops a row", () => {
    const features = Array.from({ length: 5 }, (_, index) => ({ title: `Point ${index}`, body: "Copy." }));
    expect(hasContentForTemplate({ template: getSectionTemplate("image-rows")!, params: { features } })).toBe(false);
    const section = { templateId: "feature-list", params: { features } };
    expect(recastSection({ section, templateId: "image-rows" })).toBe(section);
  });
});

describe("quote-portrait", () => {
  it("sets a small round photo above the quote on the brand band", async () => {
    const built = buildFrom("quote-portrait", { quote: "Best beans in town.", attribution: "Ana" });
    expect(built.section.properties.surface).toBe("band");
    const [image] = imagesOf(built.children);
    expect(image?.properties.shape).toBe("circle");
    expect(built.section.childrenIds[0]).toBe(image?.id);
    const html = await renderBuilt(built);
    expect(html).toContain("“Best beans in town.”");
  });

  it("needs a real quote and a name: the sample copy is never a testimonial", () => {
    const template = getSectionTemplate("quote-portrait")!;
    expect(hasContentForTemplate({ template, params: { quote: "Great." } })).toBe(false);
    expect(hasContentForTemplate({ template, params: { quote: "Great.", attribution: "Ana" } })).toBe(true);
  });
});

/*
  On phones. A column that stacks carries the "flock-stack" class; rows that
  stay side by side carry none.
*/
function stackedColumnCount(html: string): number {
  return (html.match(/class="flock-stack[" ]/g) ?? []).length;
}

describe("picture-led templates on phones", () => {
  it("stacks the arch hero, photo first, even with short copy", async () => {
    const html = await renderBuilt(
      buildFrom("hero-arch", { headline: "Slow mornings", body: "Roasted Tuesdays.", ctaLabel: "Shop the collection", ctaHref: "https://example.com" }),
    );
    expect(stackedColumnCount(html)).toBe(2);
    expect(html.indexOf('class="flock-stack')).toBeLessThan(html.indexOf("Slow mornings"));
    expect(html.indexOf("<img")).toBeLessThan(html.indexOf("Slow mornings"));
  });

  it("stacks a row of arch-topped photos with captions", async () => {
    const html = await renderBuilt(
      buildFrom("image-trio", {
        features: [
          { title: "One", body: "Short." },
          { title: "Two", body: "Short." },
          { title: "Three", body: "Short." },
        ],
      }),
    );
    expect(stackedColumnCount(html)).toBe(3);
  });

  it("keeps short alternating photo rows and the collage side by side", async () => {
    const rows = await renderBuilt(
      buildFrom("image-rows", { features: [{ title: "One", body: "Short." }, { title: "Two", body: "Short." }] }),
    );
    expect(stackedColumnCount(rows)).toBe(0);
    expect(stackedColumnCount(await renderBuilt(buildFrom("hero-collage")))).toBe(0);
  });

  it("leaves other short rows beside a photo side by side", async () => {
    const product = await renderBuilt(
      buildFrom("product-grid", {
        products: [1, 2, 3].map((n) => ({ name: `P${n}`, price: "$9", imageAlt: `P${n}`, href: "https://example.com" })),
      }),
    );
    expect(stackedColumnCount(product)).toBe(0);
  });
});
