import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./usePanelDispatch", () => ({ useEndCoalescing: () => vi.fn() }));

const { ImageShapeField } = await import("./fields");

function renderShapes(value: Parameters<typeof ImageShapeField>[0]["value"]) {
  return renderToStaticMarkup(<ImageShapeField label="Shape" value={value} onCommit={() => {}} />);
}

function buttonFor(markup: string, label: string): string {
  const match = new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`).exec(markup);
  return match?.[0] ?? "";
}

describe("ImageShapeField", () => {
  it("offers every shape as a labelled one-click option", () => {
    const markup = renderShapes(undefined);
    for (const label of ["Rectangle", "Circle", "Pill", "Arch on top", "Arch on bottom"]) {
      expect(buttonFor(markup, label), label).not.toBe("");
    }
  });

  it("shows Rectangle as chosen when the image has no shape", () => {
    const markup = renderShapes(undefined);
    expect(buttonFor(markup, "Rectangle")).toContain('aria-pressed="true"');
    expect(buttonFor(markup, "Circle")).toContain('aria-pressed="false"');
  });

  it("shows the image's shape as the chosen option", () => {
    const markup = renderShapes("arch-top");
    expect(buttonFor(markup, "Arch on top")).toContain('aria-pressed="true"');
    expect(buttonFor(markup, "Rectangle")).toContain('aria-pressed="false"');
  });
});
