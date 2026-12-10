import { describe, expect, it } from "vitest";
import { planToolbarLayout } from "./toolbar-layout";

/*
  The toolbar never clips: as it narrows, controls step down and fold into
  More in a fixed order. These widths are the real toolbar widths measured
  in the studio (1440 with chat open is 800, 1280 with chat open is 640,
  1024 with chat closed is 696, 1024 with chat open is 384).
*/
describe("planToolbarLayout", () => {
  it("keeps everything on the toolbar when there is room", () => {
    const layout = planToolbarLayout(1112);
    expect(layout.foldedItems).toEqual([]);
    expect(layout.isBrandSuffixShown).toBe(true);
    expect(layout.isBrandLabelShown).toBe(true);
    expect(layout.isCompact).toBe(false);
  });

  it("lays out as wide before the toolbar has been measured", () => {
    expect(planToolbarLayout(null).foldedItems).toEqual([]);
  });

  it("drops the theme name before folding anything at 1440 with chat open", () => {
    const layout = planToolbarLayout(800);
    expect(layout.isBrandSuffixShown).toBe(false);
    expect(layout.foldedItems).toEqual([]);
  });

  it("folds History first, then the people here, then Brand", () => {
    expect(planToolbarLayout(700).foldedItems).toEqual(["history"]);
    expect(planToolbarLayout(640).foldedItems).toEqual(["history", "presence"]);
    expect(planToolbarLayout(560).foldedItems).toEqual(["brand", "history", "presence"]);
  });

  it("goes compact only at the narrowest width, and never folds the Agents button", () => {
    const layout = planToolbarLayout(384);
    expect(layout.isCompact).toBe(true);
    expect(layout.foldedItems).toEqual(["brand", "history", "presence"]);
    expect(layout.foldedItems).not.toContain("agents");
    expect(planToolbarLayout(560).isCompact).toBe(false);
  });

  it("drops the Agents word only when the toolbar turns compact", () => {
    expect(planToolbarLayout(1112).isAgentsLabelShown).toBe(true);
    expect(planToolbarLayout(560).isAgentsLabelShown).toBe(true);
    expect(planToolbarLayout(384).isAgentsLabelShown).toBe(false);
    expect(planToolbarLayout(null).isAgentsLabelShown).toBe(true);
  });

  it("shows fewer whole avatars as the toolbar narrows, never fewer than two", () => {
    expect(planToolbarLayout(1112).maxVisibleAvatars).toBe(5);
    expect(planToolbarLayout(800).maxVisibleAvatars).toBe(4);
    expect(planToolbarLayout(696).maxVisibleAvatars).toBe(2);
    expect(planToolbarLayout(200).maxVisibleAvatars).toBe(2);
  });

  it("never brings a control back as the toolbar gets narrower", () => {
    let previous = planToolbarLayout(1600);
    for (let width = 1600; width >= 200; width -= 4) {
      const layout = planToolbarLayout(width);
      for (const item of previous.foldedItems) {
        expect(layout.foldedItems).toContain(item);
      }
      expect(layout.maxVisibleAvatars).toBeLessThanOrEqual(previous.maxVisibleAvatars);
      previous = layout;
    }
  });
});
