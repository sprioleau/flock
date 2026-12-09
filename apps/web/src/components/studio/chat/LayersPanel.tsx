"use client";

import {
  ChevronRightIcon,
  CodeIcon,
  Columns2Icon,
  Columns3Icon,
  Columns4Icon,
  HeadingIcon,
  HexagonIcon,
  ImageIcon,
  LinkIcon,
  MinusIcon,
  RectangleHorizontalIcon,
  RectangleVerticalIcon,
  SquareMousePointerIcon,
  TypeIcon,
  UnfoldVerticalIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BlockId } from "@flock/email-sdk";
import { rowStateClassName } from "@/components/app-shell/nav-styles";
import { scrollBlockIntoView } from "@/components/studio/add-blocks/scroll-block-into-view";
import { getBlockLevelTextClassName, getLevelForKind } from "@/lib/block-level-accent";
import { buildLayerTree, type Layer, type LayerKind } from "@/lib/block-layers";
import { useEditorStore } from "@/lib/editor-store";
import { getAncestorIds } from "@/lib/get-ancestor-ids";
import { cn } from "@/lib/utils";

/*
  The same icons the Blocks tab uses for each kind, so a block looks the
  same where it is added and where it is listed.
*/
const LAYER_ICONS: Record<Exclude<LayerKind, "row">, LucideIcon> = {
  section: RectangleHorizontalIcon,
  column: RectangleVerticalIcon,
  text: TypeIcon,
  heading: HeadingIcon,
  button: SquareMousePointerIcon,
  image: ImageIcon,
  logo: HexagonIcon,
  divider: MinusIcon,
  link: LinkIcon,
  code: CodeIcon,
  spacer: UnfoldVerticalIcon,
};

function layerIcon(layer: Layer): LucideIcon {
  if (layer.kind === "row") {
    return layer.children.length >= 4 ? Columns4Icon : layer.children.length === 3 ? Columns3Icon : Columns2Icon;
  }
  return LAYER_ICONS[layer.kind];
}

const INDENT_PX = 14;

/*
  The active draft's blocks as a tree. Clicking a row selects that block
  on the canvas and scrolls to it; pointing at a row outlines the block,
  the same preview the canvas's ancestor chips give.
*/
export function LayersPanel({ isVisible }: { isVisible: boolean }) {
  const doc = useEditorStore((state) => state.doc);
  const selectedBlockId = useEditorStore((state) => state.selectedBlockId);
  const selectBlock = useEditorStore((state) => state.selectBlock);
  const setHoverPreviewBlock = useEditorStore((state) => state.setHoverPreviewBlock);
  const layers = useMemo(() => buildLayerTree(doc), [doc]);
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<BlockId>>(new Set());
  const listRef = useRef<HTMLDivElement | null>(null);

  /*
    A block picked on the canvas opens its parents here and comes into view.
  */
  const [lastSelectedId, setLastSelectedId] = useState<BlockId | null>(null);
  if (selectedBlockId !== lastSelectedId) {
    setLastSelectedId(selectedBlockId);
    if (selectedBlockId !== null) {
      const ancestors = getAncestorIds({ doc, blockId: selectedBlockId });
      if (ancestors.some((id) => collapsedIds.has(id))) {
        setCollapsedIds(new Set([...collapsedIds].filter((id) => !ancestors.includes(id))));
      }
    }
  }
  useEffect(() => {
    if (!isVisible || selectedBlockId === null) {
      return;
    }
    listRef.current
      ?.querySelector(`[data-layer-id="${CSS.escape(selectedBlockId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [isVisible, selectedBlockId]);

  function toggleCollapsed(id: BlockId) {
    const next = new Set(collapsedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setCollapsedIds(next);
  }

  function renderLayer(layer: Layer, depth: number) {
    const Icon = layerIcon(layer);
    const hasChildren = layer.children.length > 0;
    const isCollapsed = collapsedIds.has(layer.id);
    const isSelected = layer.id === selectedBlockId;
    return (
      <li key={layer.id} role="treeitem" aria-selected={isSelected} aria-expanded={hasChildren ? !isCollapsed : undefined}>
        <div
          data-layer-id={layer.id}
          className={cn("group/layer flex h-8 items-center gap-1 rounded-md pr-2 text-sm", rowStateClassName(isSelected))}
          style={{ paddingLeft: 4 + depth * INDENT_PX }}
          onPointerEnter={() => setHoverPreviewBlock(layer.id)}
          onPointerLeave={() => setHoverPreviewBlock(null)}
        >
          {hasChildren ? (
            <button
              type="button"
              aria-label={isCollapsed ? `Expand ${layer.label}` : `Collapse ${layer.label}`}
              className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
              onClick={() => toggleCollapsed(layer.id)}
            >
              <ChevronRightIcon className={cn("size-3.5 transition-transform", !isCollapsed && "rotate-90")} />
            </button>
          ) : (
            <span className="size-5 shrink-0" aria-hidden />
          )}
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 self-stretch text-left outline-none focus-visible:underline"
            onClick={() => {
              selectBlock(layer.id);
              scrollBlockIntoView(layer.id);
            }}
          >
            <Icon
              className={cn("size-4 shrink-0", getBlockLevelTextClassName({ level: getLevelForKind({ kind: layer.kind }) }))}
              data-level={getLevelForKind({ kind: layer.kind })}
              aria-hidden
            />
            <span className="shrink-0">{layer.label}</span>
            {layer.detail !== null && (
              <span className="min-w-0 truncate text-xs text-muted-foreground">{layer.detail}</span>
            )}
          </button>
        </div>
        {hasChildren && !isCollapsed && (
          <ul role="group" className="mt-0.5 flex flex-col gap-0.5">{layer.children.map((child) => renderLayer(child, depth + 1))}</ul>
        )}
      </li>
    );
  }

  return (
    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-2" data-testid="layers-panel">
      {layers.length === 0 ? (
        <p className="px-2 py-6 text-center text-sm text-muted-foreground">This draft has no blocks yet.</p>
      ) : (
        <ul role="tree" aria-label="Layers" className="flex flex-col gap-0.5">
          {layers.map((layer) => renderLayer(layer, 0))}
        </ul>
      )}
    </div>
  );
}
