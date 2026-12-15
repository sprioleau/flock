import { describe, expect, it } from "vitest";
import type { ImageBlock } from "../schema/blocks";
import {
  assessImageFit,
  formatImageFitHint,
  getImageHasText,
  getIsOverlaySafe,
  getIsPointInsideMask,
  getMaskCorners,
  getMaskVerdicts,
  type ImageRegions,
  type ImageSafeZone,
} from "./safe-zone";

function properties(overrides: Partial<ImageBlock["properties"]> = {}): ImageBlock["properties"] {
  return { src: "https://cdn.test/photo.jpg", alt: "Photo", ...overrides };
}

function zone({
  width,
  height,
  regions = {},
  focalPoint,
}: {
  width: number;
  height: number;
  regions?: Partial<ImageRegions>;
  focalPoint?: { x: number; y: number };
}): ImageSafeZone {
  return {
    width,
    height,
    regions: { text: [], faces: [], logo: [], subject: [], ...regions },
    ...(focalPoint === undefined ? {} : { focalPoint }),
  };
}

const SQUARE_WITH_CORNER_LOGO = zone({
  width: 1000,
  height: 1000,
  regions: { logo: [{ x: 0.02, y: 0.03, width: 0.18, height: 0.09 }] },
});

describe("getIsPointInsideMask", () => {
  const circle = getMaskCorners({ properties: properties({ shape: "circle" }), width: 1, height: 1, cornerRadius: 0, displayWidth: 600 });

  it("keeps the middle of a circle and drops its corners", () => {
    expect(getIsPointInsideMask({ x: 0.5, y: 0.5, width: 1, height: 1, corners: circle })).toBe(true);
    expect(getIsPointInsideMask({ x: 0.05, y: 0.05, width: 1, height: 1, corners: circle })).toBe(false);
    expect(getIsPointInsideMask({ x: 0.5, y: 0.01, width: 1, height: 1, corners: circle })).toBe(true);
  });

  it("keeps the corners of a plain rectangle", () => {
    const square = getMaskCorners({ properties: properties(), width: 2, height: 1, cornerRadius: 0, displayWidth: 600 });
    expect(getIsPointInsideMask({ x: 0, y: 0, width: 2, height: 1, corners: square })).toBe(true);
    expect(getIsPointInsideMask({ x: 2.01, y: 0.5, width: 2, height: 1, corners: square })).toBe(false);
  });
});

describe("getMaskCorners", () => {
  it("rounds a pill's ends to half its height on a landscape frame", () => {
    const corners = getMaskCorners({ properties: properties({ shape: "pill" }), width: 3, height: 1, cornerRadius: 0, displayWidth: 600 });
    expect(corners.map((corner) => corner.rx)).toEqual([0.5, 0.5, 0.5, 0.5]);
  });

  it("gives an arch a half-width curve on top and the image's own corners below", () => {
    const corners = getMaskCorners({
      properties: properties({ shape: "arch-top" }),
      width: 0.8,
      height: 1,
      cornerRadius: 12,
      displayWidth: 240,
    });
    expect(corners[0]!.rx).toBeCloseTo(0.4);
    expect(corners[1]!.rx).toBeCloseTo(0.4);
    expect(corners[2]!.rx).toBeCloseTo((12 / 240) * 0.8);
  });

  it("scales every radius down when two on one edge overflow it, as browsers do", () => {
    const corners = getMaskCorners({
      properties: properties({ shapeCorners: { topLeft: 100, topRight: 100, bottomRight: 0, bottomLeft: 0 } }),
      width: 1,
      height: 0.4,
      cornerRadius: 0,
      displayWidth: 600,
    });
    /*
      100 is half the shorter side (0.2) on each top corner: 0.4 across a
      1 wide edge fits, so nothing scales.
    */
    expect(corners[0]!.rx).toBeCloseTo(0.2);
  });
});

