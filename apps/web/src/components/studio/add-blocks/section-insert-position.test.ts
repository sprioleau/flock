import { describe, expect, it } from "vitest";
import {
  applyOperation,
  createEmptyDocument,
  resolveScaffoldSectionIndex,
  resolveScaffoldSectionOperation,
  ROOT_BLOCK_ID,
  type BlockId,
  type EmailDocument,
} from "@flock/email-sdk";
import { buildClickToAddPlan } from "./click-to-add-placement";
import type { PaletteItem } from "./palette-items";
import { findFooterStartIndex, resolveSectionInsertPosition } from "./section-insert-position";

/*
  Build a document from catalog templates, in order, through the real
  scaffold resolver (so footers carry exactly the markers a real one has).
*/
function buildDoc(templateIds: readonly string[]): EmailDocument {
  let doc = createEmptyDocument();
  for (const templateId of templateIds) {
    const resolved = resolveScaffoldSectionOperation({
      doc,
      input: { name: "scaffoldSection", templateId, position: "bottom" },
    });
    if (!resolved.isOk) {
      throw new Error(`fixture scaffold failed for ${templateId}`);
    }
    const applied = applyOperation(doc, resolved.op);
    if (!applied.isOk) {
      throw new Error(`fixture apply failed for ${templateId}`);
    }
    doc = applied.doc;
  }
  return doc;
}

function sectionIdsOf(doc: EmailDocument): BlockId[] {
  return [...((doc[ROOT_BLOCK_ID]?.childrenIds ?? []) as readonly BlockId[])];
}

function firstChildOf(doc: EmailDocument, sectionId: BlockId): BlockId {
  const section = doc[sectionId];
  const childId = (section?.childrenIds as readonly BlockId[] | undefined)?.[0];
  if (childId === undefined) {
    throw new Error("fixture section has no children");
  }
  return childId;
}

describe("resolveSectionInsertPosition", () => {
  it("places the section after the top-level section containing the selected block", () => {
    const doc = buildDoc(["header", "hero", "cta", "footer"]);
    const [, heroId] = sectionIdsOf(doc);
    const selectedBlockId = firstChildOf(doc, heroId!);

    const result = resolveSectionInsertPosition({ doc, selectedBlockId, templateId: "testimonial" });

    expect(result).toEqual({ index: 2, position: { afterSectionId: heroId } });
  });

  it("with nothing selected, places the section just above the footer", () => {
    const doc = buildDoc(["header", "hero", "footer"]);
    const footerId = sectionIdsOf(doc)[2];

    const result = resolveSectionInsertPosition({ doc, selectedBlockId: null, templateId: "cta" });

    expect(result).toEqual({ index: 2, position: { beforeSectionId: footerId } });
  });

  it("goes above the whole trailing run when an email ends in two footers", () => {
    const doc = buildDoc(["hero", "footer-social", "footer"]);
    expect(findFooterStartIndex(doc)).toBe(1);

    const result = resolveSectionInsertPosition({ doc, selectedBlockId: null, templateId: "cta" });

    expect(result.index).toBe(1);
  });

  it("appends at the end when the email has no footer", () => {
    const doc = buildDoc(["header", "hero", "cta"]);

    const result = resolveSectionInsertPosition({ doc, selectedBlockId: null, templateId: "cta" });

    expect(result).toEqual({ index: 3, position: "bottom" });
  });

  it("appends a footer template below the existing footer, not above it", () => {
    const doc = buildDoc(["hero", "footer"]);

    const result = resolveSectionInsertPosition({ doc, selectedBlockId: null, templateId: "footer" });

    expect(result).toEqual({ index: 2, position: "bottom" });
  });

  it("does not mistake a body section that happens to sit last for a footer", () => {
    const doc = buildDoc(["hero", "testimonial"]);
    expect(findFooterStartIndex(doc)).toBeNull();
  });

  it("agrees with the index scaffoldSection itself resolves the position to", () => {
    const doc = buildDoc(["header", "hero", "footer"]);
    const cases: (BlockId | null)[] = [null, ...sectionIdsOf(doc)];
    for (const selectedBlockId of cases) {
      const result = resolveSectionInsertPosition({ doc, selectedBlockId, templateId: "cta" });
      const resolved = resolveScaffoldSectionIndex({ doc, position: result.position });
      expect(resolved).toEqual({ isOk: true, index: result.index });
    }
  });
});

describe("clicking a gallery tile", () => {
  const ctaItem: PaletteItem = {
    kind: "section-template",
    id: "template-cta",
    templateId: "cta",
    label: "CTA",
    description: "",
    Icon: (() => null) as unknown as PaletteItem["Icon"],
  };

  it("with nothing selected, inserts above the footer, where the hover preview showed it", () => {
    const doc = buildDoc(["header", "hero", "footer"]);

    const plan = buildClickToAddPlan({ doc, item: ctaItem, selectedBlockId: null });

    /*
      Index 2: between the hero and the footer.
    */
    expect(plan!.op).toMatchObject({ name: "addSection", index: 2 });
  });
});
