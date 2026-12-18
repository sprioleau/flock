import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const panelPreferences = vi.hoisted(() => ({ isChatPanelExpanded: false, isRightRailExpanded: true }));

vi.mock("./panel-preferences", () => ({
  usePanelPreferences: () => panelPreferences,
  updatePanelPreferences: vi.fn(),
}));
vi.mock("./add-blocks/AddBlocksPanel", () => ({ AddBlocksPanel: () => null }));
vi.mock("./property-panel/PropertyPanel", () => ({ PropertyPanel: () => null }));

const { PropertyPanelSlot, getPanelBreadcrumbAncestorIds } = await import("./PropertyPanelSlot");

/*
  The opening tags still open at the point `needle` appears in static
  markup: the element containing it and every ancestor up to the root.
*/
function getEnclosingOpenTags(markup: string, needle: string): string[] {
  const needleIndex = markup.indexOf(needle);
  expect(needleIndex).toBeGreaterThan(-1);
  const openTags: string[] = [];
  for (const match of markup.slice(0, needleIndex).matchAll(/<\/?[a-zA-Z][^>]*>/g)) {
    const tag = match[0];
    if (tag.startsWith("</")) {
      openTags.pop();
    } else if (!tag.endsWith("/>")) {
      openTags.push(tag);
    }
  }
  return openTags;
}

function getIsInsideInertElement(markup: string, needle: string): boolean {
  return getEnclosingOpenTags(markup, needle).some((tag) => /\sinert=""/.test(tag));
}

describe("PropertyPanelSlot keyboard reach", () => {
  beforeEach(() => {
    panelPreferences.isRightRailExpanded = true;
  });

  it("takes the collapsed panel's controls out of the tab order", () => {
    panelPreferences.isRightRailExpanded = false;
    const markup = renderToStaticMarkup(<PropertyPanelSlot />);

    expect(getIsInsideInertElement(markup, 'aria-label="Collapse blocks and properties panel"')).toBe(
      true,
    );
    expect(getIsInsideInertElement(markup, ">Blocks</button>")).toBe(true);
    expect(getIsInsideInertElement(markup, 'aria-label="Expand blocks and properties panel"')).toBe(
      false,
    );
  });

  it("takes the hidden expand button out of the tab order while the panel is open", () => {
    const markup = renderToStaticMarkup(<PropertyPanelSlot />);

    expect(getIsInsideInertElement(markup, 'aria-label="Expand blocks and properties panel"')).toBe(
      true,
    );
    expect(getIsInsideInertElement(markup, 'aria-label="Collapse blocks and properties panel"')).toBe(
      false,
    );
  });
});

describe("panel breadcrumb with nested rows", () => {
  it("keeps short paths whole", () => {
    expect(getPanelBreadcrumbAncestorIds(["sec_a", "row_a", "col_a"])).toEqual(["sec_a", "row_a", "col_a"]);
  });

  it("folds the middle of a deep path, keeping the section and the two nearest ancestors", () => {
    expect(
      getPanelBreadcrumbAncestorIds(["sec_a", "row_a", "col_a", "row_b", "col_b", "row_c", "col_c"]),
    ).toEqual(["sec_a", null, "row_c", "col_c"]);
  });
});
