import { describe, expect, it } from "vitest";
import {
  buildColorRamp,
  FLOCK_GRADIENT,
  getAgentGradient,
  getOutlineLength,
  getOutlinePoint,
  getOutlineSegments,
  type OutlineBox,
} from "./turning-gradient";

const WIDE: OutlineBox = { x: 10, y: 20, width: 400, height: 60, radius: 8 };

describe("turning gradient", () => {
  it("moves one screen px for each px along the outline, corners included", () => {
    const length = getOutlineLength(WIDE);
    for (let distance = 0; distance < length; distance += 1) {
      const from = getOutlinePoint(WIDE, distance);
      const to = getOutlinePoint(WIDE, distance + 1);
      const step = Math.hypot(to.x - from.x, to.y - from.y);
      expect(step).toBeGreaterThan(0.95);
      expect(step).toBeLessThanOrEqual(1.0001);
    }
  });

  it("closes the outline without a gap", () => {
    const segments = getOutlineSegments(WIDE, 0.3);
    const first = segments[0];
    const last = segments[segments.length - 1];
    expect(last.toX).toBeCloseTo(first.fromX);
    expect(last.toY).toBeCloseTo(first.fromY);
  });

  it("puts two end points opposite each other, one at each end of the gradient", () => {
    const segments = getOutlineSegments(WIDE, 0.25);
    const half = segments.length / 2;
    const peaks = segments.flatMap((segment, index) => (segment.glow > 0.99 ? [{ index, hue: segment.hue }] : []));
    const starts = peaks.filter((peak) => peak.hue === 0);
    const ends = peaks.filter((peak) => peak.hue === 1);
    expect(starts.length).toBeGreaterThan(0);
    expect(starts.length + ends.length).toBe(peaks.length);
    expect(ends[0].index - starts[0].index).toBeCloseTo(half, -1);
  });

  it("handles a block smaller than its corners", () => {
    for (const box of [
      { ...WIDE, width: 6, height: 4 },
      { ...WIDE, width: 0, height: 0 },
    ]) {
      const points = getOutlineSegments(box, 0.1).flatMap((segment) => [segment.fromX, segment.toY]);
      expect(points.every(Number.isFinite)).toBe(true);
    }
  });

  it("starts and ends on the gradient's own colors", () => {
    const ramp = buildColorRamp(["#000000", "#ff0000"]);
    expect(ramp[0]).toBe("rgb(0, 0, 0)");
    expect(ramp[ramp.length - 1]).toBe("rgb(255, 0, 0)");
  });

  it("keeps another agent's own color, and falls back to Flock's when it can't be read", () => {
    expect(getAgentGradient("#0d9488")[0]).toBe("rgb(13, 148, 136)");
    expect(getAgentGradient("var(--nope)")).toEqual([...FLOCK_GRADIENT]);
    expect(buildColorRamp(["nope"])).toEqual(buildColorRamp(FLOCK_GRADIENT));
  });
});
