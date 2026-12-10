import { describe, expect, it } from "vitest";
import { imageBlockSchema, type ImageBlock } from "../schema/blocks";
import { ROOT_BLOCK_ID } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import { DEFAULT_FOCAL_POINT, getFocalCropRect, getFocalObjectPosition, resolveFocalPoint } from "./focal-crop";
import { renderToHTML } from "./render-to-html";
import { applyShapeCrops, getShapeCropAspect } from "./shape-crop";

/*
  A 2:3 portrait (a person, head in the upper third) and a 3:2 landscape.
*/
const PORTRAIT = 2 / 3;
const LANDSCAPE = 3 / 2;

describe("getFocalCropRect", () => {
  it("keeps the top of a portrait by default when cropping it into a 4:3 tile", () => {
    const rect = getFocalCropRect({ imageRatio: PORTRAIT, cropRatio: 4 / 3, focalPoint: DEFAULT_FOCAL_POINT });
    expect(rect.width).toBe(1);
    expect(rect.height).toBeCloseTo(0.5);
    /*
      Centred would start at 0.25 and cut a head at 0.1 off; the default
      bias starts the window at 0.05, so the top tenth stays in frame.
    */
    expect(rect.y).toBeCloseTo(0.05);
    expect(rect.y).toBeLessThan(0.1);
    expect(rect.x).toBe(0);
  });

  it("keeps a landscape centred by default when cropping its sides", () => {
    const rect = getFocalCropRect({ imageRatio: LANDSCAPE, cropRatio: 1, focalPoint: DEFAULT_FOCAL_POINT });
    expect(rect.height).toBe(1);
    expect(rect.width).toBeCloseTo(2 / 3);
    expect(rect.x).toBeCloseTo(1 / 6);
    expect(rect.y).toBe(0);
  });

  it("centres the window on the focal point", () => {
    const rect = getFocalCropRect({ imageRatio: LANDSCAPE, cropRatio: 1, focalPoint: { x: 0.6, y: 0.5 } });
    expect(rect.x + rect.width / 2).toBeCloseTo(0.6);
  });

  it("clamps the window inside the image when the focal point is near an edge", () => {
    const top = getFocalCropRect({ imageRatio: PORTRAIT, cropRatio: 4 / 3, focalPoint: { x: 0.5, y: 0.02 } });
    expect(top.y).toBe(0);
    const bottom = getFocalCropRect({ imageRatio: PORTRAIT, cropRatio: 4 / 3, focalPoint: { x: 0.5, y: 0.98 } });
    expect(bottom.y + bottom.height).toBeCloseTo(1);
    const right = getFocalCropRect({ imageRatio: LANDSCAPE, cropRatio: 1, focalPoint: { x: 1, y: 0.5 } });
    expect(right.x + right.width).toBeCloseTo(1);
    const left = getFocalCropRect({ imageRatio: LANDSCAPE, cropRatio: 1, focalPoint: { x: -3, y: 0.5 } });
    expect(left.x).toBe(0);
  });

  it("crops nothing when the image already has the target proportion", () => {
    expect(getFocalCropRect({ imageRatio: 4 / 3, cropRatio: 4 / 3, focalPoint: { x: 0, y: 0 } })).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });
});

describe("getFocalObjectPosition", () => {
  it("places the same window with CSS object-position as the proxy crops", () => {
    const position = getFocalObjectPosition({ imageRatio: PORTRAIT, cropRatio: 4 / 3, focalPoint: DEFAULT_FOCAL_POINT });
    /*
      The window starts at 0.05 of a 0.5 overflow: 10%.
    */
    expect(position).toBe("50% 10%");
  });

  it("falls back to the focal point itself before the image's size is known", () => {
    expect(getFocalObjectPosition({ imageRatio: undefined, cropRatio: 1, focalPoint: { x: 0.25, y: 0.75 } })).toBe("25% 75%");
  });
});

describe("resolveFocalPoint", () => {
  it("uses the image's own focal point, or the upper-third default", () => {
    expect(resolveFocalPoint({ focalPoint: { x: 0.2, y: 0.9 } })).toEqual({ x: 0.2, y: 0.9 });
    expect(resolveFocalPoint({})).toEqual({ x: 0.5, y: 0.3 });
  });
});

describe("image schema", () => {
  const base = { id: "img_aaaa", type: "image", parentId: "sec_aaaa", childrenIds: [] } as const;

  it("accepts a focal point inside the image and rejects one outside it", () => {
    expect(imageBlockSchema.safeParse({ ...base, properties: { src: "https://a.test/x.jpg", alt: "", focalPoint: { x: 0.4, y: 0.2 } } }).success).toBe(true);
    expect(imageBlockSchema.safeParse({ ...base, properties: { src: "https://a.test/x.jpg", alt: "", focalPoint: { x: 1.2, y: 0.2 } } }).success).toBe(false);
  });

  it("accepts fill row with or without a measured ratio, and rejects an absurd one", () => {
    expect(imageBlockSchema.safeParse({ ...base, properties: { src: "https://a.test/x.jpg", alt: "", fillRow: {} } }).success).toBe(true);
    expect(imageBlockSchema.safeParse({ ...base, properties: { src: "https://a.test/x.jpg", alt: "", fillRow: { ratio: 0.7 } } }).success).toBe(true);
    expect(imageBlockSchema.safeParse({ ...base, properties: { src: "https://a.test/x.jpg", alt: "", fillRow: { ratio: 0.01 } } }).success).toBe(false);
  });
});

