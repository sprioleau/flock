import { describe, expect, it } from "vitest";
import { IMAGE_SHAPES, imageBlockSchema, type ImageBlock } from "../schema/blocks";
import {
  IMAGE_SHAPE_PRESET_CORNERS,
  formatCornerRadiiCss,
  getImageShapeCorners,
  getIsOriginalShapeCut,
  getShapeReferenceLength,
  rotateCorners,
} from "./image-shape";
import type { EmailDocument } from "../store/document";
import { renderToHTML } from "./render-to-html";
import { createMixedFixture } from "./render.fixtures";
import { resolveImageCornerRadiusCss } from "./styles";

/*
  Image shapes: one-click circle, pill and arch cuts that render as plain CSS
  border-radius on the <img>.
*/

function withFirstImage(
  document: EmailDocument,
  patch: Partial<ImageBlock["properties"]>,
): EmailDocument {
  const image = Object.values(document).find((block): block is ImageBlock => block.type === "image");
  if (image === undefined) {
    throw new Error("fixture has no image block");
  }
  return { ...document, [image.id]: { ...image, properties: { ...image.properties, ...patch } } };
}

async function firstImageTag(document: EmailDocument): Promise<string> {
  const html = await renderToHTML(document);
  return /<img[^>]*>/.exec(html)?.[0] ?? "";
}

describe("image shapes in the rendered email", () => {
  it("cuts an arch across the top and keeps the corner radius on the bottom corners", async () => {
    const tag = await firstImageTag(
      withFirstImage(createMixedFixture(), { shape: "arch-top", width: 400, borderRadius: 12 }),
    );
    expect(tag).toContain("border-radius:200px 200px 12px 12px");
  });

  it("cuts an arch across the bottom with square top corners when there is no corner radius", async () => {
    const tag = await firstImageTag(
      withFirstImage(createMixedFixture(), { shape: "arch-bottom", width: 300, borderRadius: 0 }),
    );
    expect(tag).toContain("border-radius:0px 0px 150px 150px");
  });

  it("renders a circle as 50% whatever the corner radius says", async () => {
    const tag = await firstImageTag(
      withFirstImage(createMixedFixture(), { shape: "circle", borderRadius: 24 }),
    );
    expect(tag).toContain("border-radius:50%");
    expect(tag).not.toContain("24px");
  });

  it("renders a pill with fully rounded ends", async () => {
    const tag = await firstImageTag(withFirstImage(createMixedFixture(), { shape: "pill" }));
    expect(tag).toContain("border-radius:9999px");
  });

  it("leaves an unshaped image with no corner radius free of border-radius markup", async () => {
    const tag = await firstImageTag(withFirstImage(createMixedFixture(), { shape: undefined }));
    expect(tag).not.toBe("");
    expect(tag).not.toContain("border-radius");
  });
});

describe("resolveImageCornerRadiusCss", () => {
  it("falls back to the content width for an arch on an image with no set width", () => {
    expect(
      resolveImageCornerRadiusCss({ shape: "arch-top", cornerRadius: 8, widthHint: 600 }),
    ).toBe("300px 300px 8px 8px");
  });

  it("keeps the plain corner radius when no shape is set", () => {
    expect(resolveImageCornerRadiusCss({ shape: undefined, cornerRadius: 16, widthHint: 600 })).toBe(
      "16px",
    );
  });
});

describe("image shape schema", () => {
  const base = {
    id: "img_test",
    type: "image" as const,
    parentId: "col_test",
    childrenIds: [],
    properties: { src: "https://example.com/a.png", alt: "" },
  };

  it("accepts every listed shape", () => {
    for (const shape of ["circle", "pill", "arch-top", "arch-bottom"]) {
      const result = imageBlockSchema.safeParse({ ...base, properties: { ...base.properties, shape } });
      expect(result.success, shape).toBe(true);
    }
  });

  it("rejects a shape outside the list, so the model cannot invent one", () => {
    const result = imageBlockSchema.safeParse({
      ...base,
      properties: { ...base.properties, shape: "star" },
    });
    expect(result.success).toBe(false);
  });
});

