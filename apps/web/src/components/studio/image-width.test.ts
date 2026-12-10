import { createEmptyDocument, getImageAvailableWidth, resolveScaffoldSectionOperation, applyOperation, type EmailDocument } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { getImageWidthForPercent, getImageWidthSliderState } from "./image-width";

function splitHeroDocument(): { doc: EmailDocument; imageId: string } {
  const empty = createEmptyDocument();
  const resolved = resolveScaffoldSectionOperation({
    doc: empty,
    input: { name: "scaffoldSection", templateId: "hero-split", params: {} } as never,
  });
  if (!resolved.isOk) throw new Error("scaffold failed");
  const applied = applyOperation(empty, resolved.op);
  if (!applied.isOk) throw new Error("apply failed");
  const image = Object.values(applied.doc).find((block) => block.type === "image")!;
  return { doc: applied.doc, imageId: image.id };
}

/*
  The owner's runner photo: the slider said 600px, but the image sat in a
  ~240px column and nothing moved until about 40%.
*/
describe("image width slider", () => {
  it("measures 100% against the column the image sits in, not the 600px email", () => {
    const { doc, imageId } = splitHeroDocument();
    // 600 - 2 * 24 section padding = 552; 45% = 248.4; less the 12px gutter.
    expect(getImageAvailableWidth(doc, imageId as never)).toBe(236);
  });

  it("reads an image stored wider than its column as 100% at the width it really renders", () => {
    expect(getImageWidthSliderState({ width: 600, availableWidth: 236 })).toEqual({
      valuePercent: 100,
      renderedWidth: 236,
      availableWidth: 236,
    });
  });

  it("changes the rendered width at every step below 100%", () => {
    const widths = [100, 99, 90, 75, 50, 40, 10].map((percent) => getImageWidthForPercent({ percent, availableWidth: 236 }));
    expect(widths).toEqual([236, 234, 212, 177, 118, 94, 24]);
    for (const width of widths.slice(1)) {
      expect(getImageWidthSliderState({ width, availableWidth: 236 }).renderedWidth).toBe(width);
    }
  });

  it("round-trips a slider position through the stored pixels", () => {
    for (const percent of [10, 33, 50, 67, 100]) {
      const width = getImageWidthForPercent({ percent, availableWidth: 236 });
      expect(getImageWidthSliderState({ width, availableWidth: 236 }).valuePercent).toBe(percent);
    }
  });

  it("leaves a natural-size image unset", () => {
    expect(getImageWidthSliderState({ width: undefined, availableWidth: 552 }).valuePercent).toBeUndefined();
  });
});
