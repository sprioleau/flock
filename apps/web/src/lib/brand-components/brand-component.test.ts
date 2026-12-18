import { describe, expect, it } from "vitest";
import type { Block, EmailDocument, SectionBlock } from "@flock/email-sdk";
import { importHtmlEmail } from "../html-email-import";
import {
  ComponentError,
  describeComponent,
  describeSlots,
  fillComponent,
  liftComponent,
  missingFills,
  rewriteTextDoc,
} from "./brand-component";

/*
  Components are lifted from documents the real importer produced, since a
  past campaign reaches Flock that way: one thin section per table.
*/

function table(inner: string, background = "#f4efe6"): string {
  return `<table width="600" style="background-color:${background}"><tr><td>${inner}</td></tr></table>`;
}

const SPOTLIGHT = [
  table(`<img src="https://cdn.test/bottle.jpg" width="600" alt="A squeeze bottle of olive oil on a counter">`),
  table(`<h2 style="font-family:Georgia;color:#1f3d2b">Meet Sizzle</h2>`),
  table(`<p>Our everyday cooking oil, in a bottle you can squeeze.</p>`),
  table(`<a href="https://x.test/sizzle" style="background-color:#1f3d2b;color:#ffffff;border-radius:999px;padding:12px 24px;display:inline-block">Shop Sizzle</a>`),
].join("");

const PROMO = table(`<p>Free shipping on orders over $50</p>`, "#1f3d2b");

function campaign(): EmailDocument {
  return importHtmlEmail({ html: `<html><body>${SPOTLIGHT}${PROMO}</body></html>` }).document;
}

function sectionIds(doc: EmailDocument): string[] {
  const root = doc.root;
  return root?.type === "root" ? [...root.childrenIds] : [];
}

describe("liftComponent", () => {
  it("merges consecutive thin sections on one background into a single section", () => {
    const doc = campaign();
    const ids = sectionIds(doc);
    const blocks = liftComponent({ doc, sectionIds: ids.slice(0, 4) });
    expect(blocks[0]!.type).toBe("section");
    expect(blocks[0]!.childrenIds).toHaveLength(4);
    expect(blocks.slice(1).every((block) => block.id !== ids[1])).toBe(true);
    const kinds = describeSlots(blocks).map((slot) => slot.kind);
    expect(kinds).toEqual(["image", "text", "text", "button"]);
  });

  it("keeps the page ground a module was seen on when it has no color of its own", () => {
    const doc = importHtmlEmail({ html: `<html><body><table width="600"><tr><td><h2>Plain module</h2></td></tr></table>${PROMO}</body></html>` }).document;
    const ids = sectionIds(doc);
    const [plain] = liftComponent({ doc, sectionIds: [ids[0]!] });
    const [band] = liftComponent({ doc, sectionIds: [ids[1]!] });
    expect((plain as SectionBlock).properties.innerBackgroundColor).toBe("#ffffff");
    expect((band as SectionBlock).properties.innerBackgroundColor?.toLowerCase()).toBe("#1f3d2b");
  });

  it("keeps each merged section's own inset on its rows", () => {
    const doc = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#163300"><tr><td style="padding:20px 0 0"><table width="100%"><tr><td><img src="https://cdn.test/art.png" width="600" alt="Art"></td></tr></table></td></tr></table><table width="600" bgcolor="#163300"><tr><td style="padding:10px 40px 30px"><table width="100%"><tr><td><p>Copy set in from the edges</p></td></tr></table></td></tr></table></body></html>`,
    }).document;
    const ids = sectionIds(doc);
    const blocks = liftComponent({ doc, sectionIds: ids.slice(0, 2) });
    const section = blocks[0] as SectionBlock;
    expect(section.properties).toMatchObject({ paddingTop: 20, paddingBottom: 30, paddingLeft: 0, paddingRight: 0 });
    const rows = section.childrenIds.map((id) => blocks.find((block) => block.id === id)!);
    expect(rows[1]!.properties).toMatchObject({ paddingLeft: 40, paddingRight: 40, paddingTop: 10 });
    expect((rows[0]!.properties as { paddingBottom?: number }).paddingBottom ?? 0).toBe(0);
  });

  it("does not let a gap made only of a spacer pull the shared side inset in", () => {
    const card = (name: string) => `<table width="600" bgcolor="#ffffff"><tr><td style="padding:0 24px"><table width="100%" bgcolor="#f4f4f4" style="border:1px solid #a8a8a8;border-radius:8px"><tr><td><p>${name}</p></td><td><p>$10.00 USD</p></td></tr></table></td></tr></table>`;
    const gap = `<table width="600" bgcolor="#ffffff"><tr><td height="16" style="font-size:1px;line-height:1px">&nbsp;</td></tr></table>`;
    const doc = importHtmlEmail({ html: `<html><body>${card("Quarterly")}${gap}${card("Monthly")}</body></html>` }).document;
    const ids = sectionIds(doc);
    const blocks = liftComponent({ doc, sectionIds: ids.slice(0, 3) });
    expect(blocks[0]!.properties).toMatchObject({ paddingLeft: 24, paddingRight: 24 });
    const cards = blocks.filter((block) => block.type === "row" && block.childrenIds.length === 2);
    expect(cards.map((row) => (row.properties as { paddingLeft?: number }).paddingLeft ?? 0)).toEqual([0, 0]);
  });

  it("refuses sections on different backgrounds", () => {
    const doc = campaign();
    const ids = sectionIds(doc);
    expect(() => liftComponent({ doc, sectionIds: ids.slice(3, 5) })).toThrow(ComponentError);
  });

  it("refuses sections that are not consecutive or not in the draft", () => {
    const doc = campaign();
    const ids = sectionIds(doc);
    expect(() => liftComponent({ doc, sectionIds: [ids[0]!, ids[2]!] })).toThrow(/consecutive/);
    expect(() => liftComponent({ doc, sectionIds: ["nope"] })).toThrow(/section of that draft/);
    expect(() => liftComponent({ doc, sectionIds: [] })).toThrow(ComponentError);
  });
});

