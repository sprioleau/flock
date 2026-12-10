import { describe, expect, it } from "vitest";
import { ROOT_BLOCK_ID } from "../schema/ids";
import type { ImageBlock } from "../schema/blocks";
import type { EmailDocument } from "../store/document";
import { applyShapeCrops, getShapeCropAspect } from "./shape-crop";
import { renderToHTML } from "./render-to-html";

function imageProperties(overrides: Partial<ImageBlock["properties"]> = {}): ImageBlock["properties"] {
  return { src: "https://cdn.test/portrait.jpg", alt: "Portrait", width: 140, ...overrides };
}

function documentWithImage(properties: ImageBlock["properties"]): EmailDocument {
  return {
    [ROOT_BLOCK_ID]: { id: ROOT_BLOCK_ID, type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
    sec_aaaa: { id: "sec_aaaa", type: "section", parentId: ROOT_BLOCK_ID, childrenIds: ["img_aaaa"], properties: {} },
    img_aaaa: { id: "img_aaaa", type: "image", parentId: "sec_aaaa", childrenIds: [], properties },
  } as EmailDocument;
}

function srcOf(document: EmailDocument): string {
  const block = document.img_aaaa;
  return block.type === "image" ? block.properties.src : "";
}

function signedProxy({ src, preset }: { src: string; preset: string | null }): string {
  return `https://app.test/i/${preset}/${encodeURIComponent(src)}`;
}

describe("getShapeCropAspect", () => {
  it("asks a circle for a square and an arch for a 4:5 portrait", () => {
    expect(getShapeCropAspect(imageProperties({ shape: "circle" }))).toEqual({ preset: "1:1", ratio: 1 });
    expect(getShapeCropAspect(imageProperties({ shape: "arch-top" }))).toEqual({ preset: "4:5", ratio: 4 / 5 });
    expect(getShapeCropAspect(imageProperties({ shape: "arch-bottom" }))).toEqual({ preset: "4:5", ratio: 4 / 5 });
  });

  it("leaves unshaped images and pills (a stadium at any proportion) alone", () => {
    expect(getShapeCropAspect(imageProperties())).toBeNull();
    expect(getShapeCropAspect(imageProperties({ shape: "pill" }))).toBeNull();
  });

  it("never second-guesses a crop the user made", () => {
    const crop = { originalSrc: "https://cdn.test/portrait.jpg", croppedSrc: "https://app.test/i/mine", x: 0, y: 0, width: 1, height: 0.5 };
    expect(getShapeCropAspect(imageProperties({ shape: "circle", src: crop.croppedSrc, crop }))).toBeNull();
  });

  it("ignores a stale crop record left behind by an image swap", () => {
    const crop = { originalSrc: "https://cdn.test/old.jpg", croppedSrc: "https://app.test/i/old", x: 0, y: 0, width: 1, height: 0.5 };
    expect(getShapeCropAspect(imageProperties({ shape: "circle", crop }))).toEqual({ preset: "1:1", ratio: 1 });
  });
});

describe("tile aspects", () => {
  it("gives an unshaped image the fixed proportion it asks for", () => {
    expect(getShapeCropAspect(imageProperties({ aspect: "4:3" }))).toEqual({ preset: "4:3", ratio: 4 / 3 });
  });

  it("lets a shape that needs its own proportion win over the aspect", () => {
    expect(getShapeCropAspect(imageProperties({ shape: "circle", aspect: "4:5" }))).toEqual({ preset: "1:1", ratio: 1 });
    expect(getShapeCropAspect(imageProperties({ shape: "pill", aspect: "4:5" }))).toEqual({ preset: "4:5", ratio: 4 / 5 });
  });

  it("points a tile at its centred crop on export, and holds the proportion with CSS", async () => {
    const document = documentWithImage(imageProperties({ aspect: "4:5" }));
    expect(srcOf(applyShapeCrops(document, signedProxy))).toBe(
      signedProxy({ src: "https://cdn.test/portrait.jpg", preset: "4:5" }),
    );
    const html = await renderToHTML(document);
    expect(html).toMatch(/aspect-ratio:0\.8(?![\d])/);
    expect(html).toContain("object-fit:cover");
  });
});

describe("applyShapeCrops", () => {
  it("points a shaped image at its centred crop", () => {
    const document = documentWithImage(imageProperties({ shape: "circle" }));
    const cropped = applyShapeCrops(document, signedProxy);
    expect(srcOf(cropped)).toBe(signedProxy({ src: "https://cdn.test/portrait.jpg", preset: "1:1" }));
    expect(srcOf(document)).toBe("https://cdn.test/portrait.jpg");
  });

  it("keeps the user's own crop", () => {
    const crop = { originalSrc: "https://cdn.test/portrait.jpg", croppedSrc: "https://app.test/i/mine", x: 0.1, y: 0, width: 0.5, height: 0.5 };
    const document = documentWithImage(imageProperties({ shape: "circle", src: crop.croppedSrc, crop }));
    expect(srcOf(applyShapeCrops(document, signedProxy))).toBe("https://app.test/i/mine");
  });

  it("does not crop an unshaped image", () => {
    const document = documentWithImage(imageProperties());
    expect(srcOf(applyShapeCrops(document, signedProxy))).toBe("https://cdn.test/portrait.jpg");
  });

  it("keeps the original when the source cannot be cropped", () => {
    const document = documentWithImage(imageProperties({ shape: "circle" }));
    expect(srcOf(applyShapeCrops(document, () => null))).toBe("https://cdn.test/portrait.jpg");
  });
});

describe("shaped image markup", () => {
  it("holds a circle square where the client supports it", async () => {
    const html = await renderToHTML(documentWithImage(imageProperties({ shape: "circle" })));
    expect(html).toMatch(/aspect-ratio:1(?![\d.])/);
    expect(html).toContain("object-fit:cover");
  });

  it("leaves a user-cropped circle at the crop's own proportions", async () => {
    const crop = { originalSrc: "https://cdn.test/portrait.jpg", croppedSrc: "https://app.test/i/mine", x: 0, y: 0, width: 1, height: 0.5 };
    const html = await renderToHTML(documentWithImage(imageProperties({ shape: "circle", src: crop.croppedSrc, crop })));
    expect(html).not.toContain("aspect-ratio");
  });

  it("adds nothing to an unshaped image", async () => {
    const html = await renderToHTML(documentWithImage(imageProperties()));
    expect(html).not.toContain("aspect-ratio");
    expect(html).not.toContain("object-fit");
  });
});

describe("shaped crops for the new shapes and quarter turns", () => {
  it("asks an arch on its side for the landscape 4:3", () => {
    for (const shapeRotation of [90, 270] as const) {
      expect(getShapeCropAspect(imageProperties({ shape: "arch-top", shapeRotation }))).toEqual({ preset: "4:3", ratio: 4 / 3 });
      expect(getShapeCropAspect(imageProperties({ shape: "arch-bottom", shapeRotation }))).toEqual({ preset: "4:3", ratio: 4 / 3 });
    }
    expect(getShapeCropAspect(imageProperties({ shape: "arch-top", shapeRotation: 180 }))).toEqual({ preset: "4:5", ratio: 4 / 5 });
  });

  it("keeps a circle square however it is turned", () => {
    expect(getShapeCropAspect(imageProperties({ shape: "circle", shapeRotation: 90 }))).toEqual({ preset: "1:1", ratio: 1 });
  });

  it("asks nothing of the per-corner presets, which read at any proportion, but honours an aspect", () => {
    for (const shape of ["leaf", "leaf-mirrored", "tab", "drop", "soft"] as const) {
      expect(getShapeCropAspect(imageProperties({ shape })), shape).toBeNull();
      expect(getShapeCropAspect(imageProperties({ shape, aspect: "1:1" })), shape).toEqual({ preset: "1:1", ratio: 1 });
    }
  });
});
