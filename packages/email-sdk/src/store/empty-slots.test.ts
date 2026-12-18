import { describe, expect, it } from "vitest";
import { applyOperation } from "../operations/apply";
import type { Operation } from "../operations/ops";
import { renderToHTML } from "../render/render-to-html";
import { renderToJSON, type RenderedEmailNode } from "../render/render-to-json";
import { renderToPlainText } from "../render/render-to-plain-text";
import type { ColumnBlock, RowBlock, SectionBlock } from "../schema/blocks";
import { createSampleDocument, type EmailDocument } from "./document";
import { findEmptyColumnIds, stripEmptyColumnSlots } from "./empty-slots";
import { checkDocumentIntegrity } from "./integrity";

/*
  Sample document row (createSampleDocument):
    sec_c3d4 → row_k1l2 → col_m3n4 (60%): [txt_r7s8], col_p5q6 (40%): [btn_t9u0]
*/

function applyOrThrow(document: EmailDocument, operation: Operation): EmailDocument {
  const result = applyOperation(document, operation);
  if (!result.isOk) {
    throw new Error(result.errors.map((error) => error.message).join(" | "));
  }
  return result.doc;
}

/*
  Live delete of col_m3n4's only block: the column stays as an empty slot.
*/
function createDocumentWithEmptySlot(): EmailDocument {
  return applyOrThrow(createSampleDocument(), {
    name: "removeBlock",
    blockId: "txt_r7s8",
    shouldRemoveEmptyAncestors: true,
    shouldKeepEmptyColumnSlots: true,
  });
}

/*
  Both columns of row_k1l2 emptied (the no-cascade removal empties the second).
*/
function createDocumentWithEmptyRow(): EmailDocument {
  return applyOrThrow(createDocumentWithEmptySlot(), { name: "removeBlock", blockId: "btn_t9u0" });
}

/*
  A second row of three width-free columns in sec_a1b2, the middle one empty.
*/
function createDocumentWithWidthFreeRow(): EmailDocument {
  const document = createDocumentWithEmptySlot();
  const row: RowBlock = {
    id: "row_w1w1",
    type: "row",
    parentId: "sec_a1b2",
    childrenIds: ["col_w2w2", "col_w3w3", "col_w4w4"],
    properties: {},
  };
  function column(id: string, childrenIds: string[]): ColumnBlock {
    return { id, type: "column", parentId: "row_w1w1", childrenIds, properties: {} };
  }
  const section = document.sec_a1b2 as SectionBlock;
  return {
    ...document,
    sec_a1b2: { ...section, childrenIds: [...section.childrenIds, "row_w1w1"] },
    row_w1w1: row,
    col_w2w2: column("col_w2w2", ["div_w5w5"]),
    col_w3w3: column("col_w3w3", []),
    col_w4w4: column("col_w4w4", ["div_w6w6"]),
    div_w5w5: { id: "div_w5w5", type: "divider", parentId: "col_w2w2", childrenIds: [], properties: {} },
    div_w6w6: { id: "div_w6w6", type: "divider", parentId: "col_w4w4", childrenIds: [], properties: {} },
  } as EmailDocument;
}

function collectBlockIds(node: RenderedEmailNode): string[] {
  return [node.block.id, ...node.children.flatMap(collectBlockIds)];
}

describe("findEmptyColumnIds", () => {
  it("finds nothing in a document whose columns all hold content", () => {
    expect(findEmptyColumnIds(createSampleDocument())).toEqual([]);
  });

  it("lists empty columns in document order, not insertion order", () => {
    /*
      row_w1w1 was inserted last but sits in sec_a1b2, before sec_c3d4.
    */
    const document = createDocumentWithWidthFreeRow();
    expect(findEmptyColumnIds(document)).toEqual(["col_w3w3", "col_m3n4"]);
    expect(findEmptyColumnIds(createDocumentWithEmptyRow())).toEqual(["col_m3n4", "col_p5q6"]);
  });
});

