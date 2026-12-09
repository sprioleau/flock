import { DEFAULT_GLOBAL_STYLES, type SectionBlock } from "@flock/email-sdk";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./usePanelDispatch", () => ({
  useCommitBlockProperties: () => vi.fn(),
  useEndCoalescing: () => vi.fn(),
  useResolvedGlobals: () => DEFAULT_GLOBAL_STYLES,
}));
vi.mock("./BrandSocialFillRow", () => ({ BrandSocialFillRow: () => null }));

const { SectionPanel, surfaceChangeProperties } = await import("./block-panels");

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

/*
  The toggle button whose visible label is `label`, inside the group labelled `group`.
*/
function optionIn({ markup, group, label }: { markup: string; group: string; label: string }): string {
  const groupStart = markup.indexOf(`aria-label="${group}"`);
  expect(groupStart, `${group} group`).toBeGreaterThan(-1);
  const match = new RegExp(`<button[^>]*>${label}</button>`).exec(markup.slice(groupStart));
  return match?.[0] ?? "";
}

describe("SectionPanel surface and spacing", () => {
  it("offers the theme surface roles, showing Ground as chosen on a section with none", () => {
    const markup = renderSectionPanel({});
    expect(optionIn({ markup, group: "Surface", label: "Ground" })).toContain('aria-pressed="true"');
    expect(optionIn({ markup, group: "Surface", label: "Band" })).toContain('aria-pressed="false"');
    expect(optionIn({ markup, group: "Surface", label: "Inverse" })).toContain('aria-pressed="false"');
  });

  it("shows the section's surface and spacing roles as chosen", () => {
    const markup = renderSectionPanel({ surface: "band", spacing: "spacious" });
    expect(optionIn({ markup, group: "Surface", label: "Band" })).toContain('aria-pressed="true"');
    expect(optionIn({ markup, group: "Surface", label: "Ground" })).toContain('aria-pressed="false"');
    expect(optionIn({ markup, group: "Spacing", label: "Spacious" })).toContain('aria-pressed="true"');
    expect(optionIn({ markup, group: "Spacing", label: "Regular" })).toContain('aria-pressed="false"');
  });
});

describe("choosing a surface", () => {
  it("clears an explicit inner background for band and inverse, so the surface color shows", () => {
    expect(surfaceChangeProperties("band")).toEqual({ surface: "band", innerBackgroundColor: undefined });
    expect(surfaceChangeProperties("inverse")).toEqual({ surface: "inverse", innerBackgroundColor: undefined });
    expect(surfaceChangeProperties("ground")).toEqual({ surface: undefined });
    expect(Object.keys(surfaceChangeProperties("ground"))).not.toContain("innerBackgroundColor");
  });
});
