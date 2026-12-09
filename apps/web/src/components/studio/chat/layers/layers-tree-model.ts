import type { BlockId } from "@flock/email-sdk";
import type { Layer } from "@/lib/block-layers";

/*
  The Layers tree as the keyboard and the screen see it: the rows a person
  can currently reach (children of a collapsed row are hidden), the WAI-ARIA
  treeview key mapping over those rows, and the filter that narrows the
  tree to matching blocks plus the path down to them. Pure, so every key
  and edge case is unit tested without a DOM.
*/

export type LayerRow = {
  id: BlockId;
  layer: Layer;
  /*
    1 for a top-level row (aria-level counts from one).
  */
  level: number;
  parentId: BlockId | null;
  hasChildren: boolean;
  isExpanded: boolean;
  setSize: number;
  positionInSet: number;
};

export function flattenVisibleLayers({
  layers,
  collapsedIds,
}: {
  layers: Layer[];
  collapsedIds: ReadonlySet<BlockId>;
}): LayerRow[] {
  const rows: LayerRow[] = [];
  function visit({ siblings, parent }: { siblings: Layer[]; parent: { id: BlockId; level: number } | null }) {
    siblings.forEach((layer, index) => {
      const hasChildren = layer.children.length > 0;
      const isExpanded = hasChildren && !collapsedIds.has(layer.id);
      rows.push({
        id: layer.id,
        layer,
        level: (parent?.level ?? 0) + 1,
        parentId: parent?.id ?? null,
        hasChildren,
        isExpanded,
        setSize: siblings.length,
        positionInSet: index + 1,
      });
      if (isExpanded) {
        visit({ siblings: layer.children, parent: { id: layer.id, level: (parent?.level ?? 0) + 1 } });
      }
    });
  }
  visit({ siblings: layers, parent: null });
  return rows;
}

/*
  Every row that can be collapsed, at any depth.
*/
export function getContainerLayerIds(layers: Layer[]): BlockId[] {
  return layers.flatMap((layer) =>
    layer.children.length > 0 ? [layer.id, ...getContainerLayerIds(layer.children)] : [],
  );
}

/*
  "Sections only": the top-level rows fold shut. Rows inside keep whatever
  state they had, so reopening a section shows it as it was.
*/
export function collapseToSections({
  layers,
  collapsedIds,
}: {
  layers: Layer[];
  collapsedIds: ReadonlySet<BlockId>;
}): Set<BlockId> {
  const topLevelContainerIds = layers.filter((layer) => layer.children.length > 0).map((layer) => layer.id);
  return new Set([...collapsedIds, ...topLevelContainerIds]);
}

function getDoesLayerMatch({ layer, query }: { layer: Layer; query: string }): boolean {
  return [layer.label, layer.kind, layer.fullText].some((text) => text.toLowerCase().includes(query));
}

/*
  Matching layers plus their ancestors (so a match is shown in place). The
  query matches the block's name, its kind or anything it says, ignoring
  case. A blank query keeps the whole tree.
*/
export function filterLayers({ layers, query }: { layers: Layer[]; query: string }): Layer[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0) {
    return layers;
  }
  function keep(layer: Layer): Layer[] {
    const children = layer.children.flatMap((child) => keep(child));
    if (children.length > 0 || getDoesLayerMatch({ layer, query: normalizedQuery })) {
      return [{ ...layer, children }];
    }
    return [];
  }
  return layers.flatMap((layer) => keep(layer));
}

export type LayersTreeKeyResult =
  | { kind: "focus"; id: BlockId }
  | { kind: "expand"; id: BlockId }
  | { kind: "collapse"; id: BlockId };

/*
  The WAI-ARIA treeview keys. Up and Down step through visible rows, Home
  and End jump to the ends, Right opens a closed row or steps into an open
  one, Left closes an open row or steps out to the parent. Returns null for
  a key the tree does not use or a move past either end, so the caller can
  leave the event alone. With no current row (or one filtered away) any
  movement key lands on the first row, End on the last.
*/
export function resolveLayersTreeKey({
  rows,
  currentId,
  key,
}: {
  rows: LayerRow[];
  currentId: BlockId | null;
  key: string;
}): LayersTreeKeyResult | null {
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (first === undefined || last === undefined) {
    return null;
  }
  const index = rows.findIndex((row) => row.id === currentId);
  const current = rows[index];
  if (key === "Home") {
    return current?.id === first.id ? null : { kind: "focus", id: first.id };
  }
  if (key === "End") {
    return current?.id === last.id ? null : { kind: "focus", id: last.id };
  }
  if (current === undefined) {
    return ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"].includes(key) ? { kind: "focus", id: first.id } : null;
  }
  switch (key) {
    case "ArrowDown": {
      const next = rows[index + 1];
      return next === undefined ? null : { kind: "focus", id: next.id };
    }
    case "ArrowUp": {
      const previous = rows[index - 1];
      return previous === undefined ? null : { kind: "focus", id: previous.id };
    }
    case "ArrowRight": {
      if (!current.hasChildren) {
        return null;
      }
      if (!current.isExpanded) {
        return { kind: "expand", id: current.id };
      }
      const firstChild = rows[index + 1];
      return firstChild?.parentId === current.id ? { kind: "focus", id: firstChild.id } : null;
    }
    case "ArrowLeft": {
      if (current.isExpanded) {
        return { kind: "collapse", id: current.id };
      }
      return current.parentId === null ? null : { kind: "focus", id: current.parentId };
    }
    default:
      return null;
  }
}
