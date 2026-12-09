import { describe, expect, it } from "vitest";
import { imageBlockSchema, type ImageBlock } from "../schema/blocks";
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
