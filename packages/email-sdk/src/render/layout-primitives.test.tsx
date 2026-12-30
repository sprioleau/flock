import { describe, expect, it } from "vitest";
import { applyOperation } from "../operations/apply";
import { blockSchema } from "../schema/blocks";
import { createTextDoc } from "../schema/text";
import { emailDocumentSchema, type EmailDocument } from "../store/document";
import { checkDocumentIntegrity } from "../store/integrity";
import { renderToHTML } from "./render-to-html";
import { getShouldShrinkRowToContent } from "./blocks/RowBlockView";
import { createBlockOverridesOnlyFixture } from "./render.fixtures";

/*
  The composable layout primitives (docs/decisions/2026-12-17): nesting,
  box style, column sizing, row arrangement, badge and image provenance.
  Every test reads the rendered HTML or a validation result.
*/

type Properties = Record<string, unknown>;

let idCounter = 0;
function nextKey(): string {
  idCounter += 1;
  return idCounter.toString(36).padStart(4, "0");
}

/*
  Adds `row > column(s) > text` under a column and returns the new ids.
*/
function addNestedRow({
  document,
  columnId,
  rowProperties = {},
  columnProperties = [{}],
  texts,
}: {
  document: EmailDocument;
  columnId: string;
  rowProperties?: Properties;
  columnProperties?: Properties[];
  texts?: string[];
}): { rowId: string; columnIds: string[] } {
  const rowId = `row_${nextKey()}`;
  const columnIds = columnProperties.map(() => `col_${nextKey()}`);
  const host = document[columnId]!;
  (host as { childrenIds: string[] }).childrenIds.push(rowId);
  document[rowId] = { id: rowId, type: "row", parentId: columnId, childrenIds: columnIds, properties: rowProperties } as never;
  columnIds.forEach((id, index) => {
    const textId = `txt_${nextKey()}`;
    document[id] = { id, type: "column", parentId: rowId, childrenIds: [textId], properties: columnProperties[index] } as never;
    document[textId] = {
      id: textId,
      type: "text",
      parentId: id,
      childrenIds: [],
      properties: { text: createTextDoc(texts?.[index] ?? `Cell ${index + 1}`) },
    } as never;
  });
  return { rowId, columnIds };
}

function plainDocument(): EmailDocument {
  return createBlockOverridesOnlyFixture();
}

function rowOf(document: EmailDocument) {
  return document.row_tw0c!;
}

function setProperties({ document, blockId, properties }: { document: EmailDocument; blockId: string; properties: Properties }) {
  const block = document[blockId]!;
  block.properties = { ...(block.properties as Properties), ...properties } as never;
}

describe("nesting: a row inside a column", () => {
  it("is a valid document and renders as a nested table inside the column's cell", async () => {
    const document = plainDocument();
    addNestedRow({ document, columnId: "col_l3ft", columnProperties: [{}, {}], texts: ["Inner left", "Inner right"] });
    expect(emailDocumentSchema.safeParse(document).success).toBe(true);
    expect(checkDocumentIntegrity(document).errors).toEqual([]);
    const html = await renderToHTML(document);
    const outerColumn = html.indexOf('data-id="__react-email-column"');
    const innerLeft = html.indexOf("Inner left");
    const innerRight = html.indexOf("Inner right");
    expect(outerColumn).toBeGreaterThan(-1);
    expect(innerLeft).toBeGreaterThan(outerColumn);
    expect(innerRight).toBeGreaterThan(innerLeft);
    /*
      The inner row is a table inside the outer left cell: it opens after
      that cell and closes before the outer right cell's button.
    */
    const betweenOuterAndInner = html.slice(outerColumn, innerLeft);
    expect(betweenOuterAndInner).toContain('<table align="center" width="100%"');
    expect(innerRight).toBeLessThan(html.indexOf("Shop the launch"));
  });

  it("lets addBlock put a row into a column", () => {
    const document = plainDocument();
    const result = applyOperation(document, {
      name: "addBlock",
      parentId: "col_l3ft",
      index: 0,
      block: { id: "row_n3st", type: "row", parentId: "col_l3ft", childrenIds: [], properties: {} },
    });
    expect(result.isOk).toBe(true);
  });

  it("accepts three rows on one path and rejects a fourth with a clear message", () => {
    const document = plainDocument();
    const second = addNestedRow({ document, columnId: "col_l3ft" });
    const third = addNestedRow({ document, columnId: second.columnIds[0]! });
    expect(checkDocumentIntegrity(document).errors).toEqual([]);

    const tooDeep = structuredClone(document);
    addNestedRow({ document: tooDeep, columnId: third.columnIds[0]! });
    const errors = checkDocumentIntegrity(tooDeep).errors;
    expect(errors.map((error) => error.code)).toContain("nesting_too_deep");
    expect(errors.find((error) => error.code === "nesting_too_deep")!.message).toMatch(/at most 3 rows/);

    const result = applyOperation(document, {
      name: "addBlock",
      parentId: third.columnIds[0]!,
      index: 0,
      block: { id: "row_d33p", type: "row", parentId: third.columnIds[0]!, childrenIds: [], properties: {} },
    });
    expect(result.isOk).toBe(false);
    if (!result.isOk) {
      expect(result.errors[0]!.code).toBe("nesting_violation");
      expect(result.errors[0]!.message).toMatch(/at most 3 rows/);
    }
  });
});

