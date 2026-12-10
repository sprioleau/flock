import { describe, expect, it } from "vitest";
import {
  applyOperations,
  buildClearContentOperations,
  createDemoDocument,
  createStarterDocument,
  createTextDoc,
  getSectionTemplate,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import {
  analyzeReviewableContent,
  getReviewSkipReason,
  isPlaceholderOnlyChange,
} from "./reviewable-content";

function apply(doc: EmailDocument, operations: Operation[]): EmailDocument {
  const result = applyOperations(doc, operations);
  if (!result.isOk) {
    throw new Error(`ops failed: ${JSON.stringify(result)}`);
  }
  return result.doc;
}

function clearContent(doc: EmailDocument): EmailDocument {
  return apply(doc, buildClearContentOperations(doc));
}

function setText(doc: EmailDocument, { blockId, text }: { blockId: string; text: string }): EmailDocument {
  return apply(doc, [{ name: "updateText", blockId, text: createTextDoc(text) } as Operation]);
}

describe("reviewable content: what the agents may review", () => {
  it("a cleared starter draft has nothing real: placeholders, sample images and the logo only", () => {
    const cleared = clearContent(createStarterDocument());
    expect(analyzeReviewableContent(cleared).hasRealContent).toBe(false);
    expect(getReviewSkipReason({ doc: cleared }).reason).toBe("no-real-content");
  });

  it("a cleared real email has nothing real either, even though its brand logo survives the clear", () => {
    const real = createDemoDocument();
    expect(analyzeReviewableContent(real).hasRealContent).toBe(true);
    const cleared = clearContent(real);
    expect(analyzeReviewableContent(cleared).hasRealContent).toBe(false);
  });

  it("the untouched starter copy is sample copy, not the sender's own words", () => {
    expect(analyzeReviewableContent(createStarterDocument()).hasRealContent).toBe(false);
  });

  it("one real sentence makes the email reviewable", () => {
    const cleared = clearContent(createStarterDocument());
    const edited = setText(cleared, { blockId: "txt_wc01", text: "Our spring sale starts Friday." });
    const analysis = analyzeReviewableContent(edited);
    expect(analysis.hasRealContent).toBe(true);
    expect(Object.keys(analysis.realContentByBlockId)).toEqual(["txt_wc01"]);
    expect(getReviewSkipReason({ doc: edited }).reason).toBeNull();
  });

  it("a real image (not placehold.co, not the logo) is real content", () => {
    const cleared = clearContent(createStarterDocument());
    const withPhoto = apply(cleared, [
      { name: "updateBlockProperties", blockId: "img_hr01", properties: { src: "https://cdn.example.com/hero.jpg" } } as Operation,
    ]);
    expect(analyzeReviewableContent(withPhoto).realContentByBlockId).toEqual({
      img_hr01: "https://cdn.example.com/hero.jpg",
    });
  });

  it("a section template's own default copy is sample copy", () => {
    const template = getSectionTemplate("hero");
    expect(template).toBeDefined();
    const built = template!.build({ params: template!.paramsSchema.parse({}), random: () => 0.25 });
    const cleared = clearContent(createStarterDocument());
    const withSection = apply(cleared, [
      { name: "addSection", section: built.section, index: 1, children: built.children } as Operation,
    ]);
    expect(analyzeReviewableContent(withSection).hasRealContent).toBe(false);
  });

  it("is deterministic", () => {
    const doc = createDemoDocument();
    expect(analyzeReviewableContent(doc)).toEqual(analyzeReviewableContent(structuredClone(doc)));
  });
});

describe("reviewable content: only placeholder edits since the last pass", () => {
  const reviewed = createDemoDocument();
  const previous = analyzeReviewableContent(reviewed);
  const textBlockId = Object.keys(previous.realContentByBlockId).find((id) => reviewed[id as keyof EmailDocument]?.type === "text")!;

  it("clearing one block back to its placeholder skips the pass", () => {
    const partlyCleared = setText(reviewed, { blockId: textBlockId, text: "Add paragraph text here" });
    const current = analyzeReviewableContent(partlyCleared);
    expect(current.hasRealContent).toBe(true);
    expect(isPlaceholderOnlyChange({ previous, current })).toBe(true);
    expect(getReviewSkipReason({ doc: partlyCleared, previous }).reason).toBe("placeholder-only-change");
  });

  it("new real words earn a pass", () => {
    const rewritten = setText(reviewed, { blockId: textBlockId, text: "A brand new sentence the agents have not seen." });
    expect(getReviewSkipReason({ doc: rewritten, previous }).reason).toBeNull();
  });

  it("a styling change earns a pass", () => {
    const restyled = apply(reviewed, [
      { name: "updateBlockProperties", blockId: textBlockId, properties: { textColor: "#ff0000" } } as Operation,
    ]);
    expect(getReviewSkipReason({ doc: restyled, previous }).reason).toBeNull();
  });

  it("an unchanged email counts as placeholder-only (nothing new to say)", () => {
    expect(getReviewSkipReason({ doc: reviewed, previous }).reason).toBe("placeholder-only-change");
  });
});
