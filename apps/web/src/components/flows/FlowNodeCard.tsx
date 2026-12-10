"use client";

import { Handle, NodeResizeControl, Position } from "@xyflow/react";
import { RouterMergeIcon } from "./router-icon";
import {
  CropIcon,
  FlagIcon,
  ImageIcon,
  ImagePlusIcon,
  LayoutTemplateIcon,
  LoaderCircleIcon,
  MessageSquareTextIcon,
  PaletteIcon,
  PlayIcon,
  SquareDashedIcon,
  StickyNoteIcon,
  Trash2Icon,
  TypeIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  FLOW_NODE_SPECS,
  getNodePorts,
  isRunnableKind,
  type FlowNode,
  type FlowNodeKind,
  type FlowPortType,
} from "@flock/flows";
import { Button } from "@/components/ui/button";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { cn } from "@/lib/utils";
import { useFlowEditor } from "./flow-editor-context";
import { FLOW_TOOLTIP_DELAY_MS } from "./flow-tooltip";

/*
  The shared node chrome: a type-tinted card with a header (icon, name, ▶,
  delete), labelled typed ports and a resize grip. Each node kind fills the
  body.
*/

export const FLOW_NODE_DEFAULT_WIDTH = 280;
const HEADER_HEIGHT = 40;
const PORT_ROW_HEIGHT = 26;

export const PORT_COLOR_VARIABLE: Record<FlowPortType, string> = {
  text: "var(--flow-text)",
  image: "var(--flow-image)",
  brand: "var(--flow-brand)",
};

export const NODE_ICONS: Record<FlowNodeKind, LucideIcon> = {
  text: TypeIcon,
  prompt: MessageSquareTextIcon,
  image: ImageIcon,
  generate: ImagePlusIcon,
  brand: PaletteIcon,
  router: RouterMergeIcon,
  resize: CropIcon,
  compose: LayoutTemplateIcon,
  output: FlagIcon,
  note: StickyNoteIcon,
  group: SquareDashedIcon,
};