describe("phones", () => {
  const runningCopy = "This sentence is long enough to read as running copy rather than a short label, so it stacks on phones.";

  it("stacks a nested row of running copy and hides a stacking row's gap cells", async () => {
    const document = plainDocument();
    addNestedRow({
      document,
      columnId: "col_l3ft",
      rowProperties: { gap: 12 },
      columnProperties: [{}, {}],
      texts: [runningCopy, runningCopy],
    });
    const html = await renderToHTML(document);
    const innerCells = html.match(/<td class="flock-stack[^"]*" data-id="__react-email-column"/g) ?? [];
    expect(innerCells.length).toBeGreaterThanOrEqual(2);
    expect(html).toMatch(/<td width="12" style="width:12px[^"]*" class="flock-gutter">/);
    expect(html).toContain(".flock-gutter{display:none!important}");
  });

  it("stacks a row whose fixed and fit cells leave its open cell too narrow for its words", async () => {
    const document = plainDocument();
    addNestedRow({
      document,
      columnId: "col_l3ft",
      rowProperties: { gap: 12 },
      columnProperties: [{}, { width: "fit" }, { width: 110 }],
      texts: ["Quarterly", "$9.00 USD per month, billed quarterly", "Select plan"],
    });
    const html = await renderToHTML(document);
    const innerCells = html.match(/<td[^>]*class="flock-stack[^"]*"[^>]*data-id="__react-email-column"|<td[^>]*data-id="__react-email-column"[^>]*class="flock-stack/g) ?? [];
    expect(innerCells.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps a row side by side when its fixed and fit cells leave room for the open cell", async () => {
    const document = plainDocument();
    /*
      The host column spans its row, so the nested row gets the full phone
      content width.
    */
    const outerRow = rowOf(document) as { childrenIds: string[] };
    outerRow.childrenIds = outerRow.childrenIds.filter((childId) => childId !== "col_r1gt");
    delete document.col_r1gt;
    for (const [blockId, block] of Object.entries(document)) {
      if (block.parentId === "col_r1gt") delete document[blockId];
    }
    setProperties({ document, blockId: "col_l3ft", properties: { widthPercent: undefined } });
    addNestedRow({
      document,
      columnId: "col_l3ft",
      rowProperties: { gap: 10 },
      columnProperties: [{ width: 32 }, {}, { width: "fit" }],
      texts: ["A", "Amazon", "€75"],
    });
    const html = await renderToHTML(document);
    expect(html).not.toMatch(/class="flock-stack/);
  });
});

describe("box style", () => {
  it("paints a gradient with its first color as the solid fallback", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_r1gt", properties: { backgroundGradient: { from: "#ff0000", to: "#0000ff", angle: 90 } } });
    const html = await renderToHTML(document);
    expect(html).toMatch(/background-color:#ff0000;[^"]*background-image:linear-gradient\(90deg, #ff0000, #0000ff\)/);
  });

  it("keeps an explicit background color as the fallback under a gradient", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "row_tw0c", properties: { backgroundGradient: { from: "#ff0000", to: "#0000ff", angle: 180 } } });
    const html = await renderToHTML(document);
    expect(html).toMatch(/background-color:#e0f2fe;[^"]*background-image:linear-gradient\(180deg, #ff0000, #0000ff\)/);
  });

  it("draws a dashed border", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_r1gt", properties: { borderSize: 2, borderColor: "#123456", borderStyle: "dashed" } });
    setProperties({ document, blockId: "row_tw0c", properties: { borderSize: 1, borderColor: "#abcdef", borderStyle: "dotted" } });
    const html = await renderToHTML(document);
    expect(html).toContain("border:2px dashed #123456");
    expect(html).toContain("border:1px dotted #abcdef");
  });

  it("casts a shadow", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_r1gt", properties: { shadow: { x: 0, y: 4, blur: 12, color: "#00000033" } } });
    const html = await renderToHTML(document);
    expect(html).toContain("box-shadow:0px 4px 12px #00000033");
  });

  it("sets a minimum height as the cell height", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_r1gt", properties: { minHeight: 240 } });
    setProperties({ document, blockId: "row_tw0c", properties: { minHeight: 300 } });
    const html = await renderToHTML(document);
    expect(html).toContain("height:240px");
    expect(html).toContain("height:300px");
  });

  it("rejects a gradient color that is not hex", () => {
    const parsed = blockSchema.safeParse({
      id: "col_aaaa",
      type: "column",
      parentId: "row_aaaa",
      childrenIds: [],
      properties: { backgroundGradient: { from: "red;x:y", to: "#000000", angle: 0 } },
    });
    expect(parsed.success).toBe(false);
  });
});

