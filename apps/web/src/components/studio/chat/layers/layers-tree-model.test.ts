import { describe, expect, it } from "vitest";
import type { Layer, LayerKind } from "@/lib/block-layers";
import {
  collapseToSections,
  filterLayers,
  flattenVisibleLayers,
  getContainerLayerIds,
  resolveLayersTreeKey,
} from "./layers-tree-model";

function layer({
  id,
  kind = "section",
  label,
  fullText = "",
  children = [],
}: {
  id: string;
  kind?: LayerKind;
  label?: string;
  fullText?: string;
  children?: Layer[];
}): Layer {
  return { id, kind, label: label ?? kind, detail: null, fullText, children };
}

/*
  header
    logo
  hero
    title ("20% off every jacket")
    row
      colA
      colB
        cta ("Shop now")
  footer (empty)
*/
function tree(): Layer[] {
  return [
    layer({ id: "header", label: "Section", children: [layer({ id: "logo", kind: "logo", label: "Logo" })] }),
    layer({
      id: "hero",
      label: "Section",
      children: [
        layer({ id: "title", kind: "heading", label: "Heading", fullText: "20% off every jacket" }),
        layer({
          id: "row",
          kind: "row",
          label: "2 columns",
          children: [
            layer({ id: "colA", kind: "column", label: "Column" }),
            layer({
              id: "colB",
              kind: "column",
              label: "Column",
              children: [layer({ id: "cta", kind: "button", label: "Button", fullText: "Shop now" })],
            }),
          ],
        }),
      ],
    }),
    layer({ id: "footer", label: "Section" }),
  ];
}

function visible(collapsed: string[] = []) {
  return flattenVisibleLayers({ layers: tree(), collapsedIds: new Set(collapsed) });
}

function press({ key, currentId, collapsed = [] }: { key: string; currentId: string | null; collapsed?: string[] }) {
  return resolveLayersTreeKey({ rows: visible(collapsed), currentId, key });
}

describe("flattenVisibleLayers", () => {
  it("lists rows in reading order with level, parent and position for the treeitems", () => {
    const rows = visible();
    expect(rows.map((row) => row.id)).toEqual(["header", "logo", "hero", "title", "row", "colA", "colB", "cta", "footer"]);
    expect(rows.find((row) => row.id === "cta")).toMatchObject({ level: 4, parentId: "colB", setSize: 1, positionInSet: 1 });
    expect(rows.find((row) => row.id === "hero")).toMatchObject({ level: 1, parentId: null, setSize: 3, positionInSet: 2 });
  });

  it("hides everything under a collapsed row and marks only containers expandable", () => {
    const rows = visible(["hero"]);
    expect(rows.map((row) => row.id)).toEqual(["header", "logo", "hero", "footer"]);
    expect(rows.find((row) => row.id === "hero")).toMatchObject({ hasChildren: true, isExpanded: false });
    expect(rows.find((row) => row.id === "footer")).toMatchObject({ hasChildren: false, isExpanded: false });
  });
});