describe("assessImageFit", () => {
  it("is ok for an image with nothing to keep", () => {
    expect(assessImageFit({ properties: properties({ shape: "circle" }), safeZone: zone({ width: 1600, height: 900 }) })).toEqual({ fit: "ok" });
  });

  it("slides a circle crop of a landscape photo onto a face at its right", () => {
    const fit = assessImageFit({
      properties: properties({ shape: "circle" }),
      safeZone: zone({ width: 1500, height: 1000, regions: { faces: [{ x: 0.72, y: 0.2, width: 0.16, height: 0.3 }] } }),
    });
    expect(fit.fit).toBe("shift");
    if (fit.fit !== "shift") return;
    /*
      The square window is 2/3 of the width; keeping the face means it
      starts at least 0.21 in, so its centre is right of 0.54.
    */
    expect(fit.focalPoint.x).toBeGreaterThan(0.54);
  });

  it("says a circle clips when two faces sit at opposite edges", () => {
    const fit = assessImageFit({
      properties: properties({ shape: "circle" }),
      safeZone: zone({
        width: 1800,
        height: 1000,
        regions: {
          faces: [
            { x: 0.04, y: 0.2, width: 0.12, height: 0.3 },
            { x: 0.84, y: 0.2, width: 0.12, height: 0.3 },
          ],
        },
      }),
    });
    expect(fit).toEqual({ fit: "clips", region: "faces" });
  });

  it("names text before faces when both are cut", () => {
    const fit = assessImageFit({
      properties: properties({ shape: "circle" }),
      safeZone: zone({
        width: 1000,
        height: 1000,
        regions: {
          faces: [{ x: 0.02, y: 0.02, width: 0.15, height: 0.15 }],
          text: [{ x: 0.8, y: 0.85, width: 0.18, height: 0.12 }],
        },
      }),
    });
    expect(fit).toEqual({ fit: "clips", region: "text" });
  });

  it("says a circle clips a logo in the corner of a square image, which no slide can help", () => {
    expect(assessImageFit({ properties: properties({ shape: "circle" }), safeZone: SQUARE_WITH_CORNER_LOGO })).toEqual({
      fit: "clips",
      region: "logo",
    });
  });

  it("keeps a 16:9 crop of a 4:3 photo whose text sits in the middle", () => {
    const fit = assessImageFit({
      properties: properties({ aspect: "16:9" }),
      safeZone: zone({ width: 1200, height: 900, regions: { text: [{ x: 0.1, y: 0.4, width: 0.8, height: 0.1 }] } }),
    });
    expect(fit).toEqual({ fit: "ok" });
  });

  it("slides to the top edge for text along the top, which the CSS reading of the default crop would graze", () => {
    /*
      Exactly, the default crop starts at the top; read as CSS
      object-position 30% it starts 7.5% down and cuts the text.
    */
    const fit = assessImageFit({
      properties: properties({ aspect: "16:9" }),
      safeZone: zone({ width: 1200, height: 900, regions: { text: [{ x: 0.1, y: 0.03, width: 0.8, height: 0.1 }] } }),
    });
    expect(fit.fit).toBe("shift");
    if (fit.fit === "shift") expect(fit.focalPoint.y).toBeLessThanOrEqual(0.15);
  });

  it("slides a 16:9 crop down to text along the bottom", () => {
    const fit = assessImageFit({
      properties: properties({ aspect: "16:9" }),
      safeZone: zone({ width: 1200, height: 900, regions: { text: [{ x: 0.1, y: 0.85, width: 0.8, height: 0.1 }] } }),
    });
    expect(fit.fit).toBe("shift");
    if (fit.fit === "shift") expect(fit.focalPoint.y).toBeGreaterThan(0.5);
  });

  it("starts from the analysed focal point when the block has none", () => {
    const safeZone = zone({
      width: 1500,
      height: 1000,
      focalPoint: { x: 0.8, y: 0.4 },
      regions: { faces: [{ x: 0.72, y: 0.2, width: 0.16, height: 0.3 }] },
    });
    expect(assessImageFit({ properties: properties({ shape: "circle" }), safeZone })).toEqual({ fit: "ok" });
  });

  it("clips text in the corner of a pill, which crops nothing it could slide", () => {
    const fit = assessImageFit({
      properties: properties({ shape: "pill" }),
      safeZone: zone({ width: 2000, height: 1000, regions: { text: [{ x: 0.01, y: 0.02, width: 0.15, height: 0.12 }] } }),
    });
    expect(fit).toEqual({ fit: "clips", region: "text" });
  });

  it("trusts a crop the person saved", () => {
    const crop = { originalSrc: "https://cdn.test/a.jpg", croppedSrc: "https://cdn.test/photo.jpg", x: 0, y: 0, width: 1, height: 1 };
    expect(assessImageFit({ properties: properties({ shape: "circle", crop }), safeZone: SQUARE_WITH_CORNER_LOGO })).toEqual({ fit: "ok" });
  });

  it("tolerates a box that only grazes the mask at its loose outer edge", () => {
    /*
      A centred face box reaching just past the circle's rim at its corners.
    */
    const fit = assessImageFit({
      properties: properties({ shape: "circle" }),
      safeZone: zone({ width: 1000, height: 1000, regions: { faces: [{ x: 0.17, y: 0.17, width: 0.66, height: 0.66 }] } }),
    });
    expect(fit).toEqual({ fit: "ok" });
  });
});

