import { describe, expect, it } from "vitest";
import {
  applyOperation,
  createEmptyDocument,
  ROOT_BLOCK_ID,
  type Block,
  type BlockId,
  type EmailDocument,
  type Operation,
  type RandomFn,
} from "@flock/email-sdk";
import { createDefaultSection } from "../block-defaults";
import { buildPaletteDropInsertion } from "../dnd/drop-target";
import { buildClickToAddPlan } from "./click-to-add-placement";
import type { PaletteItem } from "./palette-items";
import type { PreviewImagePool } from "./preview-image-fill";
import {
  buildSectionTemplateInsertOp,
  buildSectionTemplatePreviewDoc,
} from "./section-template-build";
import { resolveSectionInsertPosition } from "./section-insert-position";

/*
  A gallery template, clicked or dropped, inserts exactly what its preview
  showed: the preview's sample copy and the pool's images in the slots the
  preview put them, as one addSection whose ids never collide with the draft.
*/

const id = (value: string) => value as BlockId;

function apply(doc: EmailDocument, op: Operation): EmailDocument {
  const result = applyOperation(doc, op);
  if (!result.isOk) {
    throw new Error(`fixture apply failed: ${JSON.stringify(result.errors)}`);
  }
  return result.doc;
}

/*
  root > sec_aaaa, sec_bbbb (both empty)
*/
function buildFixtureDoc(): EmailDocument {
  let doc = createEmptyDocument();
  doc = apply(doc, { name: "addSection", section: createDefaultSection(id("sec_aaaa")), index: 0 });
  doc = apply(doc, { name: "addSection", section: createDefaultSection(id("sec_bbbb")), index: 1 });
  return doc;
}

