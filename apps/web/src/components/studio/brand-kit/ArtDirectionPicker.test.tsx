import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { formatArtDirectionSection } from "@/lib/product-shot/art-direction-doc";
import { SAMPLE_SCREENSHOT_URL } from "@/lib/product-shot/sample-screenshot";

vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }));

const { ArtDirectionPicker, getArtDirectionSamples } = await import("./ArtDirectionPicker");

const COLORS = [
  { id: "c1", hex: "#6d5efc", name: "Violet", category: "primary" as const, orderIndex: 0, origin: "scraped" as const },
];

describe("getArtDirectionSamples", () => {
  it("previews on the brand's own https images, else on the built-in sample", () => {
    expect(
      getArtDirectionSamples([
        { url: "https://cdn.example/hero.png", width: 1600, height: 900 },
        { url: "http://insecure.example/x.png" },
      ]),
    ).toEqual([{ url: "https://cdn.example/hero.png", width: 1600, height: 900 }]);
    expect(getArtDirectionSamples(undefined)[0]!.url).toBe(SAMPLE_SCREENSHOT_URL);
  });
});

describe("ArtDirectionPicker", () => {
  it("shows every style with a live preview and marks the one recorded in the doc", () => {
    const html = renderToStaticMarkup(
      <ArtDirectionPicker
        sessionId="s1"
        imageStyleDoc={{ markdown: `## Overview\n\nBright.\n\n${formatArtDirectionSection("bold-block")}`, origin: "user" }}
        colors={COLORS}
        sourceImages={[{ url: "https://cdn.example/hero.png", width: 1600, height: 900 }]}
      />,
    );
    for (const id of ["gradient-glow", "bold-block", "tilted-float", "soft-mesh"]) {
      expect(html).toContain(`data-testid="art-direction-option-${id}"`);
      expect(html).toContain(`data-testid="product-shot-preview-${id}"`);
    }
    expect(html).toContain("Chosen");
    expect(html).not.toContain('data-testid="art-direction-choose-bold-block"');
    expect(html).toContain('data-testid="art-direction-choose-soft-mesh"');
    /*
      Known source size: the preview SVG renders on the server already.
    */
    expect(html).toContain("https://cdn.example/hero.png");
    expect(html).toContain("<svg");
  });

  it("marks the default style when the doc has no art direction yet", () => {
    const html = renderToStaticMarkup(
      <ArtDirectionPicker sessionId="s1" imageStyleDoc={undefined} colors={[]} sourceImages={undefined} />,
    );
    expect(html).toContain("Default");
    expect(html).toContain('data-testid="art-direction-choose-gradient-glow"');
  });
});
