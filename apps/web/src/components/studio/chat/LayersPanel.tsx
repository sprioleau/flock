"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { BlockId } from "@flock/email-sdk";
import { scrollBlockIntoView } from "@/components/studio/add-blocks/scroll-block-into-view";
import { buildLayerTree } from "@/lib/block-layers";
import { useEditorStore, useEditorStoreApi } from "@/lib/editor-store";
import { getAncestorIds } from "@/lib/get-ancestor-ids";
import { layersPreferences, parseCollapsedLayerIds } from "./layers/layers-preferences";
import {
  collapseToSections,
  filterLayers,
  flattenVisibleLayers,
  getContainerLayerIds,
  type LayerRow,
} from "./layers/layers-tree-model";
import { LayersToolbar } from "./layers/LayersToolbar";
import { LayersTreeView } from "./layers/LayersTreeView";

function getIsFollowingSelectionOnServer(): boolean {
  return true;
}

function getNothingCollapsedOnServer(): string | null {
  return null;
}

/*
  The row that holds the tree's single tab stop: the focused row, or the
  nearest ancestor still showing when it was folded away, or the first row.
*/
function getTabStopId({
  rows,
  candidateIds,
}: {
  rows: LayerRow[];
  candidateIds: BlockId[];
}): BlockId | null {
  const visibleIds = new Set(rows.map((row) => row.id));
  return candidateIds.find((id) => visibleIds.has(id)) ?? rows[0]?.id ?? null;
}

/*
  The active draft's blocks as a keyboard-navigable tree. Clicking a row
  (or arrowing to it) selects that block on the canvas and scrolls to it;
  pointing at a row outlines the block, the same preview the canvas's
  ancestor chips give. Folded rows are remembered per draft.
*/
export function LayersPanel({ isVisible }: { isVisible: boolean }) {
  const doc = useEditorStore((state) => state.doc);
  const documentId = useEditorStore((state) => state.documentId);
  const selectedBlockId = useEditorStore((state) => state.selectedBlockId);
  const selectBlock = useEditorStore((state) => state.selectBlock);
  const setHoverPreviewBlock = useEditorStore((state) => state.setHoverPreviewBlock);
  const editorStore = useEditorStoreApi();
  const layers = useMemo(() => buildLayerTree(doc), [doc]);

  const collapsedRaw = useSyncExternalStore(
    layersPreferences.subscribe,
    () => layersPreferences.readCollapsedRaw(documentId),
    getNothingCollapsedOnServer,
  );
  const storedCollapsedIds = useMemo(() => parseCollapsedLayerIds(collapsedRaw), [collapsedRaw]);
  const isFollowingSelection = useSyncExternalStore(
    layersPreferences.subscribe,
    layersPreferences.readIsFollowingSelection,
    getIsFollowingSelectionOnServer,
  );

  /*
    While filtering, everything that matches starts open; folding a row
    then only lasts until the query changes, and leaves the draft's saved
    fold state alone.
  */
  const [query, setQuery] = useState("");
  const [filterCollapsedIds, setFilterCollapsedIds] = useState<ReadonlySet<BlockId>>(new Set());
  const isFiltering = query.trim().length > 0;
  const shownLayers = useMemo(() => filterLayers({ layers, query }), [layers, query]);
  const collapsedIds = isFiltering ? filterCollapsedIds : storedCollapsedIds;
  const rows = useMemo(
    () => flattenVisibleLayers({ layers: shownLayers, collapsedIds }),
    [shownLayers, collapsedIds],
  );

  function setCollapsedIds(next: ReadonlySet<BlockId>) {
    if (isFiltering) {
      setFilterCollapsedIds(next);
    } else {
      layersPreferences.writeCollapsed({ documentId, ids: next });
    }
  }

  /*
    The keyboard's place in the tree follows the canvas selection.
  */
  const [focusedId, setFocusedId] = useState<BlockId | null>(selectedBlockId);
  const [lastSelectedId, setLastSelectedId] = useState<BlockId | null>(selectedBlockId);
  if (selectedBlockId !== lastSelectedId) {
    setLastSelectedId(selectedBlockId);
    if (selectedBlockId !== null) {
      setFocusedId(selectedBlockId);
    }
  }
  const tabStopId = getTabStopId({
    rows,
    candidateIds:
      focusedId === null ? [] : [focusedId, ...getAncestorIds({ doc, blockId: focusedId }).reverse()],
  });

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusIdRef = useRef<BlockId | null>(null);

  function findRowElement(id: BlockId): HTMLElement | null {
    return scrollerRef.current?.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(id)}"]`) ?? null;
  }

  /*
    A keyboard move lands DOM focus on its row once that row has rendered.
  */
  useEffect(() => {
    const id = pendingFocusIdRef.current;
    if (id === null) {
      return;
    }
    pendingFocusIdRef.current = null;
    scrollerRef.current?.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(id)}"]`)?.focus();
  });

  /*
    Follow selection: a block picked on the canvas opens its parents here
    and its row comes into view.
  */
  useEffect(() => {
    if (!isVisible || !isFollowingSelection || selectedBlockId === null) {
      return;
    }
    const ancestorIds = getAncestorIds({ doc: editorStore.getState().doc, blockId: selectedBlockId });
    const saved = parseCollapsedLayerIds(layersPreferences.readCollapsedRaw(documentId));
    if (ancestorIds.some((id) => saved.has(id))) {
      layersPreferences.writeCollapsed({
        documentId,
        ids: [...saved].filter((id) => !ancestorIds.includes(id)),
      });
    }
    const frame = requestAnimationFrame(() => {
      scrollerRef.current
        ?.querySelector(`[data-layer-id="${CSS.escape(selectedBlockId)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [isVisible, isFollowingSelection, selectedBlockId, documentId, editorStore]);

  function selectRow(id: BlockId) {
    selectBlock(id);
    scrollBlockIntoView(id);
  }

  function focusTree() {
    if (tabStopId !== null) {
      findRowElement(tabStopId)?.focus();
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="layers-panel">
      {layers.length > 0 && (
        <LayersToolbar
          state={{ query, isFollowingSelection }}
          actions={{
            onQueryChange: (nextQuery) => {
              setQuery(nextQuery);
              setFilterCollapsedIds(new Set());
            },
            onEnterTree: focusTree,
            onExpandAll: () => setCollapsedIds(new Set()),
            onCollapseAll: () => setCollapsedIds(new Set(getContainerLayerIds(shownLayers))),
            onCollapseToSections: () => setCollapsedIds(collapseToSections({ layers: shownLayers, collapsedIds })),
            onFollowSelectionChange: (isFollowing) => layersPreferences.writeIsFollowingSelection(isFollowing),
          }}
        />
      )}
      <div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto p-2">
        {layers.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">This draft has no blocks yet.</p>
        ) : rows.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">No layers match</p>
        ) : (
          <LayersTreeView
            rows={rows}
            view={{
              selectedBlockId,
              tabStopId,
              actions: {
                onFocusRow: setFocusedId,
                onActivateRow: selectRow,
                onMoveToRow: (id) => {
                  setFocusedId(id);
                  pendingFocusIdRef.current = id;
                  selectRow(id);
                },
                onSetExpanded: ({ id, isExpanded }) => {
                  const next = new Set(collapsedIds);
                  if (isExpanded) {
                    next.delete(id);
                  } else {
                    next.add(id);
                  }
                  setCollapsedIds(next);
                },
                onPreviewRow: setHoverPreviewBlock,
              },
            }}
          />
        )}
      </div>
    </div>
  );
}
