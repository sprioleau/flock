import { describe, expect, it } from "vitest";
import { getBrandImageArcPlacements } from "./brand-image-arc";

describe("getBrandImageArcPlacements", () => {
  it("centers a single image upright", () => {
    expect(getBrandImageArcPlacements(1)).toEqual([
      expect.objectContaining({ offsetXPx: 0, rotateDeg: 0 }),
    ]);
  });

  it("fans three images around an upright middle one", () => {
    const [left, middle, right] = getBrandImageArcPlacements(3);

    expect(middle).toMatchObject({ offsetXPx: 0, rotateDeg: 0 });
    expect(left.offsetXPx).toBeLessThan(0);
    expect(left.rotateDeg).toBeLessThan(0);
    expect(right.offsetXPx).toBe(-left.offsetXPx);
    expect(right.rotateDeg).toBe(-left.rotateDeg);
    expect(middle.zIndex).toBeGreaterThan(left.zIndex);
  });

  it("centers two images as a mirrored pair, each tilted outward", () => {
    const [left, right] = getBrandImageArcPlacements(2);

    expect(left.offsetXPx).toBeLessThan(0);
    expect(left.rotateDeg).toBeLessThan(0);
    expect(right.offsetXPx).toBe(-left.offsetXPx);
    expect(right.rotateDeg).toBe(-left.rotateDeg);
  });

  it("keeps every count from one to five balanced around the center", () => {
    for (let count = 1; count <= 5; count += 1) {
      const placements = getBrandImageArcPlacements(count);
      const totalOffset = placements.reduce((sum, placement) => sum + placement.offsetXPx, 0);
      const totalRotation = placements.reduce((sum, placement) => sum + placement.rotateDeg, 0);

      expect(placements).toHaveLength(count);
      expect(totalOffset).toBe(0);
      expect(totalRotation).toBe(0);
    }
  });

  it("tilts the outermost images of a fuller arc the most and spreads them further on hover", () => {
    const placements = getBrandImageArcPlacements(5);
    const outer = placements[4];

    expect(outer.rotateDeg).toBe(12);
    expect(outer.hoverOffsetXPx).toBeGreaterThan(outer.offsetXPx);
    expect(outer.hoverRotateDeg).toBeGreaterThan(outer.rotateDeg);
  });
});