/*
  ---------------------------------------------------------------------------
  Parameterised shapes: new presets, quarter turns and per-corner roundness
  ---------------------------------------------------------------------------
*/

describe("original shapes keep their markup", () => {
  const cases = [
    { shape: "circle", expected: "50%" },
    { shape: "pill", expected: "9999px" },
    { shape: "arch-top", expected: "260px 260px 12px 12px" },
    { shape: "arch-bottom", expected: "12px 12px 260px 260px" },
  ] as const;

  for (const { shape, expected } of cases) {
    it(`renders ${shape} exactly as before`, async () => {
      const tag = await firstImageTag(withFirstImage(createMixedFixture(), { shape, width: 520, borderRadius: 12 }));
      expect(tag).toContain(`border-radius:${expected}`);
    });
  }

  it("ignores a quarter turn on shapes that look the same every way round", async () => {
    for (const shape of ["circle", "pill"] as const) {
      const turned = await firstImageTag(withFirstImage(createMixedFixture(), { shape, shapeRotation: 90 }));
      const upright = await firstImageTag(withFirstImage(createMixedFixture(), { shape }));
      expect(turned, shape).toBe(upright);
    }
  });

  it("treats shapeRotation 0 as no rotation", async () => {
    const turned = await firstImageTag(withFirstImage(createMixedFixture(), { shape: "arch-top", shapeRotation: 0, width: 520 }));
    expect(turned).toContain("border-radius:260px 260px 0px 0px");
  });
});

