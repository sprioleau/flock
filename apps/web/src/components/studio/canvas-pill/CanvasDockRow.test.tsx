import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CanvasDockRow } from "./CanvasDockRow";

/*
  The dock's promise is that its two corners can never overlap and that the
  review offer sits directly above the zoom pill. Both follow from the
  arrangement: one row holding a left and a right group, the offer leading
  the right group. Rendered to markup because the suite has no DOM.
*/
function renderDock({ hasOffer }: { hasOffer: boolean }) {
  const markup = renderToStaticMarkup(
    <CanvasDockRow
      insets={{ leftPx: 0, rightPx: 140, bottomPx: 0 }}
      leading={<button type="button">Save your work</button>}
      above={hasOffer ? <div role="dialog" aria-label="Agent review" /> : undefined}
      trailing={<button type="button">Zoom in</button>}
    />,
  );
  return markup;
}

describe("the canvas dock layout", () => {
  it("puts both corners in one row, left group first", () => {
    const markup = renderDock({ hasOffer: false });
    const rowStart = markup.indexOf('data-testid="canvas-corner-dock"');
    const leading = markup.indexOf('data-testid="canvas-dock-leading"');
    const trailing = markup.indexOf('data-testid="canvas-dock-trailing"');
    expect(rowStart).toBeGreaterThanOrEqual(0);
    expect(leading).toBeGreaterThan(rowStart);
    expect(trailing).toBeGreaterThan(leading);
    expect(markup.indexOf("Save your work")).toBeLessThan(trailing);
    expect(markup.indexOf("Zoom in")).toBeGreaterThan(trailing);
  });

  it("stacks the review offer above the zoom controls in the right group", () => {
    const markup = renderDock({ hasOffer: true });
    const trailing = markup.indexOf('data-testid="canvas-dock-trailing"');
    const offer = markup.indexOf('aria-label="Agent review"');
    expect(offer).toBeGreaterThan(trailing);
    expect(offer).toBeLessThan(markup.indexOf("Zoom in"));
  });

  it("insets the row by what an open sheet covers", () => {
    const markup = renderDock({ hasOffer: false });
    expect(markup).toContain("right:156px");
    expect(markup).toContain("left:16px");
  });
});
