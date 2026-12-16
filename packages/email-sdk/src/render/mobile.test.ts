import { describe, expect, it } from "vitest";
import type { Block } from "../schema/blocks";
import type { TextDoc } from "../schema/text";
import type { EmailDocument } from "../store/document";
import { checkEmailCompatibility } from "../qa/check-compatibility";
import { renderToHTML } from "./render-to-html";

/*
  Phone rendering: nothing in a rendered email may demand more width than a
  phone has, rows of running copy stack, and display type steps down — all
  without touching what a desktop client renders.
*/

/*
  A 375px phone, less the section's 40px padding each side: the width a
  block inside the section actually has.
*/
const PHONE_CONTENT_WIDTH = 375 - 40 - 40;

const RUNNING_COPY =
  "Every jacket starts with a question: how could it be better, and last longer? We tested, tweaked and tested again until it earned its place.";

function paragraph(text: string): TextDoc {
  return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}

function displayHeadline(text: string, fontSize: string): TextDoc {
  return {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text, marks: [{ type: "textStyle", attrs: { fontSize } }] }],
      },
    ],
  };
}

/*
  root > one section (40px side padding on the 600px measure) holding the
  given blocks. `blocks` are the section's direct children, in order, plus
  any descendants they need.
*/
function documentWith(sectionChildren: string[], blocks: Block[]): EmailDocument {
  const document: EmailDocument = {
    root: { id: "root", type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
    sec_aaaa: {
      id: "sec_aaaa",
      type: "section",
      parentId: "root",
      childrenIds: sectionChildren,
      properties: { paddingLeft: 40, paddingRight: 40, paddingTop: 24, paddingBottom: 24 },
    },
  };
  for (const block of blocks) {
    document[block.id] = block;
  }
  return document;
}

function twoColumnRow(leftText: string, rightText: string): Block[] {
  return [
    { id: "row_aaaa", type: "row", parentId: "sec_aaaa", childrenIds: ["col_left", "col_gapp", "col_rght"], properties: {} },
    { id: "col_left", type: "column", parentId: "row_aaaa", childrenIds: ["txt_left"], properties: { widthPercent: 48 } },
    { id: "col_gapp", type: "column", parentId: "row_aaaa", childrenIds: ["spc_gapp"], properties: { widthPercent: 4 } },
    { id: "col_rght", type: "column", parentId: "row_aaaa", childrenIds: ["txt_rght"], properties: { widthPercent: 48 } },
    { id: "txt_left", type: "text", parentId: "col_left", childrenIds: [], properties: { text: paragraph(leftText) } },
    { id: "spc_gapp", type: "spacer", parentId: "col_gapp", childrenIds: [], properties: { height: 16 } },
    { id: "txt_rght", type: "text", parentId: "col_rght", childrenIds: [], properties: { text: paragraph(rightText) } },
  ] as Block[];
}

/*
  The widest fixed pixel demand any single element makes: an explicit pixel
  width, or the left plus right padding it can never give up. max-width is
  not a demand — it only caps.
*/
function widestFixedPixelDemand(html: string): number {
  let widest = 0;
  for (const [, style] of html.matchAll(/style="([^"]*)"/g)) {
    const width = /(?:^|;)width:(\d+)px/.exec(style ?? "");
    const left = /padding-left:(\d+)px/.exec(style ?? "");
    const right = /padding-right:(\d+)px/.exec(style ?? "");
    widest = Math.max(
      widest,
      width === null ? 0 : Number(width[1]),
      Number(left?.[1] ?? 0) + Number(right?.[1] ?? 0),
    );
  }
  for (const [, width] of html.matchAll(/\swidth="(\d+)"/g)) {
    widest = Math.max(widest, Number(width));
  }
  return widest;
}

function percentWidthsOfDividerCells(html: string): number[] {
  return [...html.matchAll(/<td width="([\d.]+)%"/g)].map(([, percent]) => Number(percent));
}

