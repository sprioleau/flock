import { describe, expect, it } from "vitest";
import { z } from "zod";
import { emailActionRegistry } from "../actions/builtins";
import { dispatchContentAction, toAISDKToolDefinitions } from "../actions/registry";
import { applyOperation, applyOperations } from "../operations/apply";
import type { Operation } from "../operations/ops";
import { renderToHTML } from "../render/render-to-html";
import { renderToPlainText } from "../render/render-to-plain-text";
import { blockSchema, type Block } from "../schema/blocks";
import { blockIdSchema } from "../schema/ids";
import { createSampleDocument, emailDocumentSchema, type EmailDocument } from "../store/document";
import { checkDocumentIntegrity } from "../store/integrity";
import { expandComponentInstances } from "./expand";
import { getComponentInstance, getComponents, getInstanceIds } from "./schema";

/*
  A small email with two product cards built by hand the long way: the
  repeated subtree components exist to replace.
*/
function textDoc(heading: string, line: string) {
  return {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: heading }] },
      { type: "paragraph", content: [{ type: "text", text: line }] },
    ],
  };
}

function productSection({ key, name, src }: { key: string; name: string; src: string }): Block[] {
  return [
    {
      id: `sec_${key}`,
      type: "section",
      parentId: "root",
      childrenIds: [`img_${key}`, `txt_${key}`, `btn_${key}`],
      properties: { paddingTop: 24, innerBackgroundColor: "#fdf6ec" },
    },
    {
      id: `img_${key}`,
      type: "image",
      parentId: `sec_${key}`,
      childrenIds: [],
      properties: { src, alt: name, width: 560, borderRadius: 12 },
    },
    {
      id: `txt_${key}`,
      type: "text",
      parentId: `sec_${key}`,
      childrenIds: [],
      properties: { textAlign: "center", text: textDoc(name, "Small batch, roasted Tuesday.") },
    },
    {
      id: `btn_${key}`,
      type: "button",
      parentId: `sec_${key}`,
      childrenIds: [],
      properties: { label: "Shop now", href: "https://example.com/shop", backgroundColor: "#1f6f5c" },
    },
  ] as Block[];
}

function buildDocument(sections: Block[][]): EmailDocument {
  const doc: EmailDocument = {
    root: {
      id: "root",
      type: "root",
      parentId: null,
      childrenIds: sections.map((blocks) => blocks[0]!.id),
      properties: { globals: { paragraphTextColor: "#222222" } },
    },
  };
  for (const block of sections.flat()) doc[block.id] = block;
  return doc;
}

const CARD_A = { key: "ca01", name: "House blend", src: "https://example.com/a.jpg" };
const CARD_B = { key: "cb02", name: "Decaf", src: "https://example.com/b.jpg" };

function apply(doc: EmailDocument, operation: Operation): EmailDocument {
  const result = applyOperation(doc, operation);
  if (!result.isOk) throw new Error(result.errors.map((error) => error.message).join("; "));
  return result.doc;
}

function applyFails(doc: EmailDocument, operation: Operation): string {
  const result = applyOperation(doc, operation);
  if (result.isOk) throw new Error("expected the operation to fail");
  return result.errors.map((error) => error.message).join("; ");
}

/*
  The two-card email as one component and two instances: card A is the
  base, card B overrides the words, the photo and its alt text.
*/
function buildComponentDocument(): EmailDocument {
  const longhand = buildDocument([productSection(CARD_A)]);
  const created = apply(longhand, {
    name: "createComponent",
    sectionId: "sec_ca01",
    componentId: "cmp_card",
    componentName: "Product card",
  });
  const placed = apply(created, {
    name: "placeInstance",
    sectionId: "sec_cb02",
    componentId: "cmp_card",
    index: 1,
  });
  const withImage = apply(placed, {
    name: "setInstanceOverride",
    blockId: "sec_cb02",
    childId: "img_ca01",
    properties: { src: CARD_B.src, alt: CARD_B.name },
  });
  return apply(withImage, {
    name: "setInstanceOverride",
    blockId: "sec_cb02",
    childId: "txt_ca01",
    properties: { text: textDoc(CARD_B.name, "Small batch, roasted Tuesday.") },
  });
}

