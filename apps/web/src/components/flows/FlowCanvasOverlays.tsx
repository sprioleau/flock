"use client";

import {
  getBezierPath,
  Position,
  useInternalNode,
  ViewportPortal,
  type ConnectionLineComponentProps,
} from "@xyflow/react";
import { createContext, useContext } from "react";
import { findNode, findPort, type FlowEdge } from "@flock/flows";
import type { AlignmentGuide } from "./flow-alignment";
import { useFlowEditor } from "./flow-editor-context";
import { PORT_COLOR_VARIABLE } from "./FlowNodeCard";
import type { FlowCanvasNode } from "./FlowNodes";

/*
  A wire picked up off an input: the line is drawn from its source, as if
  the loose end were following the pointer.
*/
export const PickedWireContext = createContext<FlowEdge | null>(null);

/*
  The wire you're dragging out, drawn in its port's color and dashes from
  the moment it leaves the terminal, the same as it will look once
  connected.
*/
export function FlowConnectionLine({
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  toPosition,
  fromNode,
  fromHandle,
}: ConnectionLineComponentProps<FlowCanvasNode>) {
  const { graph } = useFlowEditor();
  const picked = useContext(PickedWireContext);
  const pickedSource = useInternalNode(picked?.source ?? fromNode.id);
  const pickedHandle =
    picked === null
      ? undefined
      : pickedSource?.internals.handleBounds?.source?.find((handle) => handle.id === picked.sourceHandle);
  if (picked !== null && pickedSource !== undefined && pickedHandle !== undefined) {
    const [pickedPath] = getBezierPath({
      sourceX: pickedSource.internals.positionAbsolute.x + pickedHandle.x + pickedHandle.width / 2,
      sourceY: pickedSource.internals.positionAbsolute.y + pickedHandle.y + pickedHandle.height / 2,
      sourcePosition: Position.Right,
      targetX: toX,
      targetY: toY,
      targetPosition: Position.Left,
    });
    return (
      <path
        d={pickedPath}
        fill="none"
        className="flow-connection-line"
        style={{ stroke: PORT_COLOR_VARIABLE[picked.portType], strokeWidth: 2 }}
      />
    );
  }
  const flowNode = findNode({ graph, nodeId: fromNode.id });
  const port =
    flowNode === undefined || fromHandle.id === null || fromHandle.id === undefined
      ? undefined
      : findPort({
          graph,
          node: flowNode,
          portId: fromHandle.id,
          direction: fromHandle.type === "source" ? "output" : "input",
        });
  const [path] = getBezierPath({
    sourceX: fromX,
    sourceY: fromY,
    sourcePosition: fromPosition,
    targetX: toX,
    targetY: toY,
    targetPosition: toPosition,
  });
  return (
    <path
      d={path}
      fill="none"
      className="flow-connection-line"
      style={{ stroke: PORT_COLOR_VARIABLE[port?.type ?? "text"], strokeWidth: 2 }}
    />
  );
}

/*
  Shift-drag guide lines, in canvas coordinates so they pan and zoom with
  the nodes.
*/
export function FlowAlignmentGuides({ guides }: { guides: readonly AlignmentGuide[] }) {
  if (guides.length === 0) {
    return null;
  }
  return (
    <ViewportPortal>
      {guides.map((guide) => (
        <div
          key={`${guide.axis}-${guide.at}`}
          className="flow-alignment-guide pointer-events-none absolute top-0 left-0"
          data-testid={`flow-alignment-guide-${guide.axis}`}
          style={
            guide.axis === "x"
              ? { transform: `translate(${guide.at}px, ${guide.from}px)`, width: 1, height: guide.to - guide.from }
              : { transform: `translate(${guide.from}px, ${guide.at}px)`, width: guide.to - guide.from, height: 1 }
          }
        />
      ))}
    </ViewportPortal>
  );
}
