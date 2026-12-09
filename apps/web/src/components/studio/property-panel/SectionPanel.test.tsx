import { DEFAULT_GLOBAL_STYLES, type SectionBlock } from "@flock/email-sdk";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./usePanelDispatch", () => ({
  useCommitBlockProperties: () => vi.fn(),
  useEndCoalescing: () => vi.fn(),
  useResolvedGlobals: () => DEFAULT_GLOBAL_STYLES,
}));
vi.mock("./BrandSocialFillRow", () => ({ BrandSocialFillRow: () => null }));

const { SectionPanel } = await import("./block-panels");

function renderSectionPanel(properties: SectionBlock["properties"]) {
  const block: SectionBlock = { id: "sec_a1b2", type: "section", parentId: "root", childrenIds: [], properties };
  return renderToStaticMarkup(<SectionPanel block={block} />);
}

describe("SectionPanel overlay", () => {
  it("hides the overlay controls while the section has no background image", () => {
    const markup = renderSectionPanel({});
    expect(markup).not.toContain(">Overlay color</label>");
    expect(markup).not.toContain('aria-label="Overlay opacity"');
  });

  it("offers overlay color and opacity once a background image is set", () => {
    const markup = renderSectionPanel({ backgroundImageUrl: "https://cdn.example.test/hero.jpg" });
    expect(markup).toContain(">Overlay color</label>");
    expect(markup).toContain('aria-label="Overlay opacity"');
  });

  it("shows the overlay's current strength as a percent", () => {
    const markup = renderSectionPanel({
      backgroundImageUrl: "https://cdn.example.test/hero.jpg",
      backgroundOverlay: { color: "#000000", opacity: 0.45 },
    });
    expect(markup).toContain("45%");
    expect(markup).toContain('aria-label="Reset overlay opacity"');
  });
});