describe("column sizing and stacking", () => {
  it("fixes a column to a pixel width over its percentage", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_r1gt", properties: { width: 120 } });
    const html = await renderToHTML(document);
    const cell = html.match(/<td width="120"[^>]*>/)?.[0];
    expect(cell).toBeDefined();
    expect(cell).toContain("width:120px");
    expect(cell).not.toContain("width:35%");
  });

  it("keeps the words in a fit column whole, so the cell cannot shrink below its text", async () => {
    const document = plainDocument();
    addNestedRow({ document, columnId: "col_l3ft", columnProperties: [{}, { width: "fit" }], texts: ["Open cell", "Fit cell text"] });
    const html = await renderToHTML(document);
    const fitParagraph = html.match(/<p[^>]*>Fit cell text/)?.[0];
    const openParagraph = html.match(/<p[^>]*>Open cell/)?.[0];
    expect(fitParagraph).toBeDefined();
    expect(fitParagraph).not.toContain("word-break:break-word");
    expect(openParagraph).toContain("word-break:break-word");
  });

  it("shrinks a fit column to its content", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_r1gt", properties: { width: "fit" } });
    const html = await renderToHTML(document);
    expect(html).toMatch(/<td[^>]*style="width:1%;white-space:nowrap/);
    expect(html).not.toContain("width:35%");
  });

  it("puts a gap between a column's children", async () => {
    const document = plainDocument();
    const column = document.col_l3ft!;
    (column as { childrenIds: string[] }).childrenIds.push("txt_s3c0");
    document.txt_s3c0 = { id: "txt_s3c0", type: "text", parentId: "col_l3ft", childrenIds: [], properties: { text: createTextDoc("Second") } } as never;
    const withoutGap = await renderToHTML(document);
    setProperties({ document, blockId: "col_l3ft", properties: { gap: 18 } });
    const html = await renderToHTML(document);
    const between = html.slice(html.indexOf("Side-by-side copy."), html.indexOf("Second"));
    expect(between).toContain("height:18px");
    expect(withoutGap).not.toContain("height:18px");
  });
});