export function FlowNodeCard({
  node,
  isSelected,
  isRunnable,
  children,
}: {
  node: FlowNode;
  isSelected: boolean;
  isRunnable: boolean;
  children: ReactNode;
}) {
  const { graph, dispatch, runNode, runningNodeIds, queuedNodeIds, isRunInProgress } = useFlowEditor();
  const inputs = getNodePorts({ graph, node, direction: "input" });
  const outputs = getNodePorts({ graph, node, direction: "output" });
  const Icon = NODE_ICONS[node.kind];
  const isRunning = runningNodeIds.has(node.id);
  const isQueued = queuedNodeIds.has(node.id);
  const isBypassed = node.isBypassed === true;
  const accent = PORT_COLOR_VARIABLE[outputs[0]?.type ?? inputs[0]?.type ?? "text"];
  const portRowCount = Math.max(inputs.length, outputs.length);
  const portsHeight = portRowCount * PORT_ROW_HEIGHT + 8;
  const [contentRef, contentHeight] = useContentHeight();
  /*
    The node can never be dragged shorter than what it shows. Otherwise the
    card overflows the node box and the corner you are dragging no longer
    sits on the card's corner.
  */
  const minHeight = Math.max(
    120,
    contentHeight === null ? 0 : HEADER_HEIGHT + portsHeight + contentHeight + BODY_BOTTOM_PADDING + 2,
  );

  return (
    <div
      className={cn(
        "relative flex min-h-full flex-col rounded-[var(--flow-node-radius)] border bg-card text-card-foreground shadow-sm transition-shadow",
        isRunning && "flow-node-running",
        isQueued && "flow-node-queued",
        isSelected && !isRunning && "flow-node-selected",
        isBypassed && "flow-node-bypassed",
      )}
      style={{
        ["--node-accent" as string]: accent,
        /*
          The React Flow node owns the size (saved size, or live while
          resizing); the card fills it.
        */
        width: "100%",
        borderColor: `color-mix(in oklch, ${accent} 55%, var(--border))`,
      }}
      data-testid={`flow-node-${node.id}`}
      aria-busy={isRunning}
    >
      <NodeResizeControl
        minWidth={220}
        minHeight={minHeight}
        position="bottom-right"
        /*
          React Flow enlarges handles when zoomed out (autoScale), which
          grew the arc away from the card's corner. The arc is drawn in the
          card's own coordinates, so it zooms with the card instead.
        */
        autoScale={false}
        /*
          The grip is one arc inside the card's corner, halfway between the
          card's edge and the corner of the content panel, so it reads as
          "this corner moves" and never covers content. The card is the
          positioning parent, so the arc rides the card's real corner even
          while content changes its height. Only the arc takes the pointer;
          see ResizeArc.
        */
        className="group/resize pointer-events-none !border-0 !bg-transparent"
        style={{
          width: RESIZE_ARC_BOX,
          height: RESIZE_ARC_BOX,
          /*
            React Flow centers the control on the corner with the translate
            property; replace that so the box's top-left is the corner's center.
          */
          translate: `-${CARD_CORNER_RADIUS}px -${CARD_CORNER_RADIUS}px`,
          transform: "none",
        }}
        onResizeEnd={(_event, params) => {
          void dispatch({
            name: "resizeNode",
            input: { id: node.id, size: { width: Math.round(params.width), height: Math.round(params.height) } },
          });
        }}
      >
        <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Drag to resize" side="right">
          <ResizeArc />
        </IconButtonTooltip>
      </NodeResizeControl>
      <header
        className="flex items-center gap-2 rounded-t-[var(--flow-node-radius)] border-b px-3"
        style={{
          height: HEADER_HEIGHT,
          background: `color-mix(in oklch, ${accent} 12%, var(--card))`,
        }}
      >
        <Icon
          className="size-4 shrink-0"
          style={{ color: accent }}
          aria-hidden="true"
        />
        <NodeTitle node={node} />
        {isBypassed && (
          <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Turn this step back on">
            <button
              type="button"
              className="nodrag rounded-full border px-2 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-muted"
              onClick={() => void dispatch({ name: "setBypass", input: { id: node.id, isBypassed: false } })}
            >
              bypassed
            </button>
          </IconButtonTooltip>
        )}
        {isQueued && (
          <span className="rounded-full border px-2 py-0.5 font-mono type-badge text-muted-foreground">queued</span>
        )}
        {isRunnable && (
          <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label={isRunning ? "Running" : "Run to here"}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="nodrag"
              aria-label={isRunning ? "Running" : "Run to here"}
              onClick={() => void runNode(node.id)}
              disabled={isRunInProgress}
            >
              {isRunning ? <LoaderCircleIcon className="animate-spin" /> : <PlayIcon />}
            </Button>
          </IconButtonTooltip>
        )}
        <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Delete node">
          <Button
            variant="ghost"
            size="icon-sm"
            className="nodrag"
            aria-label="Delete node"
            onClick={() => void dispatch({ name: "removeNodes", input: { ids: [node.id] } })}
            disabled={isRunning}
          >
            <Trash2Icon />
          </Button>
        </IconButtonTooltip>
      </header>
      <div className="relative" style={{ height: portsHeight }}>
        {inputs.map((port, index) => (
          <PortLabel key={`in-${port.id}`} label={port.label} type={port.type} index={index} side="left" />
        ))}
        {outputs.map((port, index) => (
          <PortLabel key={`out-${port.id}`} label={port.label} type={port.type} index={index} side="right" />
        ))}
      </div>
      {inputs.map((port, index) => (
        <Handle
          key={`handle-in-${port.id}`}
          id={port.id}
          type="target"
          position={Position.Left}
          style={{ top: HEADER_HEIGHT + 4 + index * PORT_ROW_HEIGHT + PORT_ROW_HEIGHT / 2, borderColor: PORT_COLOR_VARIABLE[port.type] }}
          aria-label={`${port.label} input`}
        />
      ))}
      {outputs.map((port, index) => (
        <Handle
          key={`handle-out-${port.id}`}
          id={port.id}
          type="source"
          position={Position.Right}
          style={{ top: HEADER_HEIGHT + 4 + index * PORT_ROW_HEIGHT + PORT_ROW_HEIGHT / 2, borderColor: PORT_COLOR_VARIABLE[port.type] }}
          aria-label={`${port.label} output`}
        />
      ))}
      <div className="flex flex-1 flex-col px-3 pb-3">
        <div ref={contentRef} className="flex flex-col gap-2">
          {children}
        </div>
      </div>
    </div>
  );
}

