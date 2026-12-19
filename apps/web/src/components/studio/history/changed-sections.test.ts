import { applyOperation, createSampleDocument, inflate, type EmailDocument, type Operation } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { findChangedSections } from "./changed-sections";

function apply({ doc, op }: { doc: EmailDocument; op: Operation }): EmailDocument {
  const result = applyOperation(doc, op);
  if (!result.isOk) {
    throw new Error(result.errors.map((error) => error.message).join());
  }
  return result.doc;
}

describe("findChangedSections", () => {
  const before = createSampleDocument();
  const sections = inflate(before).children.map((child) => child.block.id);

  it("finds nothing between two copies of the same email", () => {
    expect(findChangedSections({ before, after: structuredClone(before) })).toEqual({ before: [], after: [], isWholeEmail: false });
  });

  it("shows an edited section on both sides", () => {
    const button = Object.values(before).find((block) => block.type === "button")!;
    const after = apply({ doc: before, op: { name: "updateBlockProperties", blockId: button.id, properties: { label: "Go" } } });
    const changed = findChangedSections({ before, after });
    expect(changed.before).toHaveLength(1);
    expect(changed.after).toEqual(changed.before);
  });

  it("shows a removed section on the before side only", () => {
    const after = apply({ doc: before, op: { name: "removeBlock", blockId: sections[1]! } });
    expect(findChangedSections({ before, after })).toEqual({ before: [sections[1]], after: [], isWholeEmail: false });
  });

  it("says the whole email changed when its settings did", () => {
    const after = apply({ doc: before, op: { name: "updateDocumentSettings", globals: { paragraphTextColor: "#16a34a" } } });
    expect(findChangedSections({ before, after }).isWholeEmail).toBe(true);
  });
});