describe("component instances", () => {
  it("renders an email built from instances exactly like the same email written out in full", async () => {
    const longhand = buildDocument([productSection(CARD_A), productSection(CARD_B)]);
    const withInstances = buildComponentDocument();

    expect(getInstanceIds(withInstances)).toEqual(["sec_ca01", "sec_cb02"]);
    expect(await renderToHTML(withInstances)).toBe(await renderToHTML(longhand));
    expect(await renderToPlainText(withInstances)).toBe(await renderToPlainText(longhand));
  });

  it("stores the repeated card once: instances hold only their overrides", () => {
    const doc = buildComponentDocument();
    expect(Object.keys(getComponents(doc)!)).toEqual(["cmp_card"]);
    expect(doc.sec_cb02!.childrenIds).toEqual([]);
    expect(getComponentInstance(doc.sec_cb02)!.overrides).toEqual({
      img_ca01: { src: CARD_B.src, alt: CARD_B.name },
      txt_ca01: { text: textDoc(CARD_B.name, "Small batch, roasted Tuesday.") },
    });
    expect(emailDocumentSchema.safeParse(doc).success).toBe(true);
    expect(checkDocumentIntegrity(doc).errors).toEqual([]);
  });

  it("lets a base change reach every instance except where an instance overrides it", () => {
    const doc = buildComponentDocument();
    const definition = getComponents(doc)!.cmp_card!;
    const button = definition.blocks.btn_ca01!;
    const image = definition.blocks.img_ca01!;
    const changed = apply(doc, {
      name: "defineComponent",
      componentId: "cmp_card",
      component: {
        ...definition,
        blocks: {
          ...definition.blocks,
          btn_ca01: { ...button, properties: { ...button.properties, label: "Buy" } } as Block,
          img_ca01: { ...image, properties: { ...image.properties, src: "https://example.com/new.jpg" } } as Block,
        },
      },
    });
    const expanded = Object.values(expandComponentInstances(changed));
    const labels = expanded.filter((block) => block.type === "button").map((block) => block.properties.label);
    const sources = expanded.filter((block) => block.type === "image").map((block) => block.properties.src);
    expect(labels).toEqual(["Buy", "Buy"]);
    /*
      Card A follows the base; card B keeps the photo it overrides.
    */
    expect(sources).toEqual(["https://example.com/new.jpg", CARD_B.src]);
  });

  it("detaches an instance into ordinary blocks that render the same and stop following the base", async () => {
    const doc = buildComponentDocument();
    const detached = apply(doc, { name: "detachInstance", blockId: "sec_cb02" });

    expect(getComponentInstance(detached.sec_cb02)).toBeUndefined();
    expect(detached.sec_cb02!.childrenIds).toHaveLength(3);
    expect(await renderToHTML(detached)).toBe(await renderToHTML(doc));

    const definition = getComponents(detached)!.cmp_card!;
    const button = definition.blocks.btn_ca01!;
    const relabeled = apply(detached, {
      name: "defineComponent",
      componentId: "cmp_card",
      component: {
        ...definition,
        blocks: { ...definition.blocks, btn_ca01: { ...button, properties: { ...button.properties, label: "Buy" } } as Block },
      },
    });
    const labels = Object.values(expandComponentInstances(relabeled))
      .filter((block) => block.type === "button")
      .map((block) => block.properties.label);
    expect(labels.sort()).toEqual(["Buy", "Shop now"]);
  });

  it("gives every component operation an exact inverse, so undo restores the document", () => {
    const longhand = buildDocument([productSection(CARD_A)]);
    const operations: Operation[] = [
      { name: "createComponent", sectionId: "sec_ca01", componentId: "cmp_card", componentName: "Card", rootId: "sec_card" },
      { name: "placeInstance", sectionId: "sec_cb02", componentId: "cmp_card", index: 1 },
      { name: "setInstanceOverride", blockId: "sec_cb02", childId: "btn_ca01", properties: { label: "Go" } },
      { name: "setInstanceOverride", blockId: "sec_cb02", childId: "btn_ca01", properties: { label: null } },
      { name: "setInstanceOverride", blockId: "sec_cb02", childId: "sec_card", properties: { surface: "band" } },
      { name: "detachInstance", blockId: "sec_cb02" },
      { name: "removeBlock", blockId: "sec_ca01" },
    ];
    let doc = longhand;
    const history: EmailDocument[] = [];
    for (const operation of operations) {
      const result = applyOperation(doc, operation);
      if (!result.isOk) throw new Error(`${operation.name}: ${result.errors[0]!.message}`);
      const undone = applyOperation(result.doc, result.inverse);
      if (!undone.isOk) throw new Error(`undo ${operation.name}: ${undone.errors[0]!.message}`);
      expect(undone.doc).toEqual(doc);
      /*
        Redo (the inverse of the inverse) lands on the same document again.
      */
      const redone = applyOperation(undone.doc, undone.inverse);
      expect(redone.isOk && redone.doc).toEqual(result.doc);
      history.push(doc);
      doc = result.doc;
    }
    const batch = applyOperations(longhand, operations);
    expect(batch.isOk).toBe(true);
    if (batch.isOk) {
      const undoAll = applyOperations(batch.doc, batch.inverses);
      expect(undoAll.isOk && undoAll.doc).toEqual(longhand);
    }
  });

  it("rejects overrides outside the allowlist, on a missing child or that leave a block invalid", () => {
    const doc = buildComponentDocument();
    expect(
      applyFails(doc, { name: "setInstanceOverride", blockId: "sec_cb02", childId: "img_ca01", properties: { width: 200 } }),
    ).toContain("cannot override width");
    expect(
      applyFails(doc, { name: "setInstanceOverride", blockId: "sec_cb02", childId: "txt_zz99", properties: { textColor: "#000" } }),
    ).toContain('has no block "txt_zz99"');
    expect(
      applyFails(doc, { name: "setInstanceOverride", blockId: "sec_cb02", childId: "img_ca01", properties: { src: "" } }),
    ).toContain("invalid");
    /*
      An instance owns no blocks of its own.
    */
    expect(
      applyFails(doc, {
        name: "addBlock",
        parentId: "sec_cb02",
        index: 0,
        block: { id: "spc_ab12", type: "spacer", parentId: "sec_cb02", childrenIds: [], properties: { height: 8 } },
      }),
    ).toContain("cannot hold blocks of its own");
    expect(applyFails(doc, { name: "updateBlockProperties", blockId: "sec_cb02", properties: { paddingTop: 8 } })).toContain(
      'Unrecognized key: "paddingTop"',
    );
  });

  it("refuses a base change that would orphan an instance's override and names the instance", () => {
    const doc = buildComponentDocument();
    const definition = getComponents(doc)!.cmp_card!;
    const { img_ca01: _image, ...blocks } = definition.blocks;
    void _image;
    const root = blocks[definition.rootId]!;
    const message = applyFails(doc, {
      name: "defineComponent",
      componentId: "cmp_card",
      component: {
        ...definition,
        blocks: { ...blocks, [definition.rootId]: { ...root, childrenIds: root.childrenIds.filter((id) => id !== "img_ca01") } as Block },
      },
    });
    expect(message).toContain('Instance "sec_cb02" overrides "img_ca01"');
  });

  it("keeps the component ids out of the email's own ids", () => {
    const doc = buildComponentDocument();
    expect(
      applyFails(doc, {
        name: "addSection",
        index: 0,
        section: { id: "sec_zz01", type: "section", parentId: "root", childrenIds: ["txt_ca01"], properties: {} },
        children: [{ id: "txt_ca01", type: "text", parentId: "sec_zz01", childrenIds: [], properties: { text: textDoc("a", "b") } } as Block],
      }),
    ).toContain('uses the id "txt_ca01"');
  });

  it("only dissolves a component with one instance and no overrides", () => {
    expect(applyFails(buildComponentDocument(), { name: "dissolveComponent", componentId: "cmp_card" })).toContain(
      "has 2 instances",
    );
  });

  it("dispatches component operations through the content dispatcher without making them agent tools", () => {
    const doc = buildComponentDocument();
    const result = dispatchContentAction({
      registry: emailActionRegistry,
      doc,
      name: "setInstanceOverride",
      input: { name: "setInstanceOverride", blockId: "sec_cb02", childId: "btn_ca01", properties: { label: "Go" } },
      context: { caller: "tool", authorId: "agent_thread_1", author: "agent", batchId: "batch_1", threadId: "thread_1" },
    });
    expect(result.isOk && getComponentInstance(result.doc.sec_cb02)!.overrides.btn_ca01).toEqual({ label: "Go" });
    const toolNames = toAISDKToolDefinitions(emailActionRegistry).map((tool) => tool.name);
    expect(toolNames).not.toContain("setInstanceOverride");
    expect(toolNames).not.toContain("createComponent");
  });

  it("leaves a document without components untouched: same object, same validation messages", () => {
    const doc = createSampleDocument();
    expect(expandComponentInstances(doc)).toBe(doc);

    const broken = { ...doc, txt_bad1: { id: "txt_bad1", type: "text", parentId: "root", childrenIds: [], properties: {} } };
    const before = z.record(blockIdSchema, blockSchema).safeParse(broken);
    const after = emailDocumentSchema.safeParse(broken);
    expect(after.success).toBe(false);
    expect(after.error!.issues).toEqual(before.error!.issues);
  });
});
