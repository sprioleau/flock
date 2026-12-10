import { describe, expect, it } from "vitest";
import { ROOT_BLOCK_ID } from "../schema/ids";
import { createSampleDocument, type EmailDocument } from "../store/document";
import { getImageAvailableWidth } from "./image-layout";

describe("getImageAvailableWidth", () => {
  it("is the section's content box for a top-level image, less its own side padding", () => {
    const doc = createSampleDocument();
    // 600px email, 24px section padding each side.
    expect(getImageAvailableWidth(doc, "img_g7h8" as never)).toBe(552);
    const padded = { ...doc, img_g7h8: { ...doc.img_g7h8!, properties: { ...doc.img_g7h8!.properties, paddingLeft: 10, paddingRight: 30 } } } as EmailDocument;
    expect(getImageAvailableWidth(padded, "img_g7h8" as never)).toBe(512);
  });

  it("is the column's share, less the gutter, for an image in a row", () => {
    const doc = {
      [ROOT_BLOCK_ID]: { id: ROOT_BLOCK_ID, type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: { contentWidth: 640 } } },
      sec_aaaa: { id: "sec_aaaa", type: "section", parentId: ROOT_BLOCK_ID, childrenIds: ["row_aaaa"], properties: {} },
      row_aaaa: { id: "row_aaaa", type: "row", parentId: "sec_aaaa", childrenIds: ["col_aaaa", "col_bbbb"], properties: {} },
      col_aaaa: { id: "col_aaaa", type: "column", parentId: "row_aaaa", childrenIds: ["txt_aaaa"], properties: { widthPercent: 60 } },
      col_bbbb: { id: "col_bbbb", type: "column", parentId: "row_aaaa", childrenIds: ["img_aaaa"], properties: { widthPercent: 40 } },
      txt_aaaa: { id: "txt_aaaa", type: "text", parentId: "col_aaaa", childrenIds: [], properties: { text: { type: "doc", content: [] } } },
      img_aaaa: { id: "img_aaaa", type: "image", parentId: "col_bbbb", childrenIds: [], properties: { src: "https://a.test/x.jpg", alt: "" } },
    } as EmailDocument;
    // (640 - 48) * 40% = 236.8, less half of the 24px gutter = 224.8.
    expect(getImageAvailableWidth(doc, "img_aaaa" as never)).toBe(224);
  });

  it("is null for anything that is not an image", () => {
    expect(getImageAvailableWidth(createSampleDocument(), "sec_a1b2" as never)).toBeNull();
  });
});