function imageProperties(overrides: Partial<ImageBlock["properties"]> = {}): ImageBlock["properties"] {
  return { src: "https://cdn.test/portrait.jpg", alt: "Portrait", ...overrides };
}

function documentWithImage(properties: ImageBlock["properties"]): EmailDocument {
  return {
    [ROOT_BLOCK_ID]: { id: ROOT_BLOCK_ID, type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
    sec_aaaa: { id: "sec_aaaa", type: "section", parentId: ROOT_BLOCK_ID, childrenIds: ["img_aaaa"], properties: {} },
    img_aaaa: { id: "img_aaaa", type: "image", parentId: "sec_aaaa", childrenIds: [], properties },
  } as EmailDocument;
}

describe("fill row crops", () => {
  it("crops to the measured row ratio, over the image's own aspect", () => {
    expect(getShapeCropAspect(imageProperties({ fillRow: { ratio: 0.75 }, aspect: "16:9" }))).toEqual({ preset: null, ratio: 0.75 });
  });

  it("does not crop until the editor has measured the row", () => {
    expect(getShapeCropAspect(imageProperties({ fillRow: {} }))).toBeNull();
    expect(getShapeCropAspect(imageProperties({ fillRow: {}, aspect: "4:3" }))).toEqual({ preset: "4:3", ratio: 4 / 3 });
  });

  it("still lets a circle keep its square", () => {
    expect(getShapeCropAspect(imageProperties({ fillRow: { ratio: 0.75 }, shape: "circle" }))).toEqual({ preset: "1:1", ratio: 1 });
  });

  /*
    The owner's split hero: Fill row height was on, but a crop saved on the
    photo had silently switched the fill off while the panel still showed it
    on, so the photo sat at the crop's proportion over a band of white.
  */
  it("fills the row from a crop the user saved, instead of being switched off by it", () => {
    const cropped = imageProperties({
      src: "https://cdn.test/portrait-cropped.jpg",
      crop: { originalSrc: "https://cdn.test/portrait.jpg", croppedSrc: "https://cdn.test/portrait-cropped.jpg", x: 0, y: 0, width: 1, height: 0.6 },
      fillRow: { ratio: 0.9 },
    });
    expect(getShapeCropAspect(cropped)).toEqual({ preset: null, ratio: 0.9 });
    const calls: { src: string; ratio: number }[] = [];
    applyShapeCrops(documentWithImage(cropped), ({ src, ratio }) => {
      calls.push({ src, ratio });
      return null;
    });
    expect(calls).toEqual([{ src: "https://cdn.test/portrait-cropped.jpg", ratio: 0.9 }]);
    const { fillRow: _fillRow, ...withoutFill } = cropped;
    expect(getShapeCropAspect({ ...withoutFill, aspect: "4:3" })).toBeNull();
    expect(getShapeCropAspect({ ...cropped, shape: "circle" })).toBeNull();
  });

  it("runs to the bottom of its column: no default space below a filling image, an explicit one still wins", async () => {
    const filling = await renderToHTML(documentWithImage(imageProperties({ fillRow: { ratio: 0.75 } })));
    expect(filling).toMatch(/padding-bottom:0px;padding-left:0px;padding-right:0px"><img class="flock-fill-row"/);
    const spaced = await renderToHTML(documentWithImage(imageProperties({ fillRow: { ratio: 0.75 }, paddingBottom: 16 })));
    expect(spaced).toMatch(/padding-bottom:16px;padding-left:0px;padding-right:0px"><img class="flock-fill-row"/);
    const plain = await renderToHTML(documentWithImage(imageProperties({})));
    expect(plain).toMatch(/padding-bottom:24px;padding-left:0px;padding-right:0px"><img/);
  });

  it("fills its column's width", async () => {
    const html = await renderToHTML(documentWithImage(imageProperties({ fillRow: { ratio: 0.75 } })));
    expect(html).toMatch(/width:100%/);
    expect(html).toMatch(/aspect-ratio:0\.75(?![\d])/);
  });
});

describe("focal point on export and canvas", () => {
  it("hands the resolver the crop ratio and the resolved focal point", () => {
    const calls: unknown[] = [];
    applyShapeCrops(documentWithImage(imageProperties({ aspect: "4:3" })), (args) => {
      calls.push(args);
      return null;
    });
    applyShapeCrops(documentWithImage(imageProperties({ fillRow: { ratio: 0.6 }, focalPoint: { x: 0.1, y: 0.2 } })), (args) => {
      calls.push(args);
      return null;
    });
    expect(calls).toEqual([
      { src: "https://cdn.test/portrait.jpg", preset: "4:3", ratio: 4 / 3, focalPoint: { x: 0.5, y: 0.3 }, displayWidth: undefined },
      { src: "https://cdn.test/portrait.jpg", preset: null, ratio: 0.6, focalPoint: { x: 0.1, y: 0.2 }, displayWidth: undefined },
    ]);
  });

  it("positions the CSS crop at the focal point", async () => {
    const html = await renderToHTML(documentWithImage(imageProperties({ aspect: "4:3", focalPoint: { x: 0.2, y: 0.1 } })));
    expect(html).toContain("object-position:20% 10%");
  });

  it("biases an unpositioned crop upward", async () => {
    const html = await renderToHTML(documentWithImage(imageProperties({ aspect: "4:3" })));
    expect(html).toContain("object-position:50% 30%");
  });

  it("adds no position to an uncropped image", async () => {
    const html = await renderToHTML(documentWithImage(imageProperties({ focalPoint: { x: 0.2, y: 0.1 } })));
    expect(html).not.toContain("object-position");
  });
});
