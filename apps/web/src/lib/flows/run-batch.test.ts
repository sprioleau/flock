import { describe, expect, it } from "vitest";
import { joinRunLabels, mapSettledWithLimit } from "./run-batch";

describe("mapSettledWithLimit", () => {
  it("keeps input order, never runs more than the limit at once and keeps results past a failure", async () => {
    let inFlight = 0;
    let peak = 0;
    const results = await mapSettledWithLimit({
      items: [30, 5, 20, 1, 10],
      limit: 2,
      work: async (delay, index) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, delay));
        inFlight -= 1;
        if (index === 2) {
          throw new Error("boom");
        }
        return delay * 10;
      },
    });
    expect(peak).toBe(2);
    expect(results.map((result) => (result.isOk ? result.value : "failed"))).toEqual([300, 50, "failed", 10, 100]);
  });
});

describe("joinRunLabels", () => {
  it("joins what made a run and says nothing when nothing fanned out", () => {
    expect(joinRunLabels(["café", "Rooftop"])).toBe("café · Rooftop");
    expect(joinRunLabels([])).toBeUndefined();
  });
});