describe("per-corner presets", () => {
  /*
    The fixture's image is 520px wide in a 600px email whose first section
    has 24px side padding, so it shows at 520px and a roundness of 100 is a
    260px radius.
  */
  const cases = [
    { shape: "leaf", expected: "208px 0px 208px 0px" },
    { shape: "leaf-mirrored", expected: "0px 208px 0px 208px" },
    { shape: "tab", expected: "260px 0px 0px 0px" },
    { shape: "drop", expected: "0px 260px 260px 260px" },
    { shape: "soft", expected: "94px" },
  ] as const;

  for (const { shape, expected } of cases) {
    it(`renders ${shape} as four corner radii`, async () => {
      const tag = await firstImageTag(withFirstImage(createMixedFixture(), { shape, width: 520, borderRadius: 12 }));
      expect(tag).toContain(`border-radius:${expected}`);
      expect(/border-radius:[^;"]*/.exec(tag)?.[0]).not.toContain("/");
    });
  }
});

describe("quarter turns", () => {
  it("turns the mask clockwise, never the photo", async () => {
    const tag = await firstImageTag(withFirstImage(createMixedFixture(), { shape: "tab", shapeRotation: 90, width: 520 }));
    expect(tag).toContain("border-radius:0px 260px 0px 0px");
    expect(tag).not.toContain("rotate");
    expect(tag).not.toContain("transform");
  });

  it("turns a leaf into the mirrored leaf", async () => {
    const turned = await firstImageTag(withFirstImage(createMixedFixture(), { shape: "leaf", shapeRotation: 90, width: 520 }));
    const mirrored = await firstImageTag(withFirstImage(createMixedFixture(), { shape: "leaf-mirrored", width: 520 }));
    expect(turned).toBe(mirrored);
  });

  it("puts an arch on its side on a landscape crop, sized from the short side", async () => {
    const right = await firstImageTag(
      withFirstImage(createMixedFixture(), { shape: "arch-top", shapeRotation: 90, width: 520, borderRadius: 8 }),
    );
    expect(right).toContain("border-radius:8px 195px 195px 8px");
    expect(right).toContain("aspect-ratio:1.3333");
    const left = await firstImageTag(
      withFirstImage(createMixedFixture(), { shape: "arch-top", shapeRotation: 270, width: 520, borderRadius: 8 }),
    );
    expect(left).toContain("border-radius:195px 8px 8px 195px");
    const upsideDown = await firstImageTag(
      withFirstImage(createMixedFixture(), { shape: "arch-top", shapeRotation: 180, width: 520, borderRadius: 8 }),
    );
    expect(upsideDown).toContain("border-radius:8px 8px 260px 260px");
  });
});

describe("custom corners", () => {
  it("draws the corners as given, replacing the preset's", async () => {
    const tag = await firstImageTag(
      withFirstImage(createMixedFixture(), {
        shape: "leaf",
        width: 400,
        shapeCorners: { topLeft: 100, topRight: 25, bottomRight: 50, bottomLeft: 0 },
      }),
    );
    expect(tag).toContain("border-radius:200px 50px 100px 0px");
  });

  it("keeps the preset's proportion while the corners are custom", async () => {
    const tag = await firstImageTag(
      withFirstImage(createMixedFixture(), {
        shape: "circle",
        width: 400,
        shapeCorners: { topLeft: 50, topRight: 50, bottomRight: 50, bottomLeft: 50 },
      }),
    );
    expect(tag).toContain("aspect-ratio:1");
    expect(tag).toContain("border-radius:100px");
  });

  it("works on an image with no shape, and sizes from the short side of a fixed aspect", async () => {
    const tag = await firstImageTag(
      withFirstImage(createMixedFixture(), {
        width: 480,
        aspect: "16:9",
        shapeCorners: { topLeft: 100, topRight: 0, bottomRight: 0, bottomLeft: 0 },
      }),
    );
    expect(tag).toContain("border-radius:135px 0px 0px 0px");
  });

  it("emits no border-radius for all-square corners", async () => {
    const tag = await firstImageTag(
      withFirstImage(createMixedFixture(), { shape: "leaf", shapeCorners: { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 } }),
    );
    expect(tag).not.toContain("border-radius");
  });
});

describe("shape size inside a column", () => {
  function withImageInColumn(patch: Partial<ImageBlock["properties"]>): EmailDocument {
    const document = createMixedFixture();
    const image = document.img_h3r0 as ImageBlock;
    const section = document.sec_h1a1;
    const column = document.col_r1gt;
    if (section === undefined || column === undefined) {
      throw new Error("fixture changed");
    }
    return {
      ...document,
      sec_h1a1: { ...section, childrenIds: section.childrenIds.filter((id) => id !== image.id) },
      col_r1gt: { ...column, childrenIds: [...column.childrenIds, image.id] },
      img_h3r0: {
        ...image,
        parentId: "col_r1gt",
        properties: { src: image.properties.src, alt: image.properties.alt, ...patch },
      },
    } as EmailDocument;
  }

  it("sizes a shape from the column's width, not the email's", async () => {
    const tag = await firstImageTag(withImageInColumn({ shape: "tab" }));
    const radius = Number(/border-radius:(\d+)px 0px 0px 0px/.exec(tag)?.[1]);
    expect(radius).toBeGreaterThan(80);
    expect(radius).toBeLessThan(150);
  });
});

describe("image shape schema: new fields", () => {
  const base = {
    id: "img_test",
    type: "image" as const,
    parentId: "col_test",
    childrenIds: [],
    properties: { src: "https://example.com/a.png", alt: "" },
  };
  function parse(properties: Record<string, unknown>) {
    return imageBlockSchema.safeParse({ ...base, properties: { ...base.properties, ...properties } }).success;
  }

  it("still accepts every original shape, alone", () => {
    for (const shape of ["circle", "pill", "arch-top", "arch-bottom"]) {
      expect(parse({ shape }), shape).toBe(true);
    }
  });

  it("accepts the new presets", () => {
    for (const shape of ["leaf", "leaf-mirrored", "tab", "drop", "soft"]) {
      expect(parse({ shape }), shape).toBe(true);
    }
  });

  it("accepts quarter turns only", () => {
    for (const shapeRotation of [0, 90, 180, 270]) {
      expect(parse({ shape: "leaf", shapeRotation }), String(shapeRotation)).toBe(true);
    }
    for (const shapeRotation of [45, 360, -90, "90"]) {
      expect(parse({ shape: "leaf", shapeRotation }), String(shapeRotation)).toBe(false);
    }
  });

  it("holds each corner to a whole roundness from 0 to 100, all four given", () => {
    const corners = { topLeft: 0, topRight: 100, bottomRight: 50, bottomLeft: 25 };
    expect(parse({ shapeCorners: corners })).toBe(true);
    expect(parse({ shapeCorners: { ...corners, topLeft: 101 } })).toBe(false);
    expect(parse({ shapeCorners: { ...corners, topLeft: -1 } })).toBe(false);
    expect(parse({ shapeCorners: { ...corners, topLeft: 2.5 } })).toBe(false);
    expect(parse({ shapeCorners: { topLeft: 10 } })).toBe(false);
    expect(parse({ shapeCorners: { ...corners, center: 4 } })).toBe(false);
  });

  it("describes the new fields so the agent can set them", () => {
    const shape = imageBlockSchema.shape.properties.shape;
    expect(shape.shapeRotation.unwrap().description).toContain("clockwise");
    expect(shape.shapeCorners.unwrap().description).toContain("0 is square");
    expect(shape.shape.unwrap().description).toContain('"leaf"');
  });
});

describe("shape model helpers", () => {
  it("rotates corners clockwise in quarter turns", () => {
    expect(rotateCorners([1, 2, 3, 4], 0)).toEqual([1, 2, 3, 4]);
    expect(rotateCorners([1, 2, 3, 4], 90)).toEqual([4, 1, 2, 3]);
    expect(rotateCorners([1, 2, 3, 4], 180)).toEqual([3, 4, 1, 2]);
    expect(rotateCorners([1, 2, 3, 4], 270)).toEqual([2, 3, 4, 1]);
    expect(rotateCorners([1, 2, 3, 4], 360)).toEqual([1, 2, 3, 4]);
  });

  it("knows the original cuts", () => {
    expect(getIsOriginalShapeCut({ src: "a", alt: "" })).toBe(true);
    expect(getIsOriginalShapeCut({ src: "a", alt: "", shape: "arch-top" })).toBe(true);
    expect(getIsOriginalShapeCut({ src: "a", alt: "", shape: "pill", shapeRotation: 90 })).toBe(true);
    expect(getIsOriginalShapeCut({ src: "a", alt: "", shape: "arch-top", shapeRotation: 90 })).toBe(false);
    expect(getIsOriginalShapeCut({ src: "a", alt: "", shape: "leaf" })).toBe(false);
    expect(
      getIsOriginalShapeCut({ src: "a", alt: "", shape: "circle", shapeCorners: { topLeft: 1, topRight: 1, bottomRight: 1, bottomLeft: 1 } }),
    ).toBe(false);
  });

  it("reads each corner as shown, a px corner radius as a share of half the width", () => {
    expect(
      getImageShapeCorners({ properties: { src: "a", alt: "", shape: "arch-bottom" }, cornerRadius: 30, displayWidth: 300 }),
    ).toEqual({ topLeft: 20, topRight: 20, bottomRight: 100, bottomLeft: 100 });
    expect(getImageShapeCorners({ properties: { src: "a", alt: "" }, cornerRadius: 500, displayWidth: 300 })).toEqual({
      topLeft: 100,
      topRight: 100,
      bottomRight: 100,
      bottomLeft: 100,
    });
  });

  it("sizes 100 from the short side of a fixed landscape proportion, else the width", () => {
    expect(getShapeReferenceLength({ properties: { src: "a", alt: "", aspect: "16:9" }, displayWidth: 480 })).toBe(270);
    expect(getShapeReferenceLength({ properties: { src: "a", alt: "", aspect: "4:5" }, displayWidth: 480 })).toBe(480);
    expect(getShapeReferenceLength({ properties: { src: "a", alt: "" }, displayWidth: 480 })).toBe(480);
  });

  it("collapses equal radii and drops all-square ones", () => {
    expect(formatCornerRadiiCss([0, 0, 0, 0])).toBeUndefined();
    expect(formatCornerRadiiCss([5, 5, 5, 5])).toBe("5px");
    expect(formatCornerRadiiCss([5, 0, 5, 0])).toBe("5px 0px 5px 0px");
  });

  it("gives every preset four corners, and only the arches keep the corner radius", () => {
    for (const shape of IMAGE_SHAPES) {
      const corners = IMAGE_SHAPE_PRESET_CORNERS[shape];
      expect(corners, shape).toHaveLength(4);
      expect(corners.includes("corner"), shape).toBe(shape === "arch-top" || shape === "arch-bottom");
    }
  });
});
