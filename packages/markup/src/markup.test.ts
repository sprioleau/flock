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

  test("brand web fonts, row cards with an edge tab and full-width buttons survive", () => {
    const doc = createDemoDocument();
    const root = doc.root!;
    (root.properties as Record<string, unknown>).webFonts = [
      { family: "Inter", url: "https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap" },
      { family: "Brand Sans", url: "https://cdn.example.com/brand-sans.woff2", weight: "700", style: "normal" },
    ];
    const row = Object.values(doc).find((block) => block.type === "row")!;
    row.properties = { ...row.properties, borderRadius: 8, borderSize: 2, borderColor: "#027e6f", edgeLabel: "Most popular" };
    const button = Object.values(doc).find((block) => block.type === "button")!;
    (button.properties as Record<string, unknown>).isFullWidth = true;
    for (const shouldIndent of [true, false]) {
      const back = fromMarkup(toMarkup(doc, { shouldIndent }));
      expect(normalize(back)).toEqual(normalize(doc));
      expect(emailDocumentSchema.safeParse(back).success).toBe(true);
    }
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
