"use client";

import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from "@xyflow/react";
import type { FlowPortType } from "@flock/flows";
import { PORT_COLOR_VARIABLE } from "./FlowNodeCard";

/*
  A wire. One that carries a list is drawn as its usual dashed line on top
  of a wider, faint solid band of the same color, with the count on both
  ends: what leaves the source and what arrives after the receiving node's
  switches, so you can see at a glance what a node is about to receive.
*/

export type FlowEdgeData = {
  portType: FlowPortType;
  sourceCount: number;
  targetCount: number;
};

export type FlowCanvasEdge = Edge<FlowEdgeData, "flow">;

const BADGE_OFFSET = 22;
const SHORT_WIRE_LENGTH = 110;
const LIST_BAND_EXTRA_WIDTH = 6;

export function FlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
  markerEnd,
}: EdgeProps<FlowCanvasEdge>) {
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const color = PORT_COLOR_VARIABLE[data?.portType ?? "text"];
  const isList = (data?.sourceCount ?? 1) > 1 || (data?.targetCount ?? 1) > 1;
  const strokeWidth = selected ? 3 : 2;
  return (
    <>
      {isList && (
        /* The faint band under the dashes, on exactly the same path. */
        <path
          d={path}
          fill="none"
          className="flow-edge-list-band pointer-events-none"
          style={{ stroke: color, strokeWidth: strokeWidth + LIST_BAND_EXTRA_WIDTH }}
          data-testid={`flow-edge-band-${id}`}
        />
      )}
      <BaseEdge id={id} path={path} style={{ stroke: color, strokeWidth }} markerEnd={markerEnd} />
      {isList && data !== undefined && (
        <EdgeLabelRenderer>
          {targetX - sourceX < SHORT_WIRE_LENGTH ? (
            /*
              Nodes side by side leave no room for two badges, so one sits
              mid-wire: "5" or, after switches, "5 → 4".
            */
            <CountBadge
              x={labelX}
              y={labelY}
              label={data.sourceCount === data.targetCount ? `${data.sourceCount}` : `${data.sourceCount} → ${data.targetCount}`}
              edgeId={id}
              end="middle"
            />
          ) : (
            <>
              <CountBadge x={sourceX + BADGE_OFFSET} y={sourceY} label={`${data.sourceCount}`} edgeId={id} end="source" />
              <CountBadge x={targetX - BADGE_OFFSET} y={targetY} label={`${data.targetCount}`} edgeId={id} end="target" />
            </>
          )}
        </EdgeLabelRenderer>
      )}
    </>
  );
}

function CountBadge({
  x,
  y,
  label,
  edgeId,
  end,
}: {
  x: number;
  y: number;
  label: string;
  edgeId: string;
  end: "source" | "target" | "middle";
}) {
  return (
    <span
      className="flow-count-badge pointer-events-none absolute flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-semibold tabular-nums"
      style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
      data-testid={`flow-edge-count-${edgeId}-${end}`}
      aria-label={`${label} items`}
    >
      {label}
    </span>
  );
}

export const FLOW_EDGE_TYPES = { flow: FlowEdge };