describe("multi-column rows on phones", () => {
  it("stacks a row of running copy below the phone breakpoint, hiding the spacer-only gutter", async () => {
    const html = await renderToHTML(documentWith(["row_aaaa"], twoColumnRow(RUNNING_COPY, RUNNING_COPY)));

    expect(html).toContain("@media only screen and (max-width:480px)");
    expect(html).toMatch(/\.flock-stack\{display:block!important;width:100%!important/);
    /*
      The left column already closes on its paragraph's 24px inset, so it
      stacks flush: a second 24px gap would double the space.
    */
    expect(html).not.toContain('class="flock-stack flock-stack-gap"');
    expect(html.match(/class="flock-gutter"/g)).toHaveLength(1);
    expect(html.match(/class="flock-stack"/g)).toHaveLength(2);
    /*
      The columns stay percentage cells, so even a client that ignores the
      <style> gets columns that shrink rather than a sideways scroll.
    */
    expect(html).toContain("width:48%");
    expect(widestFixedPixelDemand(html)).toBeLessThanOrEqual(PHONE_CONTENT_WIDTH);
  });

  it("adds the stack gap only under a column that does not already end on one", async () => {
    const blocks = twoColumnRow(RUNNING_COPY, RUNNING_COPY).map((block) =>
      block.id === "txt_left" ? ({ ...block, properties: { ...block.properties, paddingBottom: 0 } } as Block) : block,
    );
    const html = await renderToHTML(documentWith(["row_aaaa"], blocks));
    expect(html.match(/class="flock-stack flock-stack-gap"/g)).toHaveLength(1);
    expect(html).toContain(".flock-stack-gap{margin-bottom:24px!important}");
  });

  it("keeps a grid of short labels side by side, with no phone rules at all", async () => {
    const html = await renderToHTML(documentWith(["row_aaaa"], twoColumnRow("25% off · Rain jacket", "30% off · Fleece")));

    expect(html).not.toContain("<style");
    expect(html).not.toContain("flock-stack");
    expect(html).not.toContain("flock-gutter");
  });

  /*
    Batch 04, Allbirds at 390px: three tiles titled "Merino wool",
    "Eucalyptus tree fiber" and "Sugar cane" broke "Eucalyptus" mid-word,
    since a third of a phone is narrower than the word at heading size.
  */
  function threeTileRow(titles: readonly string[]): Block[] {
    const ids = ["col_aaa1", "col_aaa2", "col_aaa3"];
    return [
      { id: "row_aaaa", type: "row", parentId: "sec_aaaa", childrenIds: ids, properties: {} },
      ...titles.flatMap((title, index) => [
        { id: ids[index]!, type: "column", parentId: "row_aaaa", childrenIds: [`txt_aaa${index + 1}`], properties: { widthPercent: 33 } },
        {
          id: `txt_aaa${index + 1}`,
          type: "text",
          parentId: ids[index]!,
          childrenIds: [],
          properties: {
            text: {
              type: "doc",
              content: [
                { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: title }] },
                { type: "paragraph", content: [{ type: "text", text: "Soft and cozy." }] },
              ],
            },
          },
        },
      ]),
    ] as Block[];
  }

  it("stacks three tiles when a title word is wider than a third of a phone", async () => {
    const html = await renderToHTML(documentWith(["row_aaaa"], threeTileRow(["Merino wool", "Eucalyptus tree fiber", "Sugar cane"])));
    expect(html.match(/class="flock-stack[^"]*"/g)).toHaveLength(3);
  });

  it("keeps three tiles of short words side by side", async () => {
    const html = await renderToHTML(documentWith(["row_aaaa"], threeTileRow(["Merino wool", "Tree fiber", "Sugar cane"])));
    expect(html).not.toContain("flock-stack");
  });

  it("keeps a column painted with a photo when its row stacks, even though it holds only a spacer", async () => {
    const blocks = twoColumnRow(RUNNING_COPY, "");
    const photoColumn = blocks.find((block) => block.id === "col_gapp");
    if (photoColumn?.type !== "column") {
      throw new Error("fixture lost its gutter column");
    }
    photoColumn.properties = { widthPercent: 4, backgroundImageUrl: "https://cdn.example.com/jacket.jpg" };
    const html = await renderToHTML(documentWith(["row_aaaa"], blocks));

    expect(html).toContain('class="flock-stack');
    expect(html).not.toContain('class="flock-gutter"');
  });

  it("draws a short inset divider in proportion, so it never demands more than a phone's width", async () => {
    const html = await renderToHTML(
      documentWith(
        ["div_aaaa"],
        [
          {
            id: "div_aaaa",
            type: "divider",
            parentId: "sec_aaaa",
            childrenIds: [],
            properties: { paddingLeft: 180, paddingRight: 180, paddingBottom: 22 },
          },
        ] as Block[],
      ),
    );

    expect(widestFixedPixelDemand(html)).toBeLessThanOrEqual(PHONE_CONTENT_WIDTH);
    /*
      Desktop is unchanged: on the 520px inside the section's padding, the
      three cells land on exactly the 180 / 160 / 180 pixels the padding gave.
    */
    const [left = 0, line = 0, right = 0] = percentWidthsOfDividerCells(html);
    expect(Math.round((left / 100) * 520)).toBe(180);
    expect(Math.round((line / 100) * 520)).toBe(160);
    expect(Math.round((right / 100) * 520)).toBe(180);
    expect(html).toContain("padding-bottom:22px");
  });
});

