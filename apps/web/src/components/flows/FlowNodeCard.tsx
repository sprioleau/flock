"use client";

import { Handle, NodeResizeControl, Position } from "@xyflow/react";
import { ImageIcon, LoaderCircleIcon, MoveDiagonal2Icon, PaletteIcon, PlayIcon, Trash2Icon, TypeIcon } from "lucide-react";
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
        "flex h-full flex-col rounded-[var(--flow-node-radius)] border bg-card text-card-foreground shadow-sm transition-shadow",
        isRunning && "flow-node-running",
        isQueued && "flow-node-queued",
        isSelected && !isRunning && "ring-2 ring-primary/40",
      )}
      style={{
        width: node.size?.width ?? FLOW_NODE_DEFAULT_WIDTH,
        minHeight: node.size?.height,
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
          The grip sits centered on the card's corner point, in the empty
          space the rounded corner leaves, so it never covers content.
        */
        className="group/resize flex items-center justify-center !border-0 !bg-transparent"
        style={{ width: 20, height: 20, transform: "translate(-50%, -50%)", cursor: "nwse-resize" }}
        onResizeEnd={(_event, params) => {
          void dispatch({
            name: "resizeNode",
            input: { id: node.id, size: { width: Math.round(params.width), height: Math.round(params.height) } },
          });
        }}
      >
        <MoveDiagonal2Icon
          aria-hidden="true"
          className="size-3 text-muted-foreground/60 transition-colors group-hover/resize:text-foreground"
        />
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