describe("describeSlots", () => {
  it("names each slot with its role, a sample and a size", () => {
    const doc = campaign();
    const slots = describeSlots(liftComponent({ doc, sectionIds: sectionIds(doc).slice(0, 4) }));
    expect(slots.map((slot) => slot.role)).toEqual(["image", "heading2", "paragraph", "button"]);
    expect(slots[1]!.sample).toBe("Meet Sizzle");
    expect(slots[3]!.sample).toBe("Shop Sizzle");
    expect(slots[0]!.width).toBe(600);
    const text = describeComponent({ componentId: "c1", name: "Product spotlight", useWhen: "One product", slots });
    expect(text).toContain("**Product spotlight** (componentId c1): One product");
    expect(text).toContain('heading2, 2 words: "Meet Sizzle"');
  });
});

describe("fillComponent", () => {
  function spotlight(): Block[] {
    const doc = campaign();
    return liftComponent({ doc, sectionIds: sectionIds(doc).slice(0, 4) });
  }

  it("writes new copy and images with fresh ids, keeping the reference's styling", () => {
    const blocks = spotlight();
    const [image, heading, body, button] = describeSlots(blocks);
    const { section, children } = fillComponent({
      blocks,
      usedIds: new Set(blocks.map((block) => block.id)),
      fills: {
        [image!.slotId]: { src: "https://cdn.test/drizzle.jpg", alt: "Drizzle on a salad" },
        [heading!.slotId]: { text: "Drizzle is back" },
        [body!.slotId]: { text: "The finishing oil, back in stock." },
        [button!.slotId]: { label: "Shop Drizzle", href: "https://x.test/drizzle" },
      },
    });
    expect(section.parentId).toBe("root");
    expect(blocks.some((block) => block.id === section.id)).toBe(false);
    const filledSlots = describeSlots([section, ...children]);
    expect(filledSlots.map((slot) => slot.sample)).toEqual(["Drizzle on a salad", "Drizzle is back", "The finishing oil, back in stock.", "Shop Drizzle"]);
    expect(filledSlots[1]!.role).toBe("heading2");
    const firstMarks = (block: Block | undefined) =>
      block?.type === "text" ? (block.properties.text.content[0]?.content?.[0] as { marks?: unknown } | undefined)?.marks : undefined;
    const originalMarks = firstMarks(blocks.find((block) => block.id === heading!.slotId));
    expect(originalMarks).toBeDefined();
    expect(firstMarks(children.find((block) => block.id === filledSlots[1]!.slotId))).toEqual(originalMarks);
  });

  it("prunes a removed slot and its empty containers", () => {
    const blocks = spotlight();
    const slots = describeSlots(blocks);
    const fills = Object.fromEntries(slots.map((slot) => [slot.slotId, { keep: true } as const]));
    fills[slots[2]!.slotId] = { remove: true } as never;
    const { section, children } = fillComponent({ blocks, fills, usedIds: new Set() });
    expect(describeSlots([section, ...children])).toHaveLength(3);
    expect(children.every((block) => block.type === "text" || block.type === "image" || block.type === "button" || block.childrenIds.length > 0)).toBe(true);
  });

  it("refuses unknown slots, missing slots and fills of the wrong kind", () => {
    const blocks = spotlight();
    const slots = describeSlots(blocks);
    const keepAll = Object.fromEntries(slots.map((slot) => [slot.slotId, { keep: true } as const]));
    expect(() => fillComponent({ blocks, fills: { ...keepAll, bogus: { keep: true } }, usedIds: new Set() })).toThrow(/Unknown slot/);
    expect(() => fillComponent({ blocks, fills: {}, usedIds: new Set() })).toThrow(/Fill, keep or remove/);
    expect(() =>
      fillComponent({ blocks, fills: { ...keepAll, [slots[0]!.slotId]: { text: "not an image" } }, usedIds: new Set() }),
    ).toThrow(/is an image/);
    const removeAll = Object.fromEntries(slots.map((slot) => [slot.slotId, { remove: true } as const]));
    expect(() => fillComponent({ blocks, fills: removeAll, usedIds: new Set() })).toThrow(/nothing is left/);
  });
});

