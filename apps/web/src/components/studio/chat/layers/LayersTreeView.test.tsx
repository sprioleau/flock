import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Layer, LayerKind } from "@/lib/block-layers";
import { flattenVisibleLayers } from "./layers-tree-model";
import { LayersTreeView, type LayersTreeActions } from "./LayersTreeView";

/*
  No DOM in this suite (environment: node): markup comes from
  renderToStaticMarkup, and keys are sent by calling the tree's own
  keydown handler from the element the view returns.
*/

function layer({ id, kind, label, children = [] }: { id: string; kind: LayerKind; label: string; children?: Layer[] }): Layer {
  return { id, kind, label, detail: null, fullText: "", children };
}

const layers: Layer[] = [
  layer({
    id: "hero",
    kind: "section",
    label: "Section",
    children: [layer({ id: "title", kind: "heading", label: "Heading" }), layer({ id: "cta", kind: "button", label: "Button" })],
  }),
  layer({ id: "footer", kind: "section", label: "Section" }),
];

function renderTree({ collapsed = [], tabStopId = "hero" }: { collapsed?: string[]; tabStopId?: string } = {}) {
  const actions: LayersTreeActions = {
    onFocusRow: vi.fn(),
    onActivateRow: vi.fn(),
    onMoveToRow: vi.fn(),
    onSetExpanded: vi.fn(),
    onPreviewRow: vi.fn(),
  };
  const rows = flattenVisibleLayers({ layers, collapsedIds: new Set(collapsed) });
  const element = LayersTreeView({ rows, view: { selectedBlockId: "title", tabStopId, actions } }) as ReactElement<{
    onKeyDown: (event: unknown) => void;
  }>;
  function press(key: string, modifiers: { shiftKey?: boolean; metaKey?: boolean } = {}) {
    const event = {
      key,
      shiftKey: modifiers.shiftKey ?? false,
      metaKey: modifiers.metaKey ?? false,
      ctrlKey: false,
      altKey: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };
    element.props.onKeyDown(event);
    return event;
  }
  return { actions, markup: renderToStaticMarkup(element), press };
}

function getTreeItemTags(markup: string): string[] {
  return markup.match(/<div[^>]*role="treeitem"[^>]*>/g) ?? [];
}

describe("LayersTreeView", () => {
  it("renders a labelled tree of treeitems with level, expanded and selected state", () => {
    const { markup } = renderTree();
    expect(markup).toContain('role="tree" aria-label="Layers"');
    const items = getTreeItemTags(markup);
    expect(items).toHaveLength(4);
    expect(items[0]).toContain('aria-label="Section"');
    expect(items[0]).toContain('aria-level="1"');
    expect(items[0]).toContain('aria-expanded="true"');
    expect(items[1]).toContain('aria-level="2"');
    expect(items[1]).toContain('aria-selected="true"');
    expect(items[1]).not.toContain("aria-expanded");
    expect(items[2]).toContain('aria-selected="false"');
  });

  it("gives only the tab stop row a tabindex of 0", () => {
    const items = getTreeItemTags(renderTree({ tabStopId: "cta" }).markup);
    expect(items.map((item) => item.match(/tabindex="(-?\d)"/)?.[1])).toEqual(["-1", "-1", "0", "-1"]);
  });

  it("selects the next visible row on ArrowDown and keeps the key from the canvas", () => {
    const { actions, press } = renderTree({ tabStopId: "title" });
    const event = press("ArrowDown");
    expect(actions.onMoveToRow).toHaveBeenCalledWith("cta");
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  it("expands and collapses with Right and Left instead of moving", () => {
    const collapsedTree = renderTree({ collapsed: ["hero"] });
    collapsedTree.press("ArrowRight");
    expect(collapsedTree.actions.onSetExpanded).toHaveBeenCalledWith({ id: "hero", isExpanded: true });

    const openTree = renderTree();
    openTree.press("ArrowLeft");
    expect(openTree.actions.onSetExpanded).toHaveBeenCalledWith({ id: "hero", isExpanded: false });
    expect(openTree.actions.onMoveToRow).not.toHaveBeenCalled();
  });

  it("still consumes an arrow at the end of the tree so the canvas does not move", () => {
    const { actions, press } = renderTree({ tabStopId: "footer" });
    const event = press("ArrowDown");
    expect(actions.onMoveToRow).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it("leaves modified keys and keys it does not use to the rest of the studio", () => {
    const { actions, press } = renderTree();
    expect(press("ArrowDown", { shiftKey: true }).preventDefault).not.toHaveBeenCalled();
    expect(press("ArrowDown", { metaKey: true }).preventDefault).not.toHaveBeenCalled();
    expect(press("Enter").preventDefault).not.toHaveBeenCalled();
    expect(actions.onMoveToRow).not.toHaveBeenCalled();
  });
});