/*
  A reproducible id source: the same seed yields the same ids.
*/
function createSeededRandom(seed: number): RandomFn {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/*
  The section's content as a reader sees it, top to bottom, ids stripped:
  each block's type and properties in document order.
*/
function readContent(doc: EmailDocument, sectionId: BlockId): unknown[] {
  function visit(blockId: BlockId): unknown[] {
    const block: Block | undefined = doc[blockId];
    if (block === undefined) {
      return [];
    }
    return [
      { type: block.type, properties: block.properties },
      ...(block.childrenIds as readonly BlockId[]).flatMap(visit),
    ];
  }
  return visit(sectionId);
}

function imageSourcesInOrder(doc: EmailDocument, sectionId: BlockId): string[] {
  return readContent(doc, sectionId)
    .filter((entry): entry is { type: "image"; properties: { src: string } } => {
      return (entry as { type: string }).type === "image";
    })
    .map((entry) => entry.properties.src);
}

const POOL: PreviewImagePool = {
  photos: [
    "https://cdn.test/a.jpg",
    "https://cdn.test/b.jpg",
    "https://cdn.test/c.jpg",
    "https://cdn.test/d.jpg",
    "https://cdn.test/e.jpg",
    "https://cdn.test/f.jpg",
  ],
  logo: "https://cdn.test/logo.png",
};

const baseItem: PaletteItem = {
  kind: "empty-section",
  id: "empty-section",
  label: "Section",
  description: "",
  Icon: (() => null) as unknown as PaletteItem["Icon"],
};
const galleryItem: PaletteItem = {
  ...baseItem,
  kind: "section-template",
  id: "template-image-gallery",
  templateId: "image-gallery",
};
const unknownTemplateItem: PaletteItem = {
  ...baseItem,
  kind: "section-template",
  id: "template-gone",
  templateId: "not-a-template",
};

function previewContent(templateId: string): { content: unknown[]; sources: string[] } {
  const preview = buildSectionTemplatePreviewDoc({ templateId, globals: undefined, imagePool: POOL })!;
  const sectionId = preview[ROOT_BLOCK_ID]!.childrenIds[0] as BlockId;
  return {
    content: readContent(preview, sectionId),
    sources: imageSourcesInOrder(preview, sectionId),
  };
}

describe("buildSectionTemplateInsertOp", () => {
  it("inserts the preview's copy and the pool's photos in the preview's order", () => {
    const doc = buildFixtureDoc();
    const op = buildSectionTemplateInsertOp({ doc, templateId: "image-gallery", index: 1, imagePool: POOL })!;

    const applied = apply(doc, op);
    const sources = imageSourcesInOrder(applied, op.section.id as BlockId);

    expect(sources.length).toBeGreaterThan(1);
    expect(sources).toEqual(POOL.photos.slice(0, sources.length));
    expect(readContent(applied, op.section.id as BlockId)).toEqual(
      previewContent("image-gallery").content,
    );
    expect(applied[ROOT_BLOCK_ID]?.childrenIds).toEqual(["sec_aaaa", op.section.id, "sec_bbbb"]);
  });

  it("rebuilds with fresh ids when the first build would collide with the draft", () => {
    /*
      Seed the draft with the very ids the first attempt will generate.
    */
    const firstBuild = buildSectionTemplateInsertOp({
      doc: buildFixtureDoc(),
      templateId: "image-gallery",
      index: 2,
      imagePool: POOL,
      random: createSeededRandom(42),
    })!;
    const doc = apply(buildFixtureDoc(), firstBuild);

    const op = buildSectionTemplateInsertOp({
      doc,
      templateId: "image-gallery",
      index: 0,
      imagePool: POOL,
      random: createSeededRandom(42),
    })!;

    const newIds = [op.section.id, ...(op.children ?? []).map((block) => block.id)];
    expect(newIds.some((blockId) => doc[blockId] !== undefined)).toBe(false);
    expect(() => apply(doc, op)).not.toThrow();
  });

  it("returns null for a template that does not exist", () => {
    expect(
      buildSectionTemplateInsertOp({
        doc: buildFixtureDoc(),
        templateId: "not-a-template",
        index: 0,
        imagePool: POOL,
      }),
    ).toBeNull();
  });
});

describe("gallery click inserts the previewed section", () => {
  it("adds one addSection with the pool's images where the hover preview showed it", () => {
    const doc = buildFixtureDoc();
    const plan = buildClickToAddPlan({
      doc,
      item: galleryItem,
      selectedBlockId: id("sec_aaaa"),
      imagePool: POOL,
    })!;

    expect(plan.op.name).toBe("addSection");
    if (plan.op.name !== "addSection") return;
    const { index } = resolveSectionInsertPosition({
      doc,
      selectedBlockId: id("sec_aaaa"),
      templateId: "image-gallery",
    });
    expect(plan.op.index).toBe(index);
    expect(plan.newBlockId).toBe(plan.op.section.id);
    const applied = apply(doc, plan.op);
    expect(imageSourcesInOrder(applied, plan.op.section.id as BlockId)).toEqual(
      previewContent("image-gallery").sources,
    );
  });

  it("falls back to a scaffoldSection intent when the template cannot be built", () => {
    const plan = buildClickToAddPlan({
      doc: buildFixtureDoc(),
      item: unknownTemplateItem,
      selectedBlockId: null,
      imagePool: POOL,
    })!;

    expect(plan.op).toMatchObject({ name: "scaffoldSection", templateId: "not-a-template" });
    expect(plan.newBlockId).toBeNull();
  });
});

describe("gallery drop inserts the previewed section", () => {
  const gapBeforeSecondSection = {
    kind: "insert",
    documentId: null,
    parentId: id("root"),
    beforeChildId: id("sec_bbbb"),
    isNoop: false,
    indicatorLine: null,
  } as const;

  it("adds one addSection with the pool's images at the drop gap", () => {
    const doc = buildFixtureDoc();
    const insertion = buildPaletteDropInsertion({
      doc,
      item: galleryItem,
      dropTarget: gapBeforeSecondSection,
      imagePool: POOL,
    })!;

    expect(insertion.op.name).toBe("addSection");
    if (insertion.op.name !== "addSection") return;
    expect(insertion.newBlockId).toBe(insertion.op.section.id);
    const applied = apply(doc, insertion.op);
    expect(applied[ROOT_BLOCK_ID]?.childrenIds).toEqual([
      "sec_aaaa",
      insertion.op.section.id,
      "sec_bbbb",
    ]);
    expect(imageSourcesInOrder(applied, insertion.op.section.id as BlockId)).toEqual(
      previewContent("image-gallery").sources,
    );
  });

  it("falls back to a scaffoldSection intent when the template cannot be built", () => {
    const insertion = buildPaletteDropInsertion({
      doc: buildFixtureDoc(),
      item: unknownTemplateItem,
      dropTarget: gapBeforeSecondSection,
      imagePool: POOL,
    })!;

    expect(insertion.op).toMatchObject({
      name: "scaffoldSection",
      position: { beforeSectionId: "sec_bbbb" },
    });
  });
});
