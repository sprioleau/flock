import { describe, expect, it } from "vitest";
import { createSampleDocument, type EmailDocument } from "@flock/email-sdk";
import { buildLayerTree } from "./block-layers";

/*
  A small draft: a header with a logo, a hero with a heading, body text and
  a button, and a two-column row.
*/
function draft(): EmailDocument {
  return {
    root: { id: "root", type: "root", parentId: null, childrenIds: ["s_header", "s_hero"], properties: {} },
    s_header: { id: "s_header", type: "section", parentId: "root", childrenIds: ["b_logo"], properties: {} },
    b_logo: {
      id: "b_logo",
      type: "image",
      parentId: "s_header",
      childrenIds: [],
      properties: { src: "https://example.com/logo.png", alt: "Northwind", role: "logo" },
    },
    s_hero: { id: "s_hero", type: "section", parentId: "root", childrenIds: ["b_title", "b_body", "b_cta", "r_cols"], properties: {} },
    b_title: {
      id: "b_title",
      type: "text",
      parentId: "s_hero",
      childrenIds: [],
      properties: {
        text: { type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "20% off every jacket" }] }] },
      },
    },
    b_body: {
      id: "b_body",
      type: "text",
      parentId: "s_hero",
      childrenIds: [],
      properties: {
        text: {
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "Our warmest layers are on sale through Sunday, so find your fit." }] },
          ],
        },
      },
    },
    b_cta: { id: "b_cta", type: "button", parentId: "s_hero", childrenIds: [], properties: { label: "Shop now", href: "https://example.com" } },
    r_cols: { id: "r_cols", type: "row", parentId: "s_hero", childrenIds: ["c_a", "c_b"], properties: {} },
    c_a: { id: "c_a", type: "column", parentId: "r_cols", childrenIds: [], properties: {} },
    c_b: { id: "c_b", type: "column", parentId: "r_cols", childrenIds: [], properties: {} },
  } as unknown as EmailDocument;
}

describe("buildLayerTree", () => {
  it("lists sections in reading order with their blocks nested inside", () => {
    const layers = buildLayerTree(draft());
    expect(layers.map((layer) => layer.id)).toEqual(["s_header", "s_hero"]);
    expect(layers[1]?.children.map((layer) => layer.id)).toEqual(["b_title", "b_body", "b_cta", "r_cols"]);
    expect(layers[1]?.children[3]?.children.map((layer) => layer.kind)).toEqual(["column", "column"]);
  });

  it("names blocks the way a person would and hints at what they hold", () => {
    const [header, hero] = buildLayerTree(draft());
    expect(header?.children[0]).toMatchObject({ kind: "logo", label: "Logo", detail: "Northwind" });
    expect(hero?.children.map(({ kind, label }) => ({ kind, label }))).toEqual([
      { kind: "heading", label: "Heading" },
      { kind: "text", label: "Text" },
      { kind: "button", label: "Button" },
      { kind: "row", label: "2 columns" },
    ]);
    expect(hero?.children[0]?.detail).toBe("20% off every jacket");
    expect(hero?.children[2]?.detail).toBe("Shop now");
  });

  it("shortens long text so the row stays one line", () => {
    const detail = buildLayerTree(draft())[1]?.children[1]?.detail ?? "";
    expect(detail.length).toBeLessThanOrEqual(40);
    expect(detail.endsWith("…")).toBe(true);
  });

  it("keeps the whole text for searching when the detail is shortened", () => {
    const body = buildLayerTree(draft())[1]?.children[1];
    expect(body?.fullText).toBe("Our warmest layers are on sale through Sunday, so find your fit.");
    expect(buildLayerTree(draft())[0]?.fullText).toBe("");
  });

  it("covers every block of a real starter document", () => {
    const doc = createSampleDocument();
    const ids: string[] = [];
    function walk(layers: ReturnType<typeof buildLayerTree>) {
      for (const layer of layers) {
        ids.push(layer.id);
        walk(layer.children);
      }
    }
    walk(buildLayerTree(doc));
    expect(ids.sort()).toEqual(Object.keys(doc).filter((id) => id !== "root").sort());
  });
});