describe("row arrangement", () => {
  it("adds spacer cells of the gap width between columns", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "row_tw0c", properties: { gap: 16 } });
    const html = await renderToHTML(document);
    const between = html.slice(html.indexOf("Side-by-side copy."), html.indexOf("Shop the launch"));
    expect(between).toMatch(/<td width="16" style="width:16px[^"]*">/);
    expect(html.match(/<td width="16"/g)).toHaveLength(1);
  });

  it("drops the automatic gutter when the row sets its own gap", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_l3ft", properties: { paddingRight: undefined } });
    const withGutter = await renderToHTML(document);
    setProperties({ document, blockId: "row_tw0c", properties: { gap: 0 } });
    const html = await renderToHTML(document);
    function firstColumnOf(source: string): string {
      return source.match(/<td data-id="__react-email-column" style="width:65%;vertical-align:middle[^"]*"/)![0];
    }
    expect(firstColumnOf(withGutter)).not.toContain("padding-right:0px");
    expect(firstColumnOf(html)).toContain("padding-right:0px");
  });

  it("places a group of fixed cells to the right", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_l3ft", properties: { widthPercent: undefined, width: 100 } });
    setProperties({ document, blockId: "col_r1gt", properties: { widthPercent: undefined, width: 100 } });
    setProperties({ document, blockId: "row_tw0c", properties: { align: "right" } });
    const html = await renderToHTML(document);
    expect(html).toMatch(/<td align="right"[^>]*><table align="right"/);
  });

  it("shrinks a placed group of fit or fixed columns to its content, so blocks inside cannot stretch it", async () => {
    /*
      Blocks render as full-width tables; inside an auto-width group a
      full-width descendant makes the browser stretch the group across the
      row. A 1% group width keeps it at its content (its cells will not wrap).
    */
    const document = plainDocument();
    setProperties({ document, blockId: "col_l3ft", properties: { widthPercent: undefined, width: "fit" } });
    setProperties({ document, blockId: "col_r1gt", properties: { widthPercent: undefined, width: 100 } });
    setProperties({ document, blockId: "row_tw0c", properties: { align: "center" } });
    const html = await renderToHTML(document);
    expect(html).toMatch(/<td align="center"[^>]*><table align="center"[^>]*style="[^"]*width:1%/);
  });

  /*
    A 1% group sizes to its content's narrowest width. Text that may break
    anywhere has a narrowest width of one character, so with nothing wider
    beside it (an image that has not loaded) a fixed 300px text column
    collapsed into a strip one letter wide. A group of pixel columns knows
    the width it needs, so it cannot shrink below it (nor past the row on a
    phone).
  */
  it("keeps a placed group of pixel columns from shrinking below their summed width, capped at the row", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_l3ft", properties: { widthPercent: undefined, width: 300 } });
    setProperties({ document, blockId: "col_r1gt", properties: { widthPercent: undefined, width: 200 } });
    setProperties({ document, blockId: "row_tw0c", properties: { align: "left", gap: 20 } });
    const html = await renderToHTML(document);
    const group = html.match(/<td align="left"[^>]*><table align="left"[^>]*>/)?.[0] ?? "";
    const groupWidth = Number(/min-width:min\((\d+)px, 100%\)/.exec(group)?.[1]);
    /*
      The group fits its cells exactly: each pixel column's width and side
      padding as rendered, plus the 20px gap.
    */
    const cells = [...html.matchAll(/<td[^>]* width="(300|200)"[^>]*style="([^"]*)"/g)].map(([, width, style]) => {
      const side = (name: string) => Number(new RegExp(`${name}:(\\d+)px`).exec(style)?.[1] ?? 0);
      return Number(width) + side("padding-left") + side("padding-right");
    });
    expect(cells).toHaveLength(2);
    expect(groupWidth).toBe(cells[0]! + cells[1]! + 20);
  });

  /*
    A group with a "fit" column keeps 1% but cannot shrink below its pixel
    columns, nor past the row on a phone.
  */
  it("keeps a mixed group of fit and pixel columns from shrinking below its pixel columns", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_l3ft", properties: { widthPercent: undefined, width: "fit" } });
    setProperties({ document, blockId: "col_r1gt", properties: { widthPercent: undefined, width: 300 } });
    setProperties({ document, blockId: "row_tw0c", properties: { align: "left" } });
    const html = await renderToHTML(document);
    const group = html.match(/<td align="left"[^>]*><table align="left"[^>]*>/)?.[0] ?? "";
    expect(group).toMatch(/width:1%;min-width:min\(\d+px, 100%\)/);
    expect(Number(/min\((\d+)px/.exec(group)?.[1])).toBeGreaterThanOrEqual(300);
  });

  it("decides the shrink from the columns alone, so the editor canvas makes the same call", () => {
    expect(getShouldShrinkRowToContent([{ type: "column", properties: { width: "fit" } }, { type: "column", properties: { width: 80 } }])).toBe(true);
    expect(getShouldShrinkRowToContent([{ type: "column", properties: { width: "fit" } }, { type: "column", properties: { widthPercent: 50 } }])).toBe(false);
    expect(getShouldShrinkRowToContent([])).toBe(false);
  });

  it("keeps a placed group with a percent column at its natural width", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_l3ft", properties: { widthPercent: undefined, width: "fit" } });
    setProperties({ document, blockId: "row_tw0c", properties: { align: "center" } });
    const html = await renderToHTML(document);
    expect(html).toMatch(/<td align="center"[^>]*><table align="center"/);
    expect(html).not.toMatch(/<td align="center"[^>]*><table align="center"[^>]*style="[^"]*width:1%/);
  });

  it("leaves an unarranged row as it always was", async () => {
    const html = await renderToHTML(plainDocument());
    expect(html).not.toMatch(/<td align="(left|center|right)"[^>]*><table align=/);
  });
});

