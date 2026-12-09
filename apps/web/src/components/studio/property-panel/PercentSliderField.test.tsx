import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./usePanelDispatch", () => ({ useEndCoalescing: () => vi.fn() }));

const { PercentSliderField } = await import("./fields");

function renderWidthField(valuePercent: number | undefined) {
  return renderToStaticMarkup(
    <PercentSliderField
      label="Width"
      valuePercent={valuePercent}
      min={5}
      max={100}
      step={1}
      detailText="360px"
      clearedLabel="natural"
      onClear={() => {}}
      onCommit={() => {}}
    />,
  );
}

describe("PercentSliderField", () => {
  it("shows the percent and the pixels below the slider, not beside it", () => {
    const markup = renderWidthField(60);
    const sliderIndex = markup.indexOf('data-slot="slider"');
    const readoutIndex = markup.indexOf('data-slot="slider-readout"');

    expect(sliderIndex).toBeGreaterThan(-1);
    expect(readoutIndex).toBeGreaterThan(sliderIndex);
    expect(markup.slice(readoutIndex)).toContain("60%");
    expect(markup.slice(readoutIndex)).toContain("360px");
  });

  it("offers a labelled reset only while a width is set", () => {
    expect(renderWidthField(60)).toContain('aria-label="Reset width"');

    const clearedMarkup = renderWidthField(undefined);
    expect(clearedMarkup).not.toContain('aria-label="Reset width"');
    expect(clearedMarkup).toContain("natural");
    expect(clearedMarkup).not.toContain("360px");
  });
});
