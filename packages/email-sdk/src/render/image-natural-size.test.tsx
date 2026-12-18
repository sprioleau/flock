import { describe, expect, it } from "vitest";
import { applyOperation } from "../operations/apply";
import { renderToHTML } from "./render-to-html";
import { createBlockOverridesOnlyFixture } from "./render.fixtures";

/*
  An image's own pixel size, when known, holds the image's space in the
  email while it loads and when a client blocks images.
*/

function heroImageTag(html: string): string {
  const tag = /<img[^>]*hero\.png[^>]*>/.exec(html)?.[0];
  expect(tag).toBeDefined();
  return tag!;
}

describe("image natural size", () => {
  it("writes width and height attributes in the image's proportion, capped to the content width", async () => {
    const document = createBlockOverridesOnlyFixture();
    document.img_h3r0!.properties = { ...document.img_h3r0!.properties, naturalSize: { width: 1200, height: 1496 } } as never;
    const tag = heroImageTag(await renderToHTML(document));
    const width = Number(/\swidth="(\d+)"/.exec(tag)?.[1]);
    const height = Number(/\sheight="(\d+)"/.exec(tag)?.[1]);
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThanOrEqual(600);
    expect(height / width).toBeCloseTo(1496 / 1200, 1);
    expect(tag).toContain("height:auto");
  });

  it("follows a set display width", async () => {
    const document = createBlockOverridesOnlyFixture();
    document.img_h3r0!.properties = { ...document.img_h3r0!.properties, width: 200, naturalSize: { width: 400, height: 100 } } as never;
    const tag = heroImageTag(await renderToHTML(document));
    expect(tag).toMatch(/\swidth="200"/);
    expect(tag).toMatch(/\sheight="50"/);
  });

  it("leaves the image without a height when its size is unknown", async () => {
    const tag = heroImageTag(await renderToHTML(createBlockOverridesOnlyFixture()));
    expect(tag).not.toMatch(/\sheight="/);
  });

  it("forgets the size when the picture changes, so a new picture is never held at the old proportion", () => {
    const document = createBlockOverridesOnlyFixture();
    document.img_h3r0!.properties = { ...document.img_h3r0!.properties, naturalSize: { width: 1200, height: 1496 } } as never;
    const result = applyOperation(document, {
      name: "updateBlockProperties",
      blockId: "img_h3r0",
      properties: { src: "https://example.com/images/other.png" },
    } as never);
    if (!result.isOk) throw new Error(JSON.stringify(result.errors));
    const properties = result.doc.img_h3r0!.properties as Record<string, unknown>;
    expect(properties.src).toBe("https://example.com/images/other.png");
    expect(properties.naturalSize).toBeUndefined();
  });

  it("never writes a width attribute wider than the box the image sits in", async () => {
    const document = createBlockOverridesOnlyFixture();
    document.img_h3r0!.properties = { ...document.img_h3r0!.properties, width: 2000 } as never;
    const tag = heroImageTag(await renderToHTML(document));
    expect(Number(/\swidth="(\d+)"/.exec(tag)?.[1])).toBeLessThanOrEqual(600);
  });
});
