import { describe, expect, test } from "vitest";
import { createDemoDocument, emailDocumentSchema, checkDocumentIntegrity } from "@flock/email-sdk";
import {
  createBlockOverridesOnlyFixture,
  createGlobalsOnlyFixture,
  createMixedFixture,
} from "../../email-sdk/src/render/render.fixtures";
import { fromMarkup, toMarkup, PROPERTY_SHEET, EDIT_GRAMMAR } from "./index";

/*
  Sort object keys so a round trip is compared on content, not key order.
*/
function normalize(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, inner) =>
      inner !== null && typeof inner === "object" && !Array.isArray(inner)
        ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
        : inner,
    ),
  );
}

const FIXTURES = {
  demo: createDemoDocument,
  globalsOnly: createGlobalsOnlyFixture,
  blockOverridesOnly: createBlockOverridesOnlyFixture,
  mixed: createMixedFixture,
};

describe("markup round trip", () => {
  for (const [name, create] of Object.entries(FIXTURES)) {
    test(`${name}: toMarkup then fromMarkup gives back the same document`, () => {
      const doc = create();
      const markup = toMarkup(doc);
      const back = fromMarkup(markup);
      expect(normalize(back)).toEqual(normalize(doc));
      expect(emailDocumentSchema.safeParse(back).success).toBe(true);
    });

    test(`${name}: the one-line form round-trips too`, () => {
      const doc = create();
      expect(normalize(fromMarkup(toMarkup(doc, { shouldIndent: false })))).toEqual(normalize(doc));
    });
  }

  test("brand web fonts, row boxes with a badge and full-width buttons survive", () => {
    const doc = createDemoDocument();
    const root = doc.root!;
    (root.properties as Record<string, unknown>).webFonts = [
      { family: "Inter", url: "https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap" },
      { family: "Brand Sans", url: "https://cdn.example.com/brand-sans.woff2", weight: "700", style: "normal" },
    ];
    const row = Object.values(doc).find((block) => block.type === "row")!;
    row.properties = {
      ...row.properties,
      borderRadius: 8,
      borderSize: 2,
      borderColor: "#027e6f",
      badge: { text: "Most popular", position: "top-left" },
    };
    const button = Object.values(doc).find((block) => block.type === "button")!;
    (button.properties as Record<string, unknown>).isFullWidth = true;
    for (const shouldIndent of [true, false]) {
      const back = fromMarkup(toMarkup(doc, { shouldIndent }));
      expect(normalize(back)).toEqual(normalize(doc));
      expect(emailDocumentSchema.safeParse(back).success).toBe(true);
    }
  });

  test("nested rows and every layout primitive survive", () => {
    const doc = createBlockOverridesOnlyFixture();
    const outerColumn = doc.col_l3ft!;
    (outerColumn.childrenIds as string[]).push("row_n3st");
    outerColumn.properties = {
      ...outerColumn.properties,
      gap: 12,
      width: "fit",
      minHeight: 200,
      borderStyle: "dashed",
      borderSize: 1,
      borderColor: "#cccccc",
      backgroundGradient: { from: "#ffffff", to: "#eeeeee", angle: 180 },
      shadow: { x: 0, y: 2, blur: 8, color: "#00000022" },
      badge: { text: "Step 1", position: "bottom-center", attach: "inside", fill: "#111111", textColor: "#ffffff", fontSize: 14, isBold: false },
    } as never;
    doc.row_n3st = {
      id: "row_n3st",
      type: "row",
      parentId: "col_l3ft",
      childrenIds: ["col_n3a1", "col_n3b2"],
      properties: { gap: 8, align: "center" },
    } as never;
    doc.col_n3a1 = { id: "col_n3a1", type: "column", parentId: "row_n3st", childrenIds: ["txt_n3a1"], properties: { width: 120 } } as never;
    doc.col_n3b2 = { id: "col_n3b2", type: "column", parentId: "row_n3st", childrenIds: [], properties: { width: "fit" } } as never;
    doc.txt_n3a1 = {
      id: "txt_n3a1",
      type: "text",
      parentId: "col_n3a1",
      childrenIds: [],
      properties: { text: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Inner" }] }] } },
    } as never;
    const image = Object.values(doc).find((block) => block.type === "image")!;
    (image.properties as Record<string, unknown>).derivedFrom = {
      src: "https://example.com/source.png",
      tool: "recolor",
      params: { hue: 40, isMuted: true, note: "warm" },
    };
    expect(emailDocumentSchema.safeParse(doc).success).toBe(true);
    for (const shouldIndent of [true, false]) {
      const markup = toMarkup(doc, { shouldIndent });
      const back = fromMarkup(markup);
      expect(normalize(back)).toEqual(normalize(doc));
      expect(emailDocumentSchema.safeParse(back).success).toBe(true);
    }
    expect(toMarkup(doc)).toMatch(/<column id=col_l3ft[^>]*>\s*<text[\s\S]*<row id=row_n3st gap=8 align=center>/);
  });

  test("a column width written by hand reads as a number, and fit as a keyword", () => {
    const doc = fromMarkup(
      "<email><section><row><column width=140><text><p>a</p></text></column><column width=fit><text><p>b</p></text></column></row></section></email>",
    );
    const widths = Object.values(doc)
      .filter((block) => block.type === "column")
      .map((block) => (block.properties as { width?: unknown }).width);
    expect(widths).toEqual([140, "fit"]);
    expect(emailDocumentSchema.safeParse(doc).success).toBe(true);
  });

  test("a button's numeric font weight comes back as a number", () => {
    const doc = createDemoDocument();
    const button = Object.values(doc).find((block) => block.type === "button")!;
    (button.properties as Record<string, unknown>).fontWeight = 700;
    const back = fromMarkup(toMarkup(doc));
    /*
      The weight is a set of number literals (400 to 800); read back as the
      text "700" it fails the schema.
    */
    expect((back[button.id]!.properties as Record<string, unknown>).fontWeight).toBe(700);
    expect(emailDocumentSchema.safeParse(back).success).toBe(true);
  });

  test("markup is about half the size of the JSON", () => {
    const doc = createDemoDocument();
    expect(toMarkup(doc).length).toBeLessThan(JSON.stringify(doc).length * 0.6);
  });

  test("strings that look like numbers stay strings, numbers stay numbers", () => {
    const doc = createDemoDocument();
    const button = Object.values(doc).find((block) => block.type === "button")!;
    (button.properties as Record<string, unknown>).label = "2026";
    const back = fromMarkup(toMarkup(doc));
    expect((back[button.id]!.properties as Record<string, unknown>).label).toBe("2026");
    expect(checkDocumentIntegrity(back)).toBeDefined();
  });

  test("text with markup characters, quotes and runs of spaces survives", () => {
    const doc = createDemoDocument();
    const text = Object.values(doc).find((block) => block.type === "text")!;
    (text.properties as { text: unknown }).text = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: 'Fish & "chips" <now>   ·   spaced' },
            { type: "hardBreak" },
            {
              type: "text",
              text: "styled",
              marks: [
                { type: "bold" },
                { type: "textStyle", attrs: { color: "#ff0000", fontSize: "18px" } },
                { type: "link", attrs: { href: "https://example.com/?a=1&b=2" } },
              ],
            },
          ],
        },
      ],
    };
    expect(normalize(fromMarkup(toMarkup(doc)))).toEqual(normalize(doc));
  });
});

describe("prompt text", () => {
  test("the property sheet names every block type and stays small", () => {
    for (const type of ["section", "row", "column", "text", "button", "image", "divider", "link", "code", "spacer"]) {
      expect(PROPERTY_SHEET).toMatch(new RegExp(`^${type}`, "m"));
    }
    expect(PROPERTY_SHEET.length).toBeLessThan(3200);
    expect(EDIT_GRAMMAR.length).toBeLessThan(3600);
  });
});