describe("badge", () => {
  it("sits flush on the top edge of a column, its outer corner following the box radius", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_r1gt", properties: {
      borderRadius: 12,
      borderSize: 2,
      borderColor: "#027e6f",
      paddingTop: 20,
      badge: { text: "Top pick", position: "top-left" },
    } });
    const html = await renderToHTML(document);
    const badge = html.match(/<td style="([^"]*)">Top pick<\/td>/);
    expect(badge).not.toBeNull();
    expect(badge![1]).toContain("background-color:#027e6f");
    expect(badge![1]).toContain("border-top-left-radius:10px");
    /*
      Flush on the edge: the padding moves to an inner cell after the badge.
    */
    expect(html.indexOf("Top pick")).toBeLessThan(html.indexOf("padding-top:20px"));
    const column = html.match(/<td data-id="__react-email-column" style="[^"]*border:2px solid #027e6f[^"]*"/)![0];
    expect(column).not.toContain("padding-top:20px");
  });

  it("sits flush on the bottom edge, to the right", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "col_r1gt", properties: {
      borderRadius: 8,
      badge: { text: "Ends soon", position: "bottom-right", fill: "#111111", textColor: "#fefefe" },
    } });
    const html = await renderToHTML(document);
    const badge = html.match(/<td style="([^"]*)">Ends soon<\/td>/)![1];
    expect(badge).toContain("background-color:#111111");
    expect(badge).toContain("color:#fefefe");
    expect(badge).toContain("border-bottom-right-radius:8px");
    expect(html).toMatch(/<td align="right"[^>]*><table align="right"[^>]*><tbody><tr><td style="[^"]*">Ends soon/);
    expect(html.indexOf("Ends soon")).toBeGreaterThan(html.indexOf("Shop the launch"));
  });

  it("sits inside the padding as a pill at the top center of a row", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "row_tw0c", properties: { badge: { text: "New", position: "top-center", attach: "inside" } } });
    const html = await renderToHTML(document);
    const badge = html.match(/<td style="([^"]*)">New<\/td>/)![1];
    expect(badge).toContain("border-radius:999px");
    expect(html).toMatch(/<td align="center"[^>]*><table align="center"[^>]*><tbody><tr><td style="[^"]*">New/);
    /*
      Inside: the badge comes after the padded cell opens.
    */
    expect(html.indexOf("padding-top:8px")).toBeLessThan(html.indexOf(">New<"));
    expect(html.indexOf(">New<")).toBeLessThan(html.indexOf("Side-by-side copy."));
  });

  it("sits on the bottom edge of a row, after its columns", async () => {
    const document = plainDocument();
    setProperties({ document, blockId: "row_tw0c", properties: { borderSize: 2, borderColor: "#333333", badge: { text: "Limited", position: "bottom-left" } } });
    const html = await renderToHTML(document);
    const badge = html.match(/<td style="([^"]*)">Limited<\/td>/)![1];
    expect(badge).toContain("background-color:#333333");
    expect(html.indexOf("Limited")).toBeGreaterThan(html.indexOf("Shop the launch"));
  });

  it("defaults its fill to the heading color when the box has no border", async () => {
    const document = plainDocument();
    (document.root as { properties: Properties }).properties = { globals: { heading1TextColor: "#5a189a" } };
    setProperties({ document, blockId: "col_r1gt", properties: { badge: { text: "Hi", position: "top-left", attach: "inside" } } });
    const html = await renderToHTML(document);
    expect(html.match(/<td style="([^"]*)">Hi<\/td>/)![1]).toContain("background-color:#5a189a");
  });

  it("rejects an empty or overlong label", () => {
    for (const text of ["", "x".repeat(41)]) {
      const parsed = blockSchema.safeParse({
        id: "row_aaaa",
        type: "row",
        parentId: "sec_aaaa",
        childrenIds: [],
        properties: { badge: { text, position: "top-left" } },
      });
      expect(parsed.success).toBe(false);
    }
  });
});

describe("image provenance", () => {
  it("accepts derivedFrom and renders the image exactly as without it", async () => {
    const document = plainDocument();
    const before = await renderToHTML(document);
    setProperties({ document, blockId: "img_h3r0", properties: {
      derivedFrom: { src: "https://example.com/clean.png", tool: "set-type", params: { headline: "Spring", size: 48, isBold: true } },
    } });
    expect(emailDocumentSchema.safeParse(document).success).toBe(true);
    expect(await renderToHTML(document)).toBe(before);
  });
});
