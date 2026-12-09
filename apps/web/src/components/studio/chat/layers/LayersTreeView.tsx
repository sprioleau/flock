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
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { BlockId } from "@flock/email-sdk";
import { rowStateClassName } from "@/components/app-shell/nav-styles";
import { getBlockLevelTextClassName, getLevelForKind } from "@/lib/block-level-accent";
import type { Layer, LayerKind } from "@/lib/block-layers";
import { cn } from "@/lib/utils";
import { resolveLayersTreeKey, type LayerRow } from "./layers-tree-model";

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

const TREE_KEYS = new Set(["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"]);

export type LayersTreeActions = {
  /*
    A row took focus (clicked or tabbed to): it becomes the tab stop.
  */
  onFocusRow: (id: BlockId) => void;
  /*
    A row was clicked: select its block on the canvas.
  */
  onActivateRow: (id: BlockId) => void;
  /*
    The keyboard moved to a row: focus it and select its block.
  */
  onMoveToRow: (id: BlockId) => void;
  onSetExpanded: (change: { id: BlockId; isExpanded: boolean }) => void;
  onPreviewRow: (id: BlockId | null) => void;
};

export function getLayerRowAccessibleName(layer: Layer): string {
  return layer.detail === null ? layer.label : `${layer.label}: ${layer.detail}`;
}

/*
  The tree itself (no state of its own): a flat list of WAI-ARIA treeitems
  carrying their level and position, with a roving tab stop so Tab enters
  the tree once and the arrows do the rest. Keys the tree uses are consumed
  here so the canvas's own arrow navigation never sees them.
*/
export function LayersTreeView({
  rows,
  view,
}: {
  rows: LayerRow[];
  view: { selectedBlockId: BlockId | null; tabStopId: BlockId | null; actions: LayersTreeActions };
}) {
  const { selectedBlockId, tabStopId, actions } = view;

  function handleKeyDown(event: Pick<ReactKeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "preventDefault" | "stopPropagation">) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !TREE_KEYS.has(event.key)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const result = resolveLayersTreeKey({ rows, currentId: tabStopId, key: event.key });
    if (result === null) {
      return;
    }
    if (result.kind === "focus") {
      actions.onMoveToRow(result.id);
      return;
    }
    actions.onSetExpanded({ id: result.id, isExpanded: result.kind === "expand" });
  }

  return (
    <div role="tree" aria-label="Layers" className="flex flex-col gap-0.5" onKeyDown={handleKeyDown}>
      {rows.map((row) => {
        const { layer } = row;
        const Icon = layerIcon(layer);
        const isSelected = row.id === selectedBlockId;
        const level = getLevelForKind({ kind: layer.kind });
        return (
          <div
            key={row.id}
            role="treeitem"
            aria-label={getLayerRowAccessibleName(layer)}
            aria-level={row.level}
            aria-setsize={row.setSize}
            aria-posinset={row.positionInSet}
            aria-selected={isSelected}
            aria-expanded={row.hasChildren ? row.isExpanded : undefined}
            tabIndex={row.id === tabStopId ? 0 : -1}
            data-layer-id={row.id}
            className={cn(
              "group/layer flex h-8 shrink-0 cursor-default items-center gap-1 rounded-md pr-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              rowStateClassName(isSelected),
            )}
            style={{ paddingLeft: 4 + (row.level - 1) * INDENT_PX }}
            onFocus={(event) => {
              if (event.target === event.currentTarget) {
                actions.onFocusRow(row.id);
              }
            }}
            onClick={() => actions.onActivateRow(row.id)}
            onPointerEnter={() => actions.onPreviewRow(row.id)}
            onPointerLeave={() => actions.onPreviewRow(null)}
          >
            {row.hasChildren ? (
              <span
                aria-hidden
                data-layer-toggle=""
                className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
                onClick={(event) => {
                  event.stopPropagation();
                  actions.onSetExpanded({ id: row.id, isExpanded: !row.isExpanded });
                }}
              >
                <ChevronRightIcon className={cn("size-3.5 transition-transform", row.isExpanded && "rotate-90")} />
              </span>
            ) : (
              <span className="size-5 shrink-0" aria-hidden />
            )}
            <span className="flex min-w-0 flex-1 items-center gap-2" aria-hidden>
              <Icon className={cn("size-4 shrink-0", getBlockLevelTextClassName({ level }))} data-level={level} />
              <span className="shrink-0">{layer.label}</span>
              {layer.detail !== null && (
                <span className="min-w-0 truncate text-xs text-muted-foreground">{layer.detail}</span>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
