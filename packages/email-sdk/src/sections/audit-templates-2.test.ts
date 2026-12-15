import { describe, expect, it } from "vitest";
import { recastSection, separateAdjacentLayouts } from "../actions/composition-rules";
import type { Block, ColumnBlock, ImageBlock, RowBlock, TextBlock } from "../schema/blocks";
import type { RandomFn } from "../schema/ids";
import { getSectionTemplate } from "./catalog";

/*
  The second Email Love audit batch: image-mosaic-flip, numbered-grid,
  stats-grid and deadline-cards.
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

function byId(blocks: readonly Block[], id: string): Block {
  return blocks.find((block) => block.id === id)!;
}

function rowsOf(built: ReturnType<typeof buildFrom>): RowBlock[] {
  return built.section.childrenIds
    .map((id) => byId(built.children, id))
    .flatMap((block) => (block.type === "row" ? [block] : []));
}

function columnsOfRow(built: ReturnType<typeof buildFrom>, row: RowBlock): ColumnBlock[] {
  return row.childrenIds.map((id) => byId(built.children, id) as ColumnBlock);
}

function textOf(block: Block): string {
  return (block as TextBlock).properties.text.content
    .flatMap((node) => node.content ?? [])
    .map((inline) => (inline.type === "text" ? inline.text : ""))
    .join("|");
}

const MOSAIC = {
  heading: "New in",
  images: [{ alt: "Lead" }, { alt: "Top" }, { alt: "Bottom" }],
};

describe("image-mosaic-flip", () => {
  it("puts the stacked pair on the left and the large photo on the right", () => {
    const built = buildFrom("image-mosaic-flip", MOSAIC);
    const [row] = rowsOf(built);
    const [left, right] = columnsOfRow(built, row!);
    expect(left!.childrenIds).toHaveLength(2);
    const lead = byId(built.children, right!.childrenIds[0]!) as ImageBlock;
    expect(lead.properties.alt).toBe("Lead");
    expect(lead.properties.fillRow).toEqual({});
    expect(right!.properties.paddingLeft).toBeGreaterThan(0);
  });

  it("is what a second mosaic in one email becomes", () => {
    const mosaic = { templateId: "image-mosaic", params: MOSAIC };
    const result = separateAdjacentLayouts([mosaic, { templateId: "cta", params: {} }, mosaic]);
    expect(result.map((plan) => ("templateId" in plan ? plan.templateId : "custom"))).toEqual([
      "image-mosaic",
      "cta",
      "image-mosaic-flip",
    ]);
    expect(result[2]).toEqual({ templateId: "image-mosaic-flip", params: MOSAIC });
  });
});

const ITEMS = [
  { title: "Blend", body: "Maple and spice." },
  { title: "Tumbler", body: "Keeps it hot." },
  { title: "Cookies", body: "For the table." },
  { title: "eGift", body: "Sent in seconds." },
];

describe("numbered-grid", () => {
  it("sets four photos two by two and drops the second tile of each row", () => {
    const built = buildFrom("numbered-grid", { features: ITEMS });
    const rows = rowsOf(built);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const [first, second] = columnsOfRow(built, row);
      expect(byId(built.children, first!.childrenIds[0]!).type).toBe("image");
      expect(byId(built.children, second!.childrenIds[0]!).type).toBe("spacer");
    }
  });

  it("keeps two or three photos in one row and numbers them in a legend", () => {
    const built = buildFrom("numbered-grid", { features: ITEMS.slice(0, 3) });
    expect(rowsOf(built)).toHaveLength(1);
    const legend = byId(built.children, built.section.childrenIds.at(-1)!);
    expect(textOf(legend)).toBe("1  Blend|  Maple and spice.|2  Tumbler|  Keeps it hot.|3  Cookies|  For the table.");
  });

  it("takes an image-rows list word for word", () => {
    const section = { templateId: "image-rows", params: { headline: "Gifts", features: ITEMS.slice(0, 3) } };
    expect(recastSection({ section, templateId: "numbered-grid" })).toEqual({
      templateId: "numbered-grid",
      params: section.params,
    });
  });
});

const STATS = [
  { value: "212", label: "drinks" },
  { value: "38", label: "Stars" },
  { value: "14", label: "stores" },
];

describe("stats-grid", () => {
  it("lays numbers two to a row on the ground, a rule above each row", () => {
    const built = buildFrom("stats-grid", { stats: STATS });
    expect(built.section.properties.surface).toBeUndefined();
    const kinds = built.section.childrenIds.map((id) => byId(built.children, id).type);
    expect(kinds).toEqual(["divider", "row", "divider", "row"]);
    const [, lastRow] = rowsOf(built);
    const [, empty] = columnsOfRow(built, lastRow!);
    expect(empty!.childrenIds).toHaveLength(0);
  });

  it("is what a second stats band becomes", () => {
    const stats = { templateId: "stats", params: { stats: STATS } };
    const result = separateAdjacentLayouts([stats, { templateId: "cta", params: {} }, stats]);
    expect(result[2]).toEqual({ templateId: "stats-grid", params: { stats: STATS } });
  });
});

describe("deadline-cards", () => {
  it("puts each date above its label so the dates line up, on the ground", () => {
    const built = buildFrom("deadline-cards", {
      features: [
        { title: "Dec 18", body: "Standard shipping" },
        { title: "Dec 21", body: "Express" },
      ],
    });
    expect(built.section.properties.surface).toBeUndefined();
    const [row] = rowsOf(built);
    for (const column of columnsOfRow(built, row!)) {
      const [date, label] = column.childrenIds.map((id) => byId(built.children, id));
      expect(textOf(date!)).toMatch(/^Dec \d+$/);
      expect((label as TextBlock).properties.textTransform).toBe("uppercase");
    }
  });

  it("is never imposed by the composition rules", () => {
    const steps = { templateId: "steps", params: { features: ITEMS.slice(0, 2) } };
    const result = separateAdjacentLayouts([steps, { templateId: "cta", params: {} }, steps]);
    expect(result.some((plan) => "templateId" in plan && plan.templateId === "deadline-cards")).toBe(false);
  });
});