/*
  The node's name: the one the person gave it, else its kind. Double-click
  to rename; an empty name goes back to the kind.
*/
function NodeTitle({ node }: { node: FlowNode }) {
  const { dispatch } = useFlowEditor();
  const kindLabel = FLOW_NODE_SPECS[node.kind].label;
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return (
      <span
        className="flex-1 truncate text-sm font-medium"
        title={node.title === undefined ? "Double-click to rename" : `${kindLabel}. Double-click to rename`}
        onDoubleClick={() => setDraft(node.title ?? kindLabel)}
      >
        {node.title ?? kindLabel}
      </span>
    );
  }
  function commit() {
    const title = (draft ?? "").trim();
    setDraft(null);
    if (title !== (node.title ?? kindLabel)) {
      void dispatch({ name: "renameNode", input: { id: node.id, title: title === kindLabel ? "" : title } });
    }
  }
  return (
    <input
      autoFocus
      className="nodrag h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-sm font-medium outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      aria-label="Node name"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          commit();
        }
        if (event.key === "Escape") {
          setDraft(null);
        }
      }}
    />
  );
}

export function isBypassableNode(node: FlowNode): boolean {
  return isRunnableKind(node.kind);
}

function PortLabel({
  label,
  type,
  index,
  side,
}: {
  label: string;
  type: FlowPortType;
  index: number;
  side: "left" | "right";
}) {
  return (
    <span
      className={cn(
        "absolute flex items-center font-mono text-2xs tracking-wide uppercase",
        side === "left" ? "left-3" : "right-3",
      )}
      style={{ top: 4 + index * PORT_ROW_HEIGHT, height: PORT_ROW_HEIGHT, color: PORT_COLOR_VARIABLE[type] }}
    >
      {label}
    </span>
  );
}

/*
  The card's corner is a circle of radius 20 (--flow-node-radius) and the
  content panel inside it a circle of radius 8, inset by the 12px padding,
  so both share one center 20px in from the corner. The arc shares that
  center too, with a radius halfway between the two: it sits in the
  padding, split evenly between the panel's corner and the card's edge.
  The box's top-left is that shared center.
*/
const CARD_CORNER_RADIUS = 20;
const PANEL_CORNER_RADIUS = 8;
const BODY_BOTTOM_PADDING = 12;
const RESIZE_ARC_RADIUS = (CARD_CORNER_RADIUS + PANEL_CORNER_RADIUS) / 2;
const RESIZE_ARC_BOX = CARD_CORNER_RADIUS;

/*
  The natural height of the node's content, so a resize can't go below it.
*/
function useContentHeight(): [(element: HTMLDivElement | null) => void, number | null] {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    if (element === null) {
      return;
    }
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, height];
}

function ResizeArc() {
  const radius = RESIZE_ARC_RADIUS;
  const startAngle = (8 * Math.PI) / 180;
  const endAngle = (82 * Math.PI) / 180;
  const start = { x: radius * Math.cos(startAngle), y: radius * Math.sin(startAngle) };
  const end = { x: radius * Math.cos(endAngle), y: radius * Math.sin(endAngle) };
  const arc = `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  return (
    <svg
      width={RESIZE_ARC_BOX}
      height={RESIZE_ARC_BOX}
      viewBox={`0 0 ${RESIZE_ARC_BOX} ${RESIZE_ARC_BOX}`}
      aria-hidden="true"
      className="overflow-visible"
    >
      {/* A wide invisible stroke makes the arc easy to grab. */}
      <path d={arc} fill="none" stroke="transparent" strokeWidth={10} className="pointer-events-auto cursor-nwse-resize" />
      <path
        d={arc}
        fill="none"
        strokeWidth={2.5}
        strokeLinecap="round"
        className="pointer-events-none stroke-muted-foreground/50 transition-colors group-hover/resize:stroke-foreground"
      />
    </svg>
  );
}