describe("resolveLayersTreeKey", () => {
  it("moves Down and Up through visible rows, skipping a collapsed row's children", () => {
    expect(press({ key: "ArrowDown", currentId: "logo" })).toEqual({ kind: "focus", id: "hero" });
    expect(press({ key: "ArrowUp", currentId: "hero" })).toEqual({ kind: "focus", id: "logo" });
    expect(press({ key: "ArrowDown", currentId: "hero", collapsed: ["hero"] })).toEqual({ kind: "focus", id: "footer" });
    expect(press({ key: "ArrowUp", currentId: "footer", collapsed: ["row"] })).toEqual({ kind: "focus", id: "row" });
  });

  it("stops at either end instead of wrapping", () => {
    expect(press({ key: "ArrowUp", currentId: "header" })).toBeNull();
    expect(press({ key: "ArrowDown", currentId: "footer" })).toBeNull();
  });

  it("jumps to the first and last visible rows with Home and End", () => {
    expect(press({ key: "Home", currentId: "cta" })).toEqual({ kind: "focus", id: "header" });
    expect(press({ key: "End", currentId: "logo" })).toEqual({ kind: "focus", id: "footer" });
    expect(press({ key: "End", currentId: "footer" })).toBeNull();
    expect(press({ key: "Home", currentId: "header" })).toBeNull();
  });

  it("opens a collapsed row with Right, then steps into its first child", () => {
    expect(press({ key: "ArrowRight", currentId: "hero", collapsed: ["hero"] })).toEqual({ kind: "expand", id: "hero" });
    expect(press({ key: "ArrowRight", currentId: "hero" })).toEqual({ kind: "focus", id: "title" });
  });

  it("does nothing with Right on a leaf", () => {
    expect(press({ key: "ArrowRight", currentId: "cta" })).toBeNull();
    expect(press({ key: "ArrowRight", currentId: "footer" })).toBeNull();
  });

  it("closes an open row with Left, and from a closed row or leaf steps out to the parent", () => {
    expect(press({ key: "ArrowLeft", currentId: "row" })).toEqual({ kind: "collapse", id: "row" });
    expect(press({ key: "ArrowLeft", currentId: "row", collapsed: ["row"] })).toEqual({ kind: "focus", id: "hero" });
    expect(press({ key: "ArrowLeft", currentId: "cta" })).toEqual({ kind: "focus", id: "colB" });
  });

  it("does nothing with Left on a top-level row that is closed or empty", () => {
    expect(press({ key: "ArrowLeft", currentId: "footer" })).toBeNull();
    expect(press({ key: "ArrowLeft", currentId: "hero", collapsed: ["hero"] })).toBeNull();
  });

  it("lands on the first row when nothing is focused or the focused row is hidden", () => {
    expect(press({ key: "ArrowDown", currentId: null })).toEqual({ kind: "focus", id: "header" });
    expect(press({ key: "ArrowUp", currentId: "cta", collapsed: ["hero"] })).toEqual({ kind: "focus", id: "header" });
    expect(press({ key: "End", currentId: null })).toEqual({ kind: "focus", id: "footer" });
  });

  it("leaves keys the tree does not use alone, rename included since layers have no rename", () => {
    expect(press({ key: "Enter", currentId: "hero" })).toBeNull();
    expect(press({ key: "F2", currentId: "hero" })).toBeNull();
    expect(press({ key: "a", currentId: "hero" })).toBeNull();
  });

  it("answers nothing for an empty tree", () => {
    expect(resolveLayersTreeKey({ rows: [], currentId: null, key: "ArrowDown" })).toBeNull();
  });
});

describe("filterLayers", () => {
  function ids(layers: Layer[]): string[] {
    return layers.flatMap((entry) => [entry.id, ...ids(entry.children)]);
  }

  it("keeps matches plus the path down to them and drops unrelated rows", () => {
    expect(ids(filterLayers({ layers: tree(), query: "shop" }))).toEqual(["hero", "row", "colB", "cta"]);
  });

  it("matches the block name, its kind and its full text, ignoring case and outer spaces", () => {
    expect(ids(filterLayers({ layers: tree(), query: "  LOGO " }))).toEqual(["header", "logo"]);
    expect(ids(filterLayers({ layers: tree(), query: "jacket" }))).toEqual(["hero", "title"]);
    expect(ids(filterLayers({ layers: tree(), query: "column" }))).toEqual(["hero", "row", "colA", "colB"]);
  });

  it("keeps the whole tree for a blank query and nothing when no block matches", () => {
    expect(filterLayers({ layers: tree(), query: "   " })).toEqual(tree());
    expect(filterLayers({ layers: tree(), query: "zebra" })).toEqual([]);
  });
});

describe("collapse helpers", () => {
  it("lists every collapsible row for Collapse all", () => {
    expect(getContainerLayerIds(tree())).toEqual(["header", "hero", "row", "colB"]);
  });

  it("folds only the sections for Sections only and keeps inner fold state", () => {
    const next = collapseToSections({ layers: tree(), collapsedIds: new Set(["row"]) });
    expect([...next].sort()).toEqual(["header", "hero", "row"]);
    expect(flattenVisibleLayers({ layers: tree(), collapsedIds: next }).map((row) => row.id)).toEqual([
      "header",
      "hero",
      "footer",
    ]);
  });
});
