import { describe, expect, it } from "vitest";
import type { EmailDocument } from "@flock/email-sdk";
import { getCanFillRow, getIsFillRatioStale, resolveFillRowRatio } from "./image-fill-row";

function documentWithRow(columns: Record<string, string[]>): EmailDocument {
  const document: Record<string, unknown> = {
    root: { id: "root", type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
    sec_aaaa: { id: "sec_aaaa", type: "section", parentId: "root", childrenIds: ["row_aaaa", "img_solo"], properties: {} },
    row_aaaa: { id: "row_aaaa", type: "row", parentId: "sec_aaaa", childrenIds: Object.keys(columns), properties: {} },
    img_solo: { id: "img_solo", type: "image", parentId: "sec_aaaa", childrenIds: [], properties: { src: "https://a.test/x.jpg", alt: "" } },
  };
  for (const [columnId, childIds] of Object.entries(columns)) {
    document[columnId] = { id: columnId, type: "column", parentId: "row_aaaa", childrenIds: childIds, properties: {} };
    for (const childId of childIds) {
      document[childId] = childId.startsWith("img")
        ? { id: childId, type: "image", parentId: columnId, childrenIds: [], properties: { src: "https://a.test/x.jpg", alt: "" } }
        : childId.startsWith("spc")
          ? { id: childId, type: "spacer", parentId: columnId, childrenIds: [], properties: { height: 16 } }
          : {
              id: childId,
              type: "text",
              parentId: columnId,
              childrenIds: [],
              properties: { text: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Copy" }] }] } },
            };
    }
  }
  return document as EmailDocument;
}

describe("getCanFillRow", () => {
  it("offers fill row to an image in a column beside another content column", () => {
    const document = documentWithRow({ col_left: ["txt_left"], col_rght: ["img_rght"] });
    expect(getCanFillRow(document, "img_rght")).toBe(true);
  });

  it("does not offer it outside a row, or when the only neighbours are spacer gutters", () => {
    expect(getCanFillRow(documentWithRow({ col_left: ["txt_left"], col_rght: ["img_rght"] }), "img_solo")).toBe(false);
    expect(getCanFillRow(documentWithRow({ col_gapp: ["spc_gapp"], col_rght: ["img_rght"] }), "img_rght")).toBe(false);
  });
});

describe("resolveFillRowRatio", () => {
  it("grows the image by what its column lacks against the tallest neighbour", () => {
    /*
      A 280x158 landscape in a 200px column beside 420px of copy: the
      image must be 158 + 220 = 378 tall at the same width.
    */
    expect(
      resolveFillRowRatio({ imageWidth: 280, imageHeight: 158, ownColumnHeight: 200, tallestSiblingHeight: 420 }),
    ).toBeCloseTo(280 / 378);
  });

  it("shrinks a fill image that is taller than its neighbours need", () => {
    expect(
      resolveFillRowRatio({ imageWidth: 280, imageHeight: 500, ownColumnHeight: 520, tallestSiblingHeight: 300 }),
    ).toBeCloseTo(280 / 280);
  });

  it("clamps to the schema's bounds so a huge neighbour never asks for a sliver", () => {
    expect(
      resolveFillRowRatio({ imageWidth: 100, imageHeight: 100, ownColumnHeight: 100, tallestSiblingHeight: 5000 }),
    ).toBe(0.25);
  });

  it("measures nothing while the image has no size yet", () => {
    expect(resolveFillRowRatio({ imageWidth: 0, imageHeight: 0, ownColumnHeight: 0, tallestSiblingHeight: 300 })).toBeNull();
  });
});

describe("getIsFillRatioStale", () => {
  it("ignores sub-pixel jitter but catches a real change in the row", () => {
    expect(getIsFillRatioStale(undefined, 0.8)).toBe(true);
    expect(getIsFillRatioStale(0.8, 0.8031)).toBe(false);
    expect(getIsFillRatioStale(0.8, 0.85)).toBe(true);
  });
});