describe("stripEmptyColumnSlots", () => {
  it("keeps an empty column that draws a box (a photo background with a label) in the export", async () => {
    const document = createDocumentWithEmptySlot();
    const boxed = {
      ...document,
      col_m3n4: {
        ...document.col_m3n4!,
        properties: {
          ...document.col_m3n4!.properties,
          backgroundImageUrl: "https://cdn.test/photo.jpg",
          minHeight: 200,
          badge: { text: "New", position: "top-left", attach: "inside" },
        },
      },
    } as EmailDocument;
    expect(findEmptyColumnIds(boxed)).not.toContain("col_m3n4");
    const html = await renderToHTML(boxed);
    expect(html).toContain("https://cdn.test/photo.jpg");
    expect(html).toContain(">New<");
  });

  it("removes the empty column and rescales the survivor's explicit width to 100", () => {
    const stripped = stripEmptyColumnSlots(createDocumentWithEmptySlot());
    expect(stripped.col_m3n4).toBeUndefined();
    expect((stripped.row_k1l2 as RowBlock).childrenIds).toEqual(["col_p5q6"]);
    expect((stripped.col_p5q6 as ColumnBlock).properties.widthPercent).toBe(100);
    expect(checkDocumentIntegrity(stripped).isValid).toBe(true);
  });

  it("rescales several explicit survivors proportionally to sum to exactly 100", () => {
    const document = createDocumentWithEmptySlot();
    const thirdColumn: ColumnBlock = {
      id: "col_x1x1",
      type: "column",
      parentId: "row_k1l2",
      childrenIds: [],
      properties: { widthPercent: 30 },
    };
    const withThree = {
      ...document,
      row_k1l2: { ...document.row_k1l2!, childrenIds: ["col_m3n4", "col_p5q6", "col_x1x1"] },
      col_m3n4: { ...document.col_m3n4!, childrenIds: ["txt_x2x2"], properties: { widthPercent: 30 } },
      col_x1x1: thirdColumn,
      txt_x2x2: { ...createSampleDocument().txt_r7s8!, id: "txt_x2x2", parentId: "col_m3n4" },
    } as EmailDocument;
    const stripped = stripEmptyColumnSlots(withThree);
    /*
      Survivors 30 and 40 of 70 → 42.86 + 57.14 = 100.
    */
    expect((stripped.col_m3n4 as ColumnBlock).properties.widthPercent).toBe(42.86);
    expect((stripped.col_p5q6 as ColumnBlock).properties.widthPercent).toBe(57.14);
  });

  it("keeps a width-free row width-free (equal split) after a column leaves", () => {
    const stripped = stripEmptyColumnSlots(createDocumentWithWidthFreeRow());
    expect((stripped.row_w1w1 as RowBlock).childrenIds).toEqual(["col_w2w2", "col_w4w4"]);
    expect((stripped.col_w2w2 as ColumnBlock).properties.widthPercent).toBeUndefined();
    expect((stripped.col_w4w4 as ColumnBlock).properties.widthPercent).toBeUndefined();
  });

  it("removes a row left with no columns and unlinks it from its section", () => {
    const stripped = stripEmptyColumnSlots(createDocumentWithEmptyRow());
    expect(stripped.row_k1l2).toBeUndefined();
    expect(stripped.col_m3n4).toBeUndefined();
    expect(stripped.col_p5q6).toBeUndefined();
    expect((stripped.sec_c3d4 as SectionBlock).childrenIds).toEqual([]);
    expect(checkDocumentIntegrity(stripped).isValid).toBe(true);
  });

  it("never mutates its input", () => {
    const document = createDocumentWithEmptyRow();
    const before = structuredClone(document);
    stripEmptyColumnSlots(document);
    expect(document).toEqual(before);
  });
});

describe("export renderers strip empty column slots", () => {
  it("renderToHTML leaves no trace of the empty column and gives the survivor the full row", async () => {
    const html = await renderToHTML(createDocumentWithEmptySlot(), { isBlockAnnotated: true });
    expect(html).not.toContain('"col_m3n4"');
    expect(html).toContain('"col_p5q6"');
    expect(html).toContain("width:100%");
    expect(html).not.toContain("width:60%");
  });

  it("renderToHTML drops a row whose columns are all empty, without throwing", async () => {
    const html = await renderToHTML(createDocumentWithEmptyRow(), { isBlockAnnotated: true });
    expect(html).not.toContain('"row_k1l2"');
    expect(html).toContain('"sec_c3d4"');
  });

  it("renderToPlainText and renderToJSON render a document with empty slots", async () => {
    const document = createDocumentWithEmptyRow();
    await expect(renderToPlainText(document)).resolves.toContain("WELCOME TO FLOCK");
    const renderedIds = collectBlockIds(renderToJSON(document));
    expect(renderedIds).not.toContain("row_k1l2");
    expect(renderedIds).not.toContain("col_m3n4");
  });
});
