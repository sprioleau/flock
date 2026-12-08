import { describe, expect, it } from "vitest";
import { getDockSheetInsets } from "./dock-sheet-insets";

/*
  The canvas area in these cases: x 48 to 1160, y 48 to 852 (the studio at
  1440x900 with the left rail, toolbar, right panel and breadcrumb lane).
*/
const AREA = { left: 48, top: 48, right: 1160, bottom: 852 };

describe("where open sheets push the canvas dock", () => {
  it("moves the dock left by the part of the canvas a right sheet covers", () => {
    /*
      History: 420px wide, from under the toolbar to the bottom of the screen.
    */
    const history = { left: 1020, top: 48, right: 1440, bottom: 900 };
    expect(getDockSheetInsets({ areaRect: AREA, sheetRects: [history] })).toEqual({
      leftPx: 0,
      rightPx: 140,
      bottomPx: 0,
    });
  });

  it("moves the dock right for a left sheet", () => {
    const replay = { left: 0, top: 48, right: 440, bottom: 900 };
    expect(getDockSheetInsets({ areaRect: AREA, sheetRects: [replay] })).toEqual({
      leftPx: 392,
      rightPx: 0,
      bottomPx: 0,
    });
  });

  it("lifts the dock above a full-width bottom sheet", () => {
    const opInspector = { left: 0, top: 580, right: 1440, bottom: 900 };
    expect(getDockSheetInsets({ areaRect: AREA, sheetRects: [opInspector] })).toEqual({
      leftPx: 0,
      rightPx: 0,
      bottomPx: 272,
    });
  });

  it("combines a bottom sheet with a side sheet", () => {
    const history = { left: 1020, top: 48, right: 1440, bottom: 900 };
    const opInspector = { left: 0, top: 580, right: 1440, bottom: 900 };
    expect(
      getDockSheetInsets({ areaRect: AREA, sheetRects: [history, opInspector] }),
    ).toEqual({ leftPx: 0, rightPx: 140, bottomPx: 272 });
  });

  it("ignores a sheet that sits beside the canvas without covering it", () => {
    const besideTheCanvas = { left: 1160, top: 48, right: 1440, bottom: 900 };
    expect(getDockSheetInsets({ areaRect: AREA, sheetRects: [besideTheCanvas] })).toEqual({
      leftPx: 0,
      rightPx: 0,
      bottomPx: 0,
    });
  });
});