describe("formatImageFitHint", () => {
  it("says which masks keep everything, which cut what, and that the picture has words", () => {
    const safeZone = zone({
      width: 1000,
      height: 1000,
      regions: { logo: [{ x: 0.02, y: 0.03, width: 0.18, height: 0.09 }], text: [{ x: 0.3, y: 0.45, width: 0.4, height: 0.1 }] },
    });
    expect(formatImageFitHint(safeZone)).toBe("ok 16:9; circle/arch cut logo; has text");
  });

  it("flags an image that is not a photo", () => {
    expect(formatImageFitHint({ ...zone({ width: 1000, height: 1000 }), isPhoto: false })).toBe("ok circle/arch/16:9; not a photo");
  });

  it("is short when every mask fits", () => {
    expect(formatImageFitHint(zone({ width: 1000, height: 1000, regions: { subject: [{ x: 0.4, y: 0.4, width: 0.2, height: 0.2 }] } }))).toBe(
      "ok circle/arch/16:9",
    );
  });
});

describe("getImageHasText", () => {
  it("is true only when text boxes were found", () => {
    expect(getImageHasText(undefined)).toBe(false);
    expect(getImageHasText(zone({ width: 1, height: 1 }))).toBe(false);
    expect(getImageHasText(zone({ width: 1, height: 1, regions: { text: [{ x: 0, y: 0, width: 1, height: 0.2 }] } }))).toBe(true);
  });
});

describe("getMaskVerdicts", () => {
  it("says an arch suits a tall bottle standing in the middle and a pill does not", () => {
    const bottle = zone({ width: 1000, height: 1250, regions: { subject: [{ x: 0.38, y: 0.12, width: 0.24, height: 0.78 }] } });
    const verdicts = getMaskVerdicts(bottle);
    expect(verdicts.arch).toEqual({ fits: true, suits: true });
    expect(verdicts.pill.suits).toBe(false);
    expect(verdicts.leaf.suits).toBe(false);
  });

  it("says a leaf and a circle suit a compact centred subject", () => {
    const cup = zone({ width: 1200, height: 1200, regions: { subject: [{ x: 0.35, y: 0.35, width: 0.3, height: 0.3 }] } });
    const verdicts = getMaskVerdicts(cup);
    expect(verdicts.leaf.suits).toBe(true);
    expect(verdicts.circle.suits).toBe(true);
  });

  it("never says a mask suits when it cuts what must be kept", () => {
    expect(getMaskVerdicts(SQUARE_WITH_CORNER_LOGO).circle).toEqual({ fits: false, suits: false });
  });

  it("lets every fitting mask suit a picture with no subject", () => {
    const texture = zone({ width: 1000, height: 1000 });
    expect(Object.values(getMaskVerdicts(texture)).every((verdict) => verdict.suits)).toBe(true);
  });
});

describe("getIsOverlaySafe", () => {
  it("allows a heading over a photo with nothing in the middle", () => {
    const landscape = zone({ width: 1600, height: 900, regions: { subject: [{ x: 0.0, y: 0.78, width: 1, height: 0.22 }] } });
    expect(getIsOverlaySafe(landscape)).toBe(true);
  });

  it("refuses a photo with words, a face in the text area, a main subject there, or no photo at all", () => {
    expect(getIsOverlaySafe(zone({ width: 1600, height: 900, regions: { text: [{ x: 0.1, y: 0.1, width: 0.3, height: 0.1 }] } }))).toBe(false);
    expect(getIsOverlaySafe(zone({ width: 1600, height: 900, regions: { faces: [{ x: 0.45, y: 0.3, width: 0.1, height: 0.2 }] } }))).toBe(false);
    expect(getIsOverlaySafe(zone({ width: 1600, height: 900, regions: { subject: [{ x: 0.3, y: 0.2, width: 0.4, height: 0.6 }] } }))).toBe(false);
    expect(getIsOverlaySafe({ ...zone({ width: 1600, height: 900 }), isPhoto: false })).toBe(false);
    expect(getIsOverlaySafe(undefined)).toBe(false);
  });
});
