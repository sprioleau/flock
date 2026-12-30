import { describe, expect, it } from "vitest";
import { getAgentCursorSpot } from "./agent-cursor-spot";

const base = { overlayHeight: 1000, driftStep: 0, isText: false, isSelected: false };

describe("getAgentCursorSpot", () => {
  it("rests on the lower edge, clear of the words", () => {
    const spot = getAgentCursorSpot({ ...base, isText: true, block: { left: 20, top: 100, width: 400, height: 200 } });
    expect(spot.top).toBe(290);
    expect(spot.left).toBeGreaterThan(20);
    expect(spot.left).toBeLessThan(420);
  });

  it("stays inside a tall picture", () => {
    expect(getAgentCursorSpot({ ...base, block: { left: 0, top: 100, width: 400, height: 200 } }).top).toBe(245);
  });

  it("ends above a selected block's toolbar", () => {
    const block = { left: 0, top: 100, width: 400, height: 120 };
    expect(getAgentCursorSpot({ ...base, isSelected: true, block }).top).toBe(177);
  });

  it("comes in from above a selected button, off its label", () => {
    const block = { left: 0, top: 100, width: 400, height: 54 };
    const spot = getAgentCursorSpot({ ...base, isSelected: true, block });
    expect(spot.top).toBe(76);
    expect(spot.left).toBeGreaterThan(getAgentCursorSpot({ ...base, block }).left);
  });

  it("keeps the pill in the frame on the last block", () => {
    expect(getAgentCursorSpot({ ...base, block: { left: 0, top: 960, width: 400, height: 40 } }).top).toBe(945);
  });
});
