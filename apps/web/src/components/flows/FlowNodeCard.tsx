"use client";

import { Handle, NodeResizeControl, Position } from "@xyflow/react";
import { ImageIcon, LoaderCircleIcon, PaletteIcon, PlayIcon, Trash2Icon, TypeIcon } from "lucide-react";
import type { ReactNode } from "react";
import { FLOW_NODE_SPECS, type FlowNode, type FlowPortType } from "@flock/flows";
import { Button } from "@/components/ui/button";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { cn } from "@/lib/utils";
import { useFlowEditor } from "./flow-editor-context";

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

const NODE_ICONS = {
  text: TypeIcon,
  image: ImageIcon,
  brand: PaletteIcon,
} as const;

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
  const { dispatch, runNode, runningNodeIds, queuedNodeIds, isRunInProgress } = useFlowEditor();
  const spec = FLOW_NODE_SPECS[node.kind];
  const Icon = NODE_ICONS[node.kind];
  const isRunning = runningNodeIds.has(node.id);
  const isQueued = queuedNodeIds.has(node.id);
  const accent = PORT_COLOR_VARIABLE[spec.outputs[0]?.type ?? "text"];
  const portRowCount = Math.max(spec.inputs.length, spec.outputs.length);

  return (
    <div
      className={cn(
        "flex min-h-full flex-col rounded-[var(--flow-node-radius)] border bg-card text-card-foreground shadow-sm transition-shadow",
        isRunning && "flow-node-running",
        isQueued && "flow-node-queued",
        isSelected && !isRunning && "flow-node-selected",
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
        minHeight={120}
        position="bottom-right"
        /*
          The grip is one arc that follows the card's rounded corner just
          outside it, so it reads as "this corner moves" and never covers
          content. Only the arc takes the pointer; see ResizeArc.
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
        <IconButtonTooltip label="Drag to resize" side="right">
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
        <Icon className="size-4 shrink-0" style={{ color: accent }} aria-hidden="true" />
        <span className="flex-1 truncate text-sm font-medium">{spec.label}</span>
        {isQueued && (
          <span className="rounded-full border px-2 py-0.5 font-mono text-[10px] text-muted-foreground">queued</span>
        )}
        {isRunnable && (
          <IconButtonTooltip label={isRunning ? "Running" : "Run to here"}>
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
        <IconButtonTooltip label="Delete node">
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
      <div className="relative" style={{ height: portRowCount * PORT_ROW_HEIGHT + 8 }}>
        {spec.inputs.map((port, index) => (
          <PortLabel key={`in-${port.id}`} label={port.label} type={port.type} index={index} side="left" />
        ))}
        {spec.outputs.map((port, index) => (
          <PortLabel key={`out-${port.id}`} label={port.label} type={port.type} index={index} side="right" />
        ))}
      </div>
      {spec.inputs.map((port, index) => (
        <Handle
          key={`handle-in-${port.id}`}
          id={port.id}
          type="target"
          position={Position.Left}
          style={{ top: HEADER_HEIGHT + 4 + index * PORT_ROW_HEIGHT + PORT_ROW_HEIGHT / 2, borderColor: PORT_COLOR_VARIABLE[port.type] }}
          aria-label={`${port.label} input`}
        />
      ))}
      {spec.outputs.map((port, index) => (
        <Handle
          key={`handle-out-${port.id}`}
          id={port.id}
          type="source"
          position={Position.Right}
          style={{ top: HEADER_HEIGHT + 4 + index * PORT_ROW_HEIGHT + PORT_ROW_HEIGHT / 2, borderColor: PORT_COLOR_VARIABLE[port.type] }}
          aria-label={`${port.label} output`}
        />
      ))}
      <div className="flex flex-1 flex-col gap-2 px-3 pb-3">{children}</div>
    </div>
  );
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
        "absolute flex items-center font-mono text-[11px] tracking-wide uppercase",
        side === "left" ? "left-3" : "right-3",
      )}
      style={{ top: 4 + index * PORT_ROW_HEIGHT, height: PORT_ROW_HEIGHT, color: PORT_COLOR_VARIABLE[type] }}
    >
      {label}
    </span>
  );
}

/*
  The card corner is a circle of radius --flow-node-radius (20px). The arc
  shares its center (the box's top-left) and sits RESIZE_ARC_GAP outside the border, drawn over
  the middle of the quarter turn. The box overhangs the card's corner by
  RESIZE_ARC_OVERHANG so the arc lands in the margin.
*/
const CARD_CORNER_RADIUS = 20;
const RESIZE_ARC_GAP = 5;
const RESIZE_ARC_OVERHANG = 10;
const RESIZE_ARC_BOX = CARD_CORNER_RADIUS + RESIZE_ARC_OVERHANG;

function ResizeArc() {
  const radius = CARD_CORNER_RADIUS + RESIZE_ARC_GAP;
  const startAngle = (12 * Math.PI) / 180;
  const endAngle = (78 * Math.PI) / 180;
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
      <path d={arc} fill="none" stroke="transparent" strokeWidth={12} className="pointer-events-auto cursor-nwse-resize" />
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
