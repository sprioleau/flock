import { describe, expect, it } from "vitest";
import { z } from "zod";
import { applyOperation } from "../operations/apply";
import { renderToHTML } from "../render/render-to-html";
import type { Block } from "../schema/blocks";
import type { RandomFn } from "../schema/ids";
import { createEmptyDocument } from "../store/document";
import { getSectionTemplate } from "./catalog";
import { hasContentForTemplate } from "./content-fit";
import { COMPARISON_CHECK_MARK, COMPARISON_CROSS_MARK, comparisonCellText } from "./templates/comparison";
import { chunkProductGrid, GRID_TILE_IMAGE_WIDTH, resolveProductGridColumns } from "./templates/product-grid";

/*
  The 2026-12-11 commerce set: product-grid, comparison and offer.
*/

function createSeededRandom(seed = 11): RandomFn {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function buildFrom(templateId: string, params: Record<string, unknown>) {
  const template = getSectionTemplate(templateId)!;
  return template.build({ params: template.paramsSchema.parse(params), random: createSeededRandom() });
}

function textOf(blocks: readonly Block[]): string {
  return blocks.map((block) => (block.type === "text" ? JSON.stringify(block.properties.text) : "")).join("\n");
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

const products = (count: number, withPages = true) =>
  Array.from({ length: count }, (_, index) => ({
    name: `Product ${index + 1}`,
    price: `$${(index + 1) * 10}`,
    imageAlt: `Photo of product ${index + 1}`,
    ...(withPages ? { href: `https://shop.example/p/${index + 1}` } : {}),
  }));

describe("product-grid", () => {
  it("lets the count pick the row size, unless the caller names one", () => {
    expect([2, 3, 4, 5, 6].map((count) => resolveProductGridColumns(count))).toEqual([2, 3, 2, 2, 2]);
    expect(resolveProductGridColumns(6, 3)).toBe(3);
    expect(chunkProductGrid([1, 2, 3, 4, 5], 3).map((row) => row.length)).toEqual([3, 2]);
  });

  it("builds one tile per product: a square photo linked to its page, the name, the price and a buy link", () => {
    const built = buildFrom("product-grid", { products: products(4), buttonLabel: "Shop now" });
    expect(built.children.filter((block) => block.type === "row")).toHaveLength(2);
    const images = built.children.flatMap((block) => (block.type === "image" ? [block] : []));
    expect(images.map((image) => image.properties.aspect)).toEqual(["1:1", "1:1", "1:1", "1:1"]);
    expect(images[2]!.properties.href).toBe("https://shop.example/p/3");
    /*
      Links, not buttons: six buttons would compete with the email's one main action.
    */
    expect(built.children.some((block) => block.type === "button")).toBe(false);
    const links = built.children.flatMap((block) => (block.type === "link" ? [block] : []));
    expect(links.map((link) => link.properties.href)).toEqual(products(4).map((product) => product.href));
    expect(links.every((link) => link.properties.text === "Shop now")).toBe(true);
    expect(textOf(built.children)).toContain("Product 4");
    expect(textOf(built.children)).toContain("$40");
  });

  it("gives a tile no link when it has no product page, and no grid a link without a label", () => {
    const noPages = buildFrom("product-grid", { products: products(3, false), buttonLabel: "Shop now" });
    expect(noPages.children.some((block) => block.type === "link")).toBe(false);
    expect(noPages.children.some((block) => block.type === "image" && block.properties.href !== undefined)).toBe(
      false,
    );
    const noLabel = buildFrom("product-grid", { products: products(3) });
    expect(noLabel.children.some((block) => block.type === "link")).toBe(false);
  });

  it("keeps a short last row's photos at a full row's tile width", () => {
    const built = buildFrom("product-grid", { products: products(5), columns: 3 });
    const images = built.children.flatMap((block) => (block.type === "image" ? [block] : []));
    expect(images.slice(0, 3).every((image) => image.properties.width === undefined)).toBe(true);
    expect(images.slice(3).map((image) => image.properties.width)).toEqual([
      GRID_TILE_IMAGE_WIDTH[3],
      GRID_TILE_IMAGE_WIDTH[3],
    ]);
    /*
      Three products two to a row leaves one: it sits directly in the
      section (a row needs two columns), centred at tile width.
    */
    const odd = buildFrom("product-grid", { products: products(3), columns: 2 });
    expect(odd.children.filter((block) => block.type === "row")).toHaveLength(1);
    const lone = odd.children.filter((block) => block.type === "image").at(-1)!;
    expect(lone.parentId).toBe(odd.section.id);
    expect(lone.type === "image" && lone.properties.width).toBe(GRID_TILE_IMAGE_WIDTH[2]);
  });

  it("stays side by side on phones: a tile's name and price are not running copy", async () => {
    const html = await renderBuilt(buildFrom("product-grid", { products: products(6), buttonLabel: "Shop now" }));
    expect(html).not.toContain('class="flock-stack');
  });

  it("is used for a real draft only with real products", () => {
    const template = getSectionTemplate("product-grid")!;
    expect(hasContentForTemplate({ template, params: {} })).toBe(false);
    expect(hasContentForTemplate({ template, params: { products: products(1) } })).toBe(false);
    expect(hasContentForTemplate({ template, params: { products: products(2) } })).toBe(true);
  });

  it("never offers the model an image address", () => {
    const template = getSectionTemplate("product-grid")!;
    expect(JSON.stringify(z.toJSONSchema(template.modelFacingParamsSchema!))).not.toContain("imageSrc");
    expect(JSON.stringify(z.toJSONSchema(template.paramsSchema))).toContain("imageSrc");
    expect(template.paramsSchema.safeParse({ products: products(7) }).success).toBe(false);
  });
});

describe("comparison", () => {
  const OPTIONS = [{ name: "Trail" }, { name: "Road" }];
  const ROWS = [
    { label: "Waterproof", first: "yes", second: "no" },
    { label: "Weight", first: "310 g", second: "240 g" },
  ];

  it("turns yes into a check, no into a cross and keeps short values as written", () => {
    expect(comparisonCellText("Yes")).toBe(COMPARISON_CHECK_MARK);
    expect(comparisonCellText(" no ")).toBe(COMPARISON_CROSS_MARK);
    expect(comparisonCellText("12 hrs")).toBe("12 hrs");
  });

  it("lines every row up on one 40/30/30 grid: a header row, then a row per comparison over a rule", () => {
    const built = buildFrom("comparison", { options: OPTIONS, rows: ROWS });
    const rows = built.children.filter((block) => block.type === "row");
    expect(rows).toHaveLength(1 + ROWS.length);
    const widths = built.children.flatMap((block) => (block.type === "column" ? [block.properties.widthPercent] : []));
    expect(widths).toEqual([40, 30, 30, 40, 30, 30, 40, 30, 30]);
    const dividers = built.section.childrenIds.filter((id) => built.children.find((block) => block.id === id)?.type === "divider");
    expect(dividers).toHaveLength(ROWS.length + 1);
    const text = textOf(built.children);
    expect(text).toContain(COMPARISON_CHECK_MARK);
    expect(text).toContain(COMPARISON_CROSS_MARK);
    expect(text).toContain("310 g");
  });

  it("sets checks and crosses a size up from body, short values at body size", () => {
    const built = buildFrom("comparison", { options: OPTIONS, rows: ROWS });
    const cells = built.children.flatMap((block) => (block.type === "text" ? [JSON.stringify(block.properties.text)] : []));
    expect(cells.find((cell) => cell.includes(COMPARISON_CHECK_MARK))).toContain('"fontSize":"20px"');
    expect(cells.find((cell) => cell.includes("310 g"))).not.toContain("fontSize");
  });

  it("keeps both options' names level: the header row aligns to the top and the badge sits last", () => {
    const built = buildFrom("comparison", { options: OPTIONS, rows: ROWS, badge: { option: "first", label: "Best seller" } });
    const [, firstHeader] = built.children.filter((block) => block.type === "column");
    expect(firstHeader!.type === "column" && firstHeader!.properties.verticalAlign).toBe("top");
    const lastLeaf = built.children.find((block) => block.id === firstHeader!.childrenIds.at(-1))!;
    expect(lastLeaf.type === "text" && JSON.stringify(lastLeaf.properties.text)).toContain("Best seller");
  });

  it("keeps the header's label cell from being stripped as an empty drop zone", () => {
    const built = buildFrom("comparison", { options: OPTIONS, rows: ROWS });
    const columns = built.children.filter((block) => block.type === "column");
    expect(columns.every((column) => column.childrenIds.length > 0)).toBe(true);
  });

  it("shows photos only when both options have one, and the badge over its own option", () => {
    const noPhotos = buildFrom("comparison", { options: [{ name: "A", imageAlt: "A photo" }, { name: "B" }], rows: ROWS });
    expect(noPhotos.children.some((block) => block.type === "image")).toBe(false);
    const photos = buildFrom("comparison", {
      options: [
        { name: "A", imageAlt: "A photo" },
        { name: "B", imageAlt: "B photo" },
      ],
      rows: ROWS,
      badge: { option: "second", label: "Best value" },
    });
    expect(photos.children.filter((block) => block.type === "image")).toHaveLength(2);
    const [, firstHeader, secondHeader] = photos.children.filter((block) => block.type === "column");
    expect(textOf(photos.children.filter((block) => block.parentId === secondHeader!.id))).toContain("Best value");
    expect(textOf(photos.children.filter((block) => block.parentId === firstHeader!.id))).not.toContain("Best value");
  });

  it("leaves out the button and the link unless each has a destination", () => {
    const bare = buildFrom("comparison", { options: OPTIONS, rows: ROWS, ctaLabel: "Shop" });
    expect(bare.children.some((block) => block.type === "button" || block.type === "link")).toBe(false);
    const full = buildFrom("comparison", {
      options: OPTIONS,
      rows: ROWS,
      ctaLabel: "Shop trail shoes",
      ctaHref: "https://shop.example/trail",
      linkLabel: "See the full comparison",
      linkHref: "https://shop.example/compare",
    });
    expect(full.children.filter((block) => block.type === "button")).toHaveLength(1);
    expect(full.children.filter((block) => block.type === "link")).toHaveLength(1);
  });

  it("stays side by side on phones, which is the point of a comparison", async () => {
    const html = await renderBuilt(buildFrom("comparison", { options: OPTIONS, rows: ROWS }));
    expect(html).not.toContain('class="flock-stack');
  });

  it("needs exactly two options and 2–6 real rows", () => {
    const template = getSectionTemplate("comparison")!;
    expect(template.paramsSchema.safeParse({ options: [{ name: "Solo" }] }).success).toBe(false);
    expect(template.paramsSchema.safeParse({ rows: ROWS.concat(ROWS, ROWS, ROWS) }).success).toBe(false);
    expect(hasContentForTemplate({ template, params: { options: OPTIONS } })).toBe(false);
    expect(hasContentForTemplate({ template, params: { options: OPTIONS, rows: ROWS } })).toBe(true);
  });
});

describe("offer", () => {
  it("sets the offer at display size and the code large and tracked between two rules, on the band", () => {
    const built = buildFrom("offer", { offer: "30% off boots", code: "BOOTS30", terms: "Ends Sunday." });
    expect(built.section.properties).toMatchObject({ surface: "band" });
    const kinds = built.section.childrenIds.map((id) => built.children.find((block) => block.id === id)!.type);
    expect(kinds).toEqual(["text", "divider", "text", "divider", "text"]);
    const code = built.children.find((block) => block.type === "text" && JSON.stringify(block.properties.text).includes("BOOTS30"))!;
    expect(code.type === "text" && code.properties.letterSpacing).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(code.type === "text" && code.properties.text)).toContain('"fontSize":"28px"');
  });

  it("leaves out the code, terms, eyebrow and button that were not given", () => {
    const built = buildFrom("offer", { offer: "Free shipping this week" });
    expect(built.children.map((block) => block.type)).toEqual(["text"]);
  });

  it("is used for a real draft only with a real offer", () => {
    const template = getSectionTemplate("offer")!;
    expect(hasContentForTemplate({ template, params: { code: "SAVE10" } })).toBe(false);
    expect(hasContentForTemplate({ template, params: { offer: "10% off your first order" } })).toBe(true);
  });
});
