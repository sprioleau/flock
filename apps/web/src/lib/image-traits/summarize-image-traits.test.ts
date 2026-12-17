import { describe, expect, it } from "vitest";
import type { ImageTraits } from "./measure-image-traits";
import { extractImageBuildDirections, summarizeImageTraits } from "./summarize-image-traits";

function traits(overrides: Partial<ImageTraits>): ImageTraits {
  return {
    width: 600,
    height: 600,
    colorCount: 3,
    topColorShare: 0.95,
    flatPixelShare: 0.9,
    rendering: "flat-graphic",
    framing: "cut-out-solid",
    backgroundHex: "#f4c6d0",
    subjectHex: "#e3a3b3",
    subjectCount: 1,
    subjectBackgroundRelation: "tonal",
    textRowShare: 0,
    hasLikelyText: false,
    hasLargeType: false,
    typeSide: null,
    ...overrides,
  };
}

function photo(overrides: Partial<ImageTraits> = {}): ImageTraits {
  return traits({
    colorCount: 14,
    topColorShare: 0.4,
    flatPixelShare: 0.3,
    rendering: "photo",
    framing: "full-bleed",
    backgroundHex: null,
    subjectHex: null,
    subjectCount: null,
    subjectBackgroundRelation: null,
    ...overrides,
  });
}

describe("summarizeImageTraits", () => {
  it("turns a flat, tonal, cut-out brand into concrete directions", () => {
    const summary = summarizeImageTraits({
      campaignCount: 3,
      images: [
        traits({ colorCount: 2, hasLikelyText: true, hasLargeType: true }),
        traits({ colorCount: 3, hasLikelyText: true, hasLargeType: true }),
        traits({ colorCount: 4 }),
        traits({ backgroundHex: "#f3c5cf", subjectCount: 2, subjectBackgroundRelation: "contrasting" }),
      ],
    });
    expect(summary).not.toBeNull();
    expect(summary!.directions).toBe(
      "flat 2–4 color fills, no photographic texture; cut-out single subjects on a solid #f4c6d0 background; the subject styled in the background's own color (tonal, e.g. wardrobe matching the backdrop); a clean flat area left for large headline type; no photography",
    );
    expect(summary!.markdown).toContain("## Image Build");
    expect(summary!.markdown).toContain(`Directions: ${summary!.directions}.`);
    expect(summary!.markdown).toContain("- Rendering: flat color fills in 4 of 4 images");
    expect(summary!.markdown).toContain("- Type in the image (heuristic): likely in 2 of 4, large in 2");
  });

  it("does not call a photographic brand flat or cut-out", () => {
    const summary = summarizeImageTraits({ campaignCount: 2, images: [photo(), photo(), photo(), traits({})] });
    expect(summary!.directions).toContain("photography");
    expect(summary!.directions).toContain("full-bleed");
    expect(summary!.directions).not.toContain("flat");
    expect(summary!.directions).not.toContain("cut-out");
    expect(summary!.directions).not.toContain("no photography");
  });

  it("names a smooth-render majority as heuristic, not as a fact", () => {
    const render = traits({ rendering: "smooth-render", colorCount: 12, topColorShare: 0.6, subjectBackgroundRelation: "contrasting" });
    const summary = summarizeImageTraits({ campaignCount: 2, images: [render, render, photo()] });
    expect(summary!.directions).toContain("smooth soft-shaded renders");
    expect(summary!.markdown).toContain("3D vs studio photo is a heuristic");
  });

  it("leaves out plain color fills and says nothing from fewer than two images", () => {
    expect(summarizeImageTraits({ campaignCount: 2, images: [traits({}), traits({ framing: "plain" }), traits({ framing: "plain" })] })).toBeNull();
    expect(summarizeImageTraits({ campaignCount: 2, images: [] })).toBeNull();
  });

  it("states no direction that only one image shows", () => {
    const summary = summarizeImageTraits({
      campaignCount: 2,
      images: [photo({ hasLikelyText: true, hasLargeType: true }), photo(), photo()],
    });
    expect(summary!.directions).not.toContain("type");
  });
});

describe("summarizeImageTraits on wordmarks and heroes", () => {
  it("leaves logos, store badges and banner strips out of the brand's imagery", () => {
    const wordmark = traits({ width: 314, height: 68, rendering: "smooth-render", framing: "full-bleed", hasLikelyText: true, hasLargeType: true });
    const summary = summarizeImageTraits({ images: [wordmark, wordmark, wordmark, photo(), photo()], campaignCount: 3 });
    expect(summary!.measuredCount).toBe(2);
    expect(summary!.directions).not.toContain("headline type");
  });

  it("records a headline set into wide hero art, and on which half", () => {
    const hero = traits({ width: 1200, height: 720, rendering: "smooth-render", framing: "full-bleed", backgroundHex: null, subjectCount: null, subjectBackgroundRelation: null, hasLikelyText: true, hasLargeType: true, typeSide: "left" });
    const summary = summarizeImageTraits({ images: [hero, hero, traits({})], campaignCount: 2 });
    expect(summary!.directions).toContain("hero art with a large headline set into the picture on the left half, the art on the right half");
    expect(summary!.markdown).toContain("- Heroes (wide images): large type set in 2 of 2, on the left half in 2.");
  });

  it("does not claim a type side the heroes do not share", () => {
    const left = traits({ width: 1200, height: 700, framing: "full-bleed", hasLikelyText: true, hasLargeType: true, typeSide: "left" });
    const right = { ...left, typeSide: "right" as const };
    const summary = summarizeImageTraits({ images: [left, right, { ...right, typeSide: "center" as const }], campaignCount: 3 });
    expect(summary!.directions).not.toMatch(/left half|right half/);
  });
});

describe("extractImageBuildDirections", () => {
  it("reads the Directions line of the Image Build section", () => {
    const markdown = "## Overview\n\nWarm.\n\n## Image Build\n\nMeasured.\n\nDirections: flat 2–4 color fills.\n\n- Rendering: x\n\n## Do Not\n\nNo stock.";
    expect(extractImageBuildDirections(markdown)).toBe("flat 2–4 color fills.");
  });

  it("finds nothing when the doc has no Image Build section, or a Directions line elsewhere", () => {
    expect(extractImageBuildDirections("## Overview\n\nDirections: shoot outdoors.")).toBeNull();
    expect(extractImageBuildDirections("")).toBeNull();
  });
});
