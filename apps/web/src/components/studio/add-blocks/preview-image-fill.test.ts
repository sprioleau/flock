import { describe, expect, it } from "vitest";
import {
  applyOperation,
  createEmptyDocument,
  type BlockId,
  type EmailDocument,
  type ImageBlock,
} from "@flock/email-sdk";
import { createDefaultLeafBlock, createDefaultSection } from "../block-defaults";
import {
  buildPreviewImagePool,
  fillPreviewImages,
  type PreviewImagePool,
} from "./preview-image-fill";
import { buildSectionTemplatePreviewDoc } from "./SectionTemplatePreview";

const id = (value: string) => value as BlockId;

/*
  One section holding images with the given sources, top to bottom.
*/
function buildDraftWithImages(
  images: readonly { src: string; isLogo?: boolean }[],
): EmailDocument {
  let doc = createEmptyDocument();
  const added = applyOperation(doc, {
    name: "addSection",
    section: createDefaultSection(id("sec_aaaa")),
    index: 0,
  });
  if (!added.isOk) {
    throw new Error("fixture section failed");
  }
  doc = added.doc;
  images.forEach((image, index) => {
    const blockId = id(`img_${String(index).padStart(4, "0")}`);
    const base = createDefaultLeafBlock({ type: "image", id: blockId, parentId: id("sec_aaaa"), doc });
    if (base.type !== "image") {
      throw new Error("fixture leaf is not an image");
    }
    const block: ImageBlock = {
      ...base,
      properties: {
        ...base.properties,
        src: image.src,
        ...(image.isLogo === true ? { role: "logo" as const } : {}),
      },
    };
    const result = applyOperation(doc, {
      name: "addBlock",
      block,
      parentId: id("sec_aaaa"),
      index,
    });
    if (!result.isOk) {
      throw new Error("fixture image failed");
    }
    doc = result.doc;
  });
  return doc;
}

function imageSourcesOf(doc: EmailDocument): string[] {
  return Object.values(doc)
    .filter((block): block is ImageBlock => block.type === "image")
    .map((block) => block.properties.src);
}

describe("buildPreviewImagePool", () => {
  it("puts the draft's images first, bottom-up, then the library newest first", () => {
    const draftDoc = buildDraftWithImages([
      { src: "https://cdn.test/top.jpg" },
      { src: "https://cdn.test/bottom.jpg" },
    ]);

    const pool = buildPreviewImagePool({
      draftDoc,
      libraryImages: [
        { url: "https://cdn.test/newest-upload.jpg", kind: "uploaded" },
        { url: "https://cdn.test/older-generated.jpg", kind: "generated" },
      ],
      brandLogoUrl: null,
    });

    expect(pool.photos).toEqual([
      "https://cdn.test/bottom.jpg",
      "https://cdn.test/top.jpg",
      "https://cdn.test/newest-upload.jpg",
      "https://cdn.test/older-generated.jpg",
    ]);
  });

  it("never offers sample placeholders, logos or social cards as photos, and lists each image once", () => {
    const draftDoc = buildDraftWithImages([
      { src: "https://placehold.co/1200x600.png" },
      { src: "https://cdn.test/logo.png", isLogo: true },
      { src: "https://cdn.test/shared.jpg" },
    ]);

    const pool = buildPreviewImagePool({
      draftDoc,
      libraryImages: [
        { url: "https://cdn.test/shared.jpg", kind: "uploaded" },
        { url: "https://cdn.test/kit-logo.png", kind: "logo" },
        { url: "https://cdn.test/card.png", kind: "social-card" },
      ],
      brandLogoUrl: null,
    });

    expect(pool.photos).toEqual(["https://cdn.test/shared.jpg"]);
    expect(pool.logo).toBe("https://cdn.test/logo.png");
  });

  it("falls back from the draft's logo to the brand kit's, then the library's", () => {
    const draftDoc = buildDraftWithImages([]);
    const libraryImages = [{ url: "https://cdn.test/library-logo.png", kind: "logo" }];

    expect(
      buildPreviewImagePool({ draftDoc, libraryImages, brandLogoUrl: "https://cdn.test/kit.png" }).logo,
    ).toBe("https://cdn.test/kit.png");
    expect(buildPreviewImagePool({ draftDoc, libraryImages, brandLogoUrl: null }).logo).toBe(
      "https://cdn.test/library-logo.png",
    );
  });
});

describe("fillPreviewImages", () => {
  it("fills a gallery's slots in reading order without repeating a photo, leaving the rest on samples", () => {
    const doc = buildSectionTemplatePreviewDoc({ templateId: "image-gallery", globals: undefined })!;
    const sampleCount = imageSourcesOf(doc).length;
    expect(sampleCount).toBeGreaterThan(1);
    const pool: PreviewImagePool = { photos: ["https://cdn.test/only.jpg"], logo: null };

    const filled = fillPreviewImages({ doc, pool, isHeaderTemplate: false });

    const sources = imageSourcesOf(filled);
    expect(sources.filter((src) => src === "https://cdn.test/only.jpg")).toHaveLength(1);
    expect(sources.filter((src) => src.startsWith("https://placehold.co/"))).toHaveLength(
      sampleCount - 1,
    );
  });

  it("gives a header's image the logo, never a photo", () => {
    const doc = buildSectionTemplatePreviewDoc({ templateId: "header", globals: undefined })!;

    const withLogo = fillPreviewImages({
      doc,
      pool: { photos: ["https://cdn.test/photo.jpg"], logo: "https://cdn.test/logo.png" },
      isHeaderTemplate: true,
    });
    const withoutLogo = fillPreviewImages({
      doc,
      pool: { photos: ["https://cdn.test/photo.jpg"], logo: null },
      isHeaderTemplate: true,
    });

    expect(imageSourcesOf(withLogo)).toEqual(["https://cdn.test/logo.png"]);
    expect(imageSourcesOf(withoutLogo)[0]).toMatch(/^https:\/\/placehold\.co\//);
  });

  it("keeps the template's samples, and the same document, when the user has no images", () => {
    const doc = buildSectionTemplatePreviewDoc({ templateId: "hero", globals: undefined })!;

    const filled = fillPreviewImages({ doc, pool: { photos: [], logo: null }, isHeaderTemplate: false });

    expect(filled).toBe(doc);
  });

  it("is deterministic: the same pool fills the same slots every time", () => {
    const doc = buildSectionTemplatePreviewDoc({ templateId: "image-gallery", globals: undefined })!;
    const pool: PreviewImagePool = {
      photos: ["https://cdn.test/a.jpg", "https://cdn.test/b.jpg"],
      logo: null,
    };

    expect(fillPreviewImages({ doc, pool, isHeaderTemplate: false })).toEqual(
      fillPreviewImages({ doc, pool, isHeaderTemplate: false }),
    );
  });
});