describe("missingFills", () => {
  it("does not ask for the logo", () => {
    const slots = [
      { slotId: "a", kind: "image" as const, role: "logo", sample: "Logo", wordCount: 0 },
      { slotId: "b", kind: "text" as const, role: "paragraph", sample: "Hi", wordCount: 1 },
    ];
    expect(missingFills({ slots, fills: {} })).toEqual(["b"]);
  });
});

describe("rewriteTextDoc", () => {
  it("sets **double-starred** words of new copy in bold on top of the reference's styling", () => {
    const rewritten = rewriteTextDoc({
      textDoc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "italic" }] }] }] } as never,
      text: "Save **50%** today",
    });
    const runs = rewritten.content[0]!.content as Array<{ text: string; marks?: Array<{ type: string }> }>;
    expect(runs.map((run) => [run.text, run.marks?.map((mark) => mark.type)])).toEqual([
      ["Save ", ["italic"]],
      ["50%", ["italic", "bold"]],
      [" today", ["italic"]],
    ]);
  });


  it("splits paragraphs on blank lines and breaks on single newlines", () => {
    const original = rewriteTextDoc({
      textDoc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "bold" }] }] }] } as never,
      text: "One\ntwo\n\nThree",
    });
    expect(original.content.map((node) => node.content?.length ?? 0)).toEqual([3, 0, 1]);
    expect(original.content[0]!.content!.map((run) => run.type)).toEqual(["text", "hardBreak", "text"]);
    expect((original.content[2]!.content![0] as { marks?: unknown[] }).marks).toEqual([{ type: "bold" }]);
  });
});
