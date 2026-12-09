import { describe, expect, it } from "vitest";
import { renameCanvasInList } from "./DashboardShell";

const canvases = [
  { canvasId: "canvas-a", title: "Draft 1", isTitleDerived: true, draftCount: 1 },
  { canvasId: "canvas-b", title: "Launch", isTitleDerived: false, draftCount: 2 },
];

describe("renameCanvasInList", () => {
  it("gives only the renamed email its new, no longer derived, title", () => {
    const updated = renameCanvasInList(canvases, { canvasId: "canvas-a", title: "Spring sale" });

    expect(updated[0]).toEqual({
      canvasId: "canvas-a",
      title: "Spring sale",
      isTitleDerived: false,
      draftCount: 1,
    });
    expect(updated[1]).toBe(canvases[1]);
  });
});
