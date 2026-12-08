import { describe, expect, it } from "vitest";
import { getClampedOutlineRect, getEmailContentBounds } from "./outline-geometry";

const email = { left: 100, top: 50, right: 700, bottom: 1250 };

describe("agent block outline", () => {
  it("sits a few pixels outside a block that has room around it", () => {
    expect(
      getClampedOutlineRect({
        block: { left: 200, top: 300, right: 500, bottom: 400 },
        bounds: email,
        outset: 4,
      }),
    ).toEqual({ left: 196, top: 296, right: 504, bottom: 404 });
  });

  it("stays inside the email on every side of a full-width block", () => {
    expect(
      getClampedOutlineRect({
        block: { left: 100, top: 50, right: 700, bottom: 200 },
        bounds: email,
        outset: 4,
      }),
    ).toEqual({ left: 100, top: 50, right: 700, bottom: 204 });
  });
});

describe("getEmailContentBounds", () => {
  const root = { left: 100, top: 0, right: 800, bottom: 1000 };

  it("narrows a full-width band to the email's centred content column", () => {
    const bounds = getEmailContentBounds({ root, overlay: root, contentWidth: 600 });
    expect(bounds).toEqual({ left: 150, top: 0, right: 750, bottom: 1000 });
  });

  it("keeps a full-width section's outline inside the content column on all sides", () => {
    const outline = getClampedOutlineRect({
      block: { left: 100, top: 0, right: 800, bottom: 80 },
      bounds: getEmailContentBounds({ root, overlay: root, contentWidth: 600 }),
      outset: 4,
    });
    expect(outline).toEqual({ left: 150, top: 0, right: 750, bottom: 84 });
  });

  it("never reaches past what the overlay shows", () => {
    const bounds = getEmailContentBounds({
      root,
      overlay: { left: 100, top: 0, right: 700, bottom: 1000 },
      contentWidth: 600,
    });
    expect(bounds.right).toBe(700);
  });

  it("falls back to the root when no content width is declared", () => {
    expect(getEmailContentBounds({ root, overlay: root, contentWidth: null })).toEqual(root);
  });
});