describe("display headlines on phones", () => {
  it("steps a display-size headline down on phones, through a class on that run only", async () => {
    const html = await renderToHTML(
      documentWith(
        ["txt_head"],
        [
          {
            id: "txt_head",
            type: "text",
            parentId: "sec_aaaa",
            childrenIds: [],
            properties: { text: displayHeadline("The Season Sale", "64px") },
          },
        ] as Block[],
      ),
    );

    expect(html).toContain('class="flock-display-64"');
    expect(html).toContain(".flock-display-64{font-size:40px!important}");
    /*
      The desktop size is still what the inline style says.
    */
    expect(html).toMatch(/class="flock-display-64" style="font-size:64px"/);
  });

  it("emits no phone rule for headlines below display size", async () => {
    const html = await renderToHTML(
      documentWith(
        ["txt_head"],
        [
          {
            id: "txt_head",
            type: "text",
            parentId: "sec_aaaa",
            childrenIds: [],
            properties: { text: displayHeadline("The Season Sale", "32px") },
          },
        ] as Block[],
      ),
    );

    expect(html).not.toContain("<style");
    expect(html).not.toContain("flock-display");
  });

  it("does not report the renderer's own phone rule to the user before send", async () => {
    const result = await checkEmailCompatibility({
      doc: documentWith(
        ["txt_head"],
        [
          {
            id: "txt_head",
            type: "text",
            parentId: "sec_aaaa",
            childrenIds: [],
            properties: { text: displayHeadline("The Season Sale", "64px") },
          },
        ] as Block[],
      ),
    });

    expect(result.isChecked).toBe(true);
    expect(result.isChecked && result.findings.map((finding) => finding.featureTitle)).not.toContain("@media");
  });
});

describe("fill-row images on phones", () => {
  function textAndFillImageRow(fillRow: { ratio?: number }): Block[] {
    return [
      { id: "row_aaaa", type: "row", parentId: "sec_aaaa", childrenIds: ["col_left", "col_rght"], properties: {} },
      { id: "col_left", type: "column", parentId: "row_aaaa", childrenIds: ["txt_left"], properties: { widthPercent: 50 } },
      { id: "col_rght", type: "column", parentId: "row_aaaa", childrenIds: ["img_rght"], properties: { widthPercent: 50 } },
      { id: "txt_left", type: "text", parentId: "col_left", childrenIds: [], properties: { text: paragraph(RUNNING_COPY) } },
      {
        id: "img_rght",
        type: "image",
        parentId: "col_rght",
        childrenIds: [],
        properties: { src: "https://cdn.example.com/jacket.jpg", alt: "Jacket", fillRow },
      },
    ] as Block[];
  }

  it("caps a stacked fill-row image's height, so a tall crop never becomes a full-width sliver", async () => {
    const html = await renderToHTML(documentWith(["row_aaaa"], textAndFillImageRow({ ratio: 0.5 })));

    expect(html).toContain('class="flock-fill-row"');
    /*
      Proportion-preserving: width gives way to the height cap, so no
      client needs object-fit to avoid squashing the photo.
    */
    expect(html).toContain(
      ".flock-stack .flock-fill-row{width:auto!important;max-width:100%!important;height:auto!important;max-height:420px!important}",
    );
  });

  it("adds no fill-row rule to an email without one", async () => {
    const html = await renderToHTML(documentWith(["row_aaaa"], twoColumnRow(RUNNING_COPY, RUNNING_COPY)));
    expect(html).not.toContain("flock-fill-row");
  });
});
