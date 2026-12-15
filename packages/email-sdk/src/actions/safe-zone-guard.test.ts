import { describe, expect, it } from "vitest";
import type { Operation } from "../operations/ops";
import { ROOT_BLOCK_ID } from "../schema/ids";
import type { ImageBlock } from "../schema/blocks";
import type { EmailDocument } from "../store/document";
import type { ImageSafeZone } from "../render/safe-zone";
import { renderToHTML } from "../render/render-to-html";
import { FALLBACK_CORNER_RADIUS, guardDocumentImageCrops, guardImageCrop, guardOperationImageCrops } from "./safe-zone-guard";

const SRC = "https://cdn.test/photo.jpg";

function properties(overrides: Partial<ImageBlock["properties"]> = {}): ImageBlock["properties"] {
  return { src: SRC, alt: "Photo", width: 240, ...overrides };
}

function zone(regions: Partial<ImageSafeZone["regions"]>, size = { width: 1000, height: 1000 }): ImageSafeZone {
  return { ...size, regions: { text: [], faces: [], logo: [], subject: [], ...regions } };
}

const FACE_AT_RIGHT = zone({ faces: [{ x: 0.72, y: 0.2, width: 0.16, height: 0.3 }] }, { width: 1500, height: 1000 });
const TEXT_IN_CORNERS = zone({
  text: [
    { x: 0.03, y: 0.04, width: 0.3, height: 0.1 },
    { x: 0.65, y: 0.86, width: 0.3, height: 0.1 },
  ],
});

describe("guardImageCrop", () => {
  it("slides the crop onto a face the default crop would cut", () => {
    const guarded = guardImageCrop({ properties: properties({ shape: "circle" }), safeZone: FACE_AT_RIGHT });
    expect(guarded.outcome).toBe("shifted");
    expect(guarded.properties.shape).toBe("circle");
    expect(guarded.properties.focalPoint?.x).toBeGreaterThan(0.54);
  });

  it("falls back to a rounded rectangle when no slide keeps the text", () => {
    const guarded = guardImageCrop({ properties: properties({ shape: "circle" }), safeZone: TEXT_IN_CORNERS });
    expect(guarded.outcome).toBe("rounded");
    expect(guarded.properties.shape).toBeUndefined();
    expect(guarded.properties.borderRadius).toBe(FALLBACK_CORNER_RADIUS);
  });

  it("drops a turned or fine-tuned shape with it", () => {
    const guarded = guardImageCrop({
      properties: properties({ shape: "arch-top", shapeRotation: 90 }),
      safeZone: TEXT_IN_CORNERS,
    });
    expect(guarded.properties.shape).toBeUndefined();
    expect(guarded.properties.shapeRotation).toBeUndefined();
  });

  it("keeps a grid tile's proportion and reports the clip, so the grid still lines up", () => {
    const wide = zone(
      {
        faces: [
          { x: 0.03, y: 0.2, width: 0.12, height: 0.3 },
          { x: 0.85, y: 0.2, width: 0.12, height: 0.3 },
        ],
      },
      { width: 2000, height: 1000 },
    );
    const tile = properties({ aspect: "1:1" });
    const guarded = guardImageCrop({ properties: tile, safeZone: wide });
    expect(guarded).toEqual({ properties: tile, outcome: "clips", region: "faces" });
  });

  it("leaves an image alone when its safe zone is unknown or it has no mask", () => {
    expect(guardImageCrop({ properties: properties({ shape: "circle" }), safeZone: undefined }).outcome).toBe("unchanged");
    expect(guardImageCrop({ properties: properties(), safeZone: TEXT_IN_CORNERS }).outcome).toBe("unchanged");
  });

  it("gives a cropped image the analysed focal point when it has none", () => {
    const guarded = guardImageCrop({
      properties: properties({ aspect: "1:1" }),
      safeZone: { ...zone({ subject: [{ x: 0.6, y: 0.1, width: 0.3, height: 0.8 }] }, { width: 1600, height: 1000 }), focalPoint: { x: 0.75, y: 0.5 } },
    });
    expect(guarded.properties.focalPoint).toEqual({ x: 0.75, y: 0.5 });
  });
});

function documentWith(image: ImageBlock["properties"], logo?: ImageBlock["properties"]): EmailDocument {
  const children = logo === undefined ? ["img_aaaa"] : ["img_aaaa", "img_logo"];
  return {
    [ROOT_BLOCK_ID]: { id: ROOT_BLOCK_ID, type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
    sec_aaaa: { id: "sec_aaaa", type: "section", parentId: ROOT_BLOCK_ID, childrenIds: children, properties: {} },
    img_aaaa: { id: "img_aaaa", type: "image", parentId: "sec_aaaa", childrenIds: [], properties: image },
    ...(logo === undefined
      ? {}
      : { img_logo: { id: "img_logo", type: "image", parentId: "sec_aaaa", childrenIds: [], properties: logo } }),
  } as EmailDocument;
}

describe("guardDocumentImageCrops", () => {
  it("renders a circle over corner text as a rounded rectangle instead", async () => {
    const guarded = guardDocumentImageCrops({
      document: documentWith(properties({ shape: "circle" })),
      safeZones: new Map([[SRC, TEXT_IN_CORNERS]]),
    });
    const html = await renderToHTML(guarded);
    const style = new RegExp(`<img[^>]*src="${SRC}"[^>]*style="([^"]*)"`).exec(html)?.[1] ?? "";
    expect(style).toContain(`border-radius:${FALLBACK_CORNER_RADIUS}px`);
    expect(style).not.toContain("50%");
  });

  it("never touches the logo", () => {
    const logo = properties({ shape: "circle", role: "logo" });
    const document = documentWith(properties(), logo);
    const guarded = guardDocumentImageCrops({ document, safeZones: new Map([[SRC, TEXT_IN_CORNERS]]) });
    expect(guarded.img_logo).toBe(document.img_logo);
  });
});

describe("guardOperationImageCrops", () => {
  it("returns the same op when nothing needs guarding", () => {
    const document = documentWith(properties({ shape: "circle" }));
    const op = {
      name: "addSection",
      index: 0,
      section: document.sec_aaaa,
      children: [document.img_aaaa],
    } as unknown as Operation;
    const [unchanged] = guardOperationImageCrops({ ops: [op], safeZones: new Map([[SRC, zone({})]]) });
    expect(unchanged).toBe(op);
    const [guarded] = guardOperationImageCrops({ ops: [op], safeZones: new Map([[SRC, TEXT_IN_CORNERS]]) });
    expect(guarded).not.toBe(op);
  });
});
