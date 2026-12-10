import type { ImageBlock } from "@flock/email-sdk";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./usePanelDispatch", () => ({ useEndCoalescing: () => vi.fn() }));

const { ImageShapeField, buildShapeIconPath } = await import("./ImageShapeField");

const SIZING = { cornerRadius: 0, displayWidth: 400 };

function renderShapes(overrides: Partial<ImageBlock["properties"]> = {}) {
  return renderToStaticMarkup(
    <ImageShapeField
      label="Shape"
      properties={{ src: "https://cdn.test/photo.jpg", alt: "", ...overrides }}
      sizing={SIZING}
      onCommit={() => {}}
    />,
  );
}

function buttonFor(markup: string, label: string): string {
  const match = new RegExp(`<button[^>]*aria-label="${label.replace(/[()]/g, "\\$&")}"[^>]*>`).exec(markup);
  return match?.[0] ?? "";
}

function sliderValue(markup: string, label: string): string | undefined {
  const index = markup.indexOf(`aria-label="${label} corner roundness"`);
  return index === -1 ? undefined : /aria-valuetext="(\d+)%"/.exec(markup.slice(index))?.[1];
}

describe("ImageShapeField", () => {
  it("offers every shape as a labelled one-click option", () => {
    const markup = renderShapes();
    for (const label of [
      "Rectangle",
      "Circle",
      "Pill",
      "Arch on top",
      "Arch on bottom",
      "Leaf",
      "Leaf, mirrored",
      "Tab (one round corner)",
      "Drop",
      "Soft corners",
    ]) {
      expect(buttonFor(markup, label), label).not.toBe("");
    }
  });

  it("shows Rectangle as chosen when the image has no shape", () => {
    const markup = renderShapes();
    expect(buttonFor(markup, "Rectangle")).toContain('aria-pressed="true"');
    expect(buttonFor(markup, "Circle")).toContain('aria-pressed="false"');
  });

  it("shows the image's shape as the chosen option", () => {
    const markup = renderShapes({ shape: "arch-top" });
    expect(buttonFor(markup, "Arch on top")).toContain('aria-pressed="true"');
    expect(buttonFor(markup, "Rectangle")).toContain('aria-pressed="false"');
  });

  it("presses no preset and names the shape Custom once its corners are fine-tuned", () => {
    const markup = renderShapes({
      shape: "leaf",
      shapeCorners: { topLeft: 40, topRight: 0, bottomRight: 90, bottomLeft: 0 },
    });
    expect(buttonFor(markup, "Leaf")).toContain('aria-pressed="false"');
    expect(markup).toContain("Custom (from leaf)");
    expect(markup).toContain(">Reset<");
  });

  it("has a slider per corner showing the corners as drawn, rotation applied", () => {
    const markup = renderShapes({ shape: "tab", shapeRotation: 90 });
    expect(sliderValue(markup, "Top left")).toBe("0");
    expect(sliderValue(markup, "Top right")).toBe("100");
    expect(sliderValue(markup, "Bottom right")).toBe("0");
    expect(sliderValue(markup, "Bottom left")).toBe("0");
  });

  it("offers a quarter turn and shows the current rotation", () => {
    const markup = renderShapes({ shape: "leaf", shapeRotation: 270 });
    expect(markup).toContain("Rotate 90°");
    expect(markup).toMatch(/data-slot="shape-rotation"[^>]*>270°/);
  });

  it("disables the turn where it would change nothing", () => {
    for (const shape of [undefined, "circle", "pill", "soft"] as const) {
      const markup = renderShapes({ shape });
      expect(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Rotate 90°/.test(markup), String(shape)).toBe(true);
    }
    const leaf = renderShapes({ shape: "leaf" });
    expect(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Rotate 90°/.test(leaf)).toBe(false);
  });

  it("previews the image cut to the shape with the renderer's own corners", () => {
    const markup = renderShapes({ shape: "leaf" });
    const preview = /<img[^>]*>/.exec(markup.slice(markup.indexOf('data-slot="shape-preview"')))?.[0] ?? "";
    expect(preview).toContain("https://cdn.test/photo.jpg");
    expect(preview).toMatch(/border-radius:\d+px 0px \d+px 0px/);
  });
});

describe("buildShapeIconPath", () => {
  it("scales corners that overrun an edge down together, like CSS", () => {
    const path = buildShapeIconPath({ width: 16, height: 8, corners: [100, 100, 100, 100] });
    expect(path).toContain("A4 4");
    expect(path).not.toContain("A8 8");
  });
});
