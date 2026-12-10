"use client";

import "@xyflow/react/dist/style.css";
import "./flows.css";
import { api } from "@convex/_generated/api";
import posthog from "posthog-js";
import type { Id } from "@convex/_generated/dataModel";
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStoreApi,
  type Connection,
  type NodeChange,
  type OnNodeDrag,
} from "@xyflow/react";
import { useMutation, useQuery } from "convex/react";
import { ArrowLeftIcon, LoaderCircleIcon, PlayIcon } from "lucide-react";
import Link from "next/link";
import { InlineRename } from "@/components/rename/InlineRename";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  findDropTargetGroup,
  fitGroupFrame,
  getGroupMemberIds,
  isGroupNode,
  planGroupChangesAfterDrag,
  planGroupForNewNodes,
  type FlowBox,
  type FlowGroupUpdate,
  type FlowNode,
  copyFlowNodes,
  dispatchFlowAction,
  estimateEdgeItemCount,
  FLOW_CLIPBOARD_MARKER,
  parseFlowClipboard,
  prepareFlowPaste,
  type FlowClipboard,
  estimatePlanCost,
  estimateWireCount,
  findNode,
  FLOW_GRID_SIZE,
  FLOW_NODE_SPECS,
  layoutFlowGraph,
  placeNewNode,
  planRun,
  planRunAll,
  validateConnection,
  type FlowActionName,
  type FlowEdge as FlowEdgeRecord,
  type FlowGraph,
  type FlowNodeKind,
  type RunCostEstimate,
} from "@flock/flows";
import { Button } from "@/components/ui/button";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { ImageLightbox } from "@/components/ui/image-lightbox";
import { toast } from "@/components/ui/toast";
import { FlowCanvasControls, FLOW_FIT_VIEW_OPTIONS } from "./FlowCanvasControls";
import { FlowEditorContext, type FlowEditorContextValue } from "./flow-editor-context";
import { FLOW_EDGE_TYPES, type FlowCanvasEdge } from "./FlowEdge";
import { FLOW_NODE_DEFAULT_WIDTH } from "./FlowNodeCard";
import { RunConfirmDialog } from "./RunConfirmDialog";
import { FLOW_NODE_TYPES } from "./flow-node-types";
import { isBypassableNode } from "./FlowNodeCard";
import type { FlowCanvasNode } from "./FlowNodes";
import { FlowPropertiesPanel } from "./FlowPropertiesPanel";
import { useFlowsDebugMode } from "./use-flows-debug-mode";
import { useSessionId } from "./use-session-id";
import { useSnapToGrid } from "./use-snap-to-grid";
import { EXPIRED_DESCRIPTION, getExpiredTitle } from "@/lib/unclaimed-work";
import { FLOW_TOOLTIP_DELAY_MS } from "./flow-tooltip";
import { computeAlignmentSnap, type AlignmentGuide } from "./flow-alignment";
import { FlowNodeRail, RAIL_DRAG_TYPE } from "./FlowNodeRail";
import { FlowAlignmentGuides, FlowConnectionLine, PickedWireContext } from "./FlowCanvasOverlays";
import { FlowContextMenu, type FlowContextMenuState } from "./FlowContextMenu";


/*
  How close, in screen pixels, a Shift-dragged node has to come to line up.
*/
const ALIGN_THRESHOLD_PX = 8;

/*
  Where a paste with nothing to anchor to lands, relative to the copy.
*/
const PASTE_OFFSET = 40;

/*
  How far outside an input's dot a picked-up wire can be let go and still
  land on it, in screen pixels.
*/
const DROP_SLACK_PX = 12;

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return (
    element !== null &&
    typeof element.tagName === "string" &&
    (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
  );
}

/*
  The Flows editor: a full-bleed React Flow canvas over one persisted flow.

  Convex is the source of truth. The canvas keeps a local copy of node
  positions only so dragging stays smooth; everything else (adding,
  connecting, editing, deleting) goes through `flows.dispatch`, which runs
  the shared @flock/flows actions. Runs go through /api/flows/run.
*/


/*
  Starting sizes for nodes that aren't the usual card.
*/
const DEFAULT_NODE_SIZES: Partial<Record<FlowNodeKind, { width: number; height?: number }>> = {
  note: { width: 240 },
  group: { width: 640, height: 400 },
};

export function FlowEditor({ flowKey }: { flowKey: string }) {
  /*
    The server only returns a flow to its owner, who is named by the signed
    in identity or, before sign-in, by this browser's session id. Wait for
    the session id so the first read is not answered as "not yours".
  */
  const sessionId = useSessionId();
  const flow = useQuery(api.flows.getFlow, sessionId === null ? "skip" : { flowKey, sessionId });
  if (flow === undefined) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading flow…</div>;
  }
  if (flow === null) {
    return <MissingFlow flowKey={flowKey} />;
  }
  return (
    <ReactFlowProvider>
      <FlowCanvas flowKey={flowKey} flowId={flow.flowId} title={flow.title} graph={flow.graph as FlowGraph} />
    </ReactFlowProvider>
  );
}

function toCanvasNodes({
  graph,
  previousNodes,
  addedNodeId,
  pastedNodeIds,
}: {
  graph: FlowGraph;
  previousNodes: FlowCanvasNode[];
  /*
    A node just added from the toolbar starts selected, like a duplicate in
    a design tool, so the next one lands beside it.
  */
  addedNodeId?: string | null;
  /*
    Nodes just pasted or duplicated start selected too, so they can be
    moved or copied again straight away.
  */
  pastedNodeIds?: ReadonlySet<string>;
}): FlowCanvasNode[] {
  const previousById = new Map(previousNodes.map((node) => [node.id, node]));
  return graph.nodes.map((flowNode) => {
    const previous = previousById.get(flowNode.id);
    const isDragging = previous?.dragging === true;
    /*
      While a resize is in progress React Flow owns the size and updates it
      every frame; the saved size only takes over again once it is stored.
    */
    const isResizing = previous?.resizing === true;
    const defaults = DEFAULT_NODE_SIZES[flowNode.kind];
    const width = isResizing ? previous.width : (flowNode.size?.width ?? defaults?.width ?? FLOW_NODE_DEFAULT_WIDTH);
    const height = isResizing ? previous.height : (flowNode.size?.height ?? defaults?.height);
    return {
      id: flowNode.id,
      type: flowNode.kind,
      position: isDragging ? previous.position : flowNode.position,
      data: { flowNode },
      selected: previous?.selected ?? (flowNode.id === addedNodeId || pastedNodeIds?.has(flowNode.id) === true),
      dragging: isDragging,
      resizing: isResizing,
      /*
        A group sits behind everything so the nodes inside stay clickable.
      */
      ...(flowNode.kind === "group" ? { zIndex: -1 } : {}),
      /*
        React Flow keeps a node hidden until it has measured it; dropping
        `measured` on every rebuild would hide the whole canvas.
      */
      ...(previous?.measured === undefined ? {} : { measured: previous.measured }),
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
    };
  });
}

function FlowCanvas({
  flowKey,
  flowId,
  title,
  graph,
}: {
  flowKey: string;
  flowId: Id<"flows">;
  title: string;
  graph: FlowGraph;
}) {
  const reactFlow = useReactFlow();
  const reactFlowStore = useStoreApi<FlowCanvasNode, FlowCanvasEdge>();
  /*
    The server checks the flow is the caller's: by signed-in identity, or
    before sign-in by this session id (also part of the getFlow query key).
  */
  const sessionId = useSessionId();
  /*
    Optimistic updates run the SAME @flock/flows action locally, so the
    canvas moves instantly and the server confirms with an identical patch.
  */
  const dispatchMutation = useMutation(api.flows.dispatch).withOptimisticUpdate((localStore, args) => {
    if (sessionId === null) {
      return;
    }
    const current = localStore.getQuery(api.flows.getFlow, { flowKey, sessionId });
    if (current === undefined || current === null) {
      return;
    }
    const result = dispatchFlowAction({
      graph: current.graph as FlowGraph,
      name: args.name,
      input: args.input,
      caller: { kind: "human" },
    });
    if (result.isOk) {
      localStore.setQuery(api.flows.getFlow, { flowKey, sessionId }, { ...current, graph: result.graph });
    }
  });
  const renameFlow = useMutation(api.flows.renameFlow);
  const isDebugEnabled = useFlowsDebugMode();
  /*
    Local node state only matters while dragging and for selection; the
    server graph wins for everything else, so nodes are derived each render.
  */
  const [localNodes, setLocalNodes] = useState<FlowCanvasNode[]>([]);
  const [addedNodeId, setAddedNodeId] = useState<string | null>(null);
  const [pastedNodeIds, setPastedNodeIds] = useState<ReadonlySet<string>>(new Set());
  const nodes = useMemo(
    () => toCanvasNodes({ graph, previousNodes: localNodes, addedNodeId, pastedNodeIds }),
    [graph, localNodes, addedNodeId, pastedNodeIds],
  );
  const nodesRef = useRef(nodes);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);
  const isShiftDownRef = useRef(false);
  /*
    Shift on empty canvas draws a selection box; Shift on a node must stay
    free for Shift-drag alignment, so the box key is off while over a node.
  */
  const [isPointerOverNode, setIsPointerOverNode] = useState(false);
  /*
    Wires hidden for a moment: those of nodes being duplicated by drag, and
    a wire picked up off an input.
  */
  const [hiddenEdgeIds, setHiddenEdgeIds] = useState<ReadonlySet<string>>(new Set());
  /*
    The group under nodes being dragged, lit up as the place they'll land.
  */
  const [dropGroupId, setDropGroupId] = useState<string | null>(null);
  const displayedNodes = useMemo(
    () =>
      dropGroupId === null
        ? nodes
        : nodes.map((node) =>
            node.id === dropGroupId
              ? { ...node, className: [node.className, "flow-group-drop"].filter(Boolean).join(" ") }
              : node,
          ),
    [nodes, dropGroupId],
  );
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<ReadonlySet<string>>(new Set());
  const [runningNodeIds, setRunningNodeIds] = useState<ReadonlySet<string>>(new Set());
  const [isLocked, setIsLocked] = useState(false);
  const { isSnapEnabled, setIsSnapEnabled } = useSnapToGrid();
  const [isArranging, setIsArranging] = useState(false);
  const [lightbox, setLightbox] = useState<{ imageUrl: string; title: string } | null>(null);
  const graphRef = useRef(graph);
  useEffect(() => {
    graphRef.current = graph;
  }, [graph]);

  const dispatch = useCallback(
    async ({ name, input }: { name: FlowActionName; input: unknown }) => {
      /*
        Mint ids here so the optimistic copy and the server agree on them.
      */
      const needsId = (name === "addNode" || name === "connect") && typeof input === "object" && input !== null;
      const inputWithId = needsId ? { id: crypto.randomUUID(), ...(input as object) } : input;
      try {
        const result = await dispatchMutation({
          flowId,
          name,
          input: inputWithId,
          ...(sessionId === null ? {} : { sessionId }),
        });
        if (!result.isOk) {
          toast.error(result.message);
        }
        return result.isOk;
      } catch {
        toast.error("That change didn't save. Try again.");
        return false;
      }
    },
    [dispatchMutation, flowId, sessionId],
  );

  const updateNodeData = useCallback(
    async ({ nodeId, patch }: { nodeId: string; patch: Record<string, unknown> }) => {
      const node = findNode({ graph: graphRef.current, nodeId });
      if (node === undefined) {
        return false;
      }
      return dispatch({ name: "updateNodeData", input: { id: nodeId, data: { ...node.data, ...patch } } });
    },
    [dispatch],
  );

  const [queuedNodeIds, setQueuedNodeIds] = useState<ReadonlySet<string>>(new Set());
  const [pendingRun, setPendingRun] = useState<{ plan: string[]; estimate: RunCostEstimate } | null>(null);

  /*
    Run steps one at a time, upstream first. Steps still waiting show as
    queued; the one in flight glows and the edges feeding it animate toward
    it. The first failure stops the rest, since later steps depend on it.
  */
  const runPlan = useCallback(
    async (plan: string[]) => {
      setQueuedNodeIds(new Set(plan));
      try {
        for (const stepNodeId of plan) {
          setQueuedNodeIds((current) => {
            const next = new Set(current);
            next.delete(stepNodeId);
            return next;
          });
          setRunningNodeIds((current) => new Set(current).add(stepNodeId));
          try {
            const response = await fetch("/api/flows/run", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ flowId, nodeId: stepNodeId }),
            });
            if (!response.ok) {
              const body = (await response.json().catch(() => null)) as { message?: string } | null;
              toast.error(body?.message ?? "The run didn't finish. Try again.");
              return;
            }
            posthog.capture("flow_step_run");
          } catch {
            toast.error("The run didn't finish. Check your connection and try again.");
            return;
          } finally {
            setRunningNodeIds((current) => {
              const next = new Set(current);
              next.delete(stepNodeId);
              return next;
            });
          }
        }
      } finally {
        setQueuedNodeIds(new Set());
      }
    },
    [flowId],
  );

  /*
    Before anything spends credits: a step over the 16-run limit stops the
    plan, and a plan where any step runs more than once asks first, showing
    the multiplication. A plain one-run-per-step plan just runs.
  */
  const requestRun = useCallback(
    async (plan: string[]) => {
      if (plan.length === 0) {
        toast.info("Nothing to run yet. Write a Prompt or wire one into Generate image first.");
        return;
      }
      const estimate = estimatePlanCost({ graph: graphRef.current, plan });
      const overLimitId = estimate.overLimitNodeIds[0];
      if (overLimitId !== undefined) {
        const line = estimate.lines.find((candidate) => candidate.nodeId === overLimitId);
        const node = findNode({ graph: graphRef.current, nodeId: overLimitId });
        toast.error(
          `${node === undefined ? "A step" : FLOW_NODE_SPECS[node.kind].label} would run ${line?.runs ?? "too many"} times, over the limit of 16. Switch some items off.`,
        );
        return;
      }
      if (estimate.lines.some((line) => line.runs > 1)) {
        setPendingRun({ plan, estimate });
        return;
      }
      await runPlan(plan);
    },
    [runPlan],
  );

  const runNode = useCallback(
    async (nodeId: string) => {
      try {
        await requestRun(planRun({ graph: graphRef.current, nodeId }));
      } catch {
        toast.error("This flow has a loop, so it can't run.");
      }
    },
    [requestRun],
  );

  const runFlow = useCallback(async () => {
    let plan: string[];
    try {
      plan = planRunAll(graphRef.current);
    } catch {
      toast.error("This flow has a loop, so it can't run.");
      return;
    }
    await requestRun(plan);
  }, [requestRun]);

  /*
    Clean up: arrange the flow into columns (see layoutFlowGraph), using
    each node's measured size, and glide the nodes into place.
  */
  const cleanUp = useCallback(() => {
    const sizes = Object.fromEntries(
      reactFlow.getNodes().map((node) => [
        node.id,
        { width: node.measured?.width ?? 320, height: node.measured?.height ?? 200 },
      ]),
    );
    const positions = layoutFlowGraph({ graph: graphRef.current, sizes });
    const moves = graphRef.current.nodes
      .filter((node) => {
        const next = positions[node.id];
        return next !== undefined && (next.x !== node.position.x || next.y !== node.position.y);
      })
      .map((node) => ({ id: node.id, position: positions[node.id] }));
    if (moves.length === 0) {
      void reactFlow.fitView(FLOW_FIT_VIEW_OPTIONS);
      return;
    }
    setIsArranging(true);
    void dispatch({ name: "moveNodes", input: { moves } });
    window.setTimeout(() => {
      setIsArranging(false);
      void reactFlow.fitView(FLOW_FIT_VIEW_OPTIONS);
    }, 450);
  }, [dispatch, reactFlow]);

  /*
    Every node's box as drawn right now, measured sizes included; groups
    use these to decide who is inside them.
  */
  const currentBoxes = useCallback(
    (overrides?: ReadonlyMap<string, { x: number; y: number }>): Record<string, FlowBox> =>
      Object.fromEntries(
        reactFlow.getNodes().map((node) => {
          const position = overrides?.get(node.id) ?? node.position;
          return [
            node.id,
            {
              x: position.x,
              y: position.y,
              width: node.measured?.width ?? node.width ?? FLOW_NODE_DEFAULT_WIDTH,
              height: node.measured?.height ?? node.height ?? 240,
            },
          ];
        }),
      ),
    [reactFlow],
  );

  const applyGroupUpdates = useCallback(
    async (updates: readonly FlowGroupUpdate[]) => {
      for (const update of updates) {
        await dispatch({ name: "setGroup", input: update });
      }
    },
    [dispatch],
  );

  /*
    New nodes made inside a group join it, and the group grows to hold
    them. `added` are the nodes about to be saved, with estimated sizes.
  */
  const joinGroupsForNewNodes = useCallback(
    (added: readonly { node: FlowNode; box: FlowBox }[]) => {
      if (added.length === 0) {
        return [];
      }
      const addedIds = new Set(added.map((entry) => entry.node.id));
      const graphWithNew: FlowGraph = {
        nodes: [...graphRef.current.nodes.filter((node) => !addedIds.has(node.id)), ...added.map((entry) => entry.node)],
        edges: graphRef.current.edges,
      };
      return planGroupForNewNodes({
        graph: graphWithNew,
        newIds: [...addedIds],
        boxes: { ...currentBoxes(), ...Object.fromEntries(added.map((entry) => [entry.node.id, entry.box])) },
      });
    },
    [currentBoxes],
  );

  /*
    Dragging a Group brings along its members.
  */
  const groupDragRef = useRef<{
    start: Map<string, { x: number; y: number }>;
    followers: Map<string, { x: number; y: number }>;
  } | null>(null);

  const startGroupDrag = useCallback(
    (draggedNodes: FlowCanvasNode[]) => {
      const positionById = new Map(reactFlow.getNodes().map((node) => [node.id, node.position]));
      const draggedIds = new Set(draggedNodes.map((node) => node.id));
      const followers = new Map<string, { x: number; y: number }>();
      const boxes = currentBoxes();
      for (const group of draggedNodes.filter((node) => node.type === "group")) {
        for (const memberId of getGroupMemberIds({ graph: graphRef.current, groupId: group.id, boxes })) {
          const position = positionById.get(memberId);
          if (!draggedIds.has(memberId) && position !== undefined) {
            followers.set(memberId, position);
          }
        }
      }
      if (followers.size === 0) {
        return null;
      }
      return { start: new Map(draggedNodes.map((node) => [node.id, node.position])), followers };
    },
    [currentBoxes, reactFlow],
  );

  function followGroupDrag(draggedNodes: FlowCanvasNode[]): Map<string, { x: number; y: number }> {
    const drag = groupDragRef.current;
    const moved = new Map<string, { x: number; y: number }>();
    const lead = draggedNodes.find((node) => drag?.start.has(node.id));
    const leadStart = lead === undefined ? undefined : drag?.start.get(lead.id);
    if (drag === null || lead === undefined || leadStart === undefined) {
      return moved;
    }
    const deltaX = lead.position.x - leadStart.x;
    const deltaY = lead.position.y - leadStart.y;
    for (const [id, position] of drag.followers) {
      moved.set(id, { x: position.x + deltaX, y: position.y + deltaY });
    }
    return moved;
  }

  /*
    B bypasses the selected steps, or turns them back on.
  */
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target !== null && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if (isTyping || event.metaKey || event.ctrlKey || event.altKey || event.key.toLowerCase() !== "b") {
        return;
      }
      const selected = reactFlow
        .getNodes()
        .filter((node) => node.selected)
        .map((node) => findNode({ graph: graphRef.current, nodeId: node.id }))
        .filter((node) => node !== undefined && isBypassableNode(node));
      if (selected.length === 0) {
        return;
      }
      event.preventDefault();
      const shouldBypass = selected.some((node) => node?.isBypassed !== true);
      for (const node of selected) {
        if (node !== undefined) {
          void dispatch({ name: "setBypass", input: { id: node.id, isBypassed: shouldBypass } });
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dispatch, reactFlow]);

  const isRunInProgress = runningNodeIds.size > 0 || queuedNodeIds.size > 0;
  const selectedNode = nodes.filter((node) => node.selected);
  /*
    Notes and Groups edit in place, so selecting one leaves the panel shut.
  */
  const selectedFlowNode =
    selectedNode.length === 1 && selectedNode[0].type !== "note" && selectedNode[0].type !== "group"
      ? selectedNode[0].data.flowNode
      : null;

  const lastAddedNodeIdRef = useRef<string | null>(null);
  const addNodeInGroup = useCallback(
    async ({
      id,
      kind,
      position,
      size,
    }: {
      id: string;
      kind: FlowNodeKind;
      position: { x: number; y: number };
      size: { width: number; height: number };
    }) => {
      const updates =
        kind === "group"
          ? []
          : joinGroupsForNewNodes([
              { node: { id, kind, position, data: {} } as FlowNode, box: { ...position, ...size } },
            ]);
      if (await dispatch({ name: "addNode", input: { id, kind, position } })) {
        await applyGroupUpdates(updates);
      }
    },
    [applyGroupUpdates, dispatch, joinGroupsForNewNodes],
  );
  const addNode = useCallback(
    (kind: FlowNodeKind, droppedAt?: { x: number; y: number }) => {
      const newSize = {
        width: DEFAULT_NODE_SIZES[kind]?.width ?? FLOW_NODE_DEFAULT_WIDTH,
        height: DEFAULT_NODE_SIZES[kind]?.height ?? 240,
      };
      /*
        Dropped from the rail: the node lands under the pointer, held by
        its header.
      */
      if (droppedAt !== undefined) {
        const id = crypto.randomUUID();
        lastAddedNodeIdRef.current = id;
        setAddedNodeId(id);
        setLocalNodes((current) => current.map((node) => ({ ...node, selected: false })));
        const position = { x: Math.round(droppedAt.x - newSize.width / 2), y: Math.round(droppedAt.y - 20) };
        void addNodeInGroup({ id, kind, position, size: newSize });
        return;
      }
      /*
        Like duplicating a frame: the new node goes a gap to the right of
        the node you were on (selected, else the last one added), or below
        it when the right side is out of view. See placeNewNode.
      */
      const canvasNodes = reactFlow.getNodes();
      const boxes = canvasNodes.map((node) => ({
        x: node.position.x,
        y: node.position.y,
        width: node.measured?.width ?? FLOW_NODE_DEFAULT_WIDTH,
        height: node.measured?.height ?? 240,
      }));
      const selectedIds = canvasNodes.filter((node) => node.selected).map((node) => node.id);
      const anchorId =
        selectedIds.length === 1
          ? selectedIds[0]
          : canvasNodes.some((node) => node.id === lastAddedNodeIdRef.current)
            ? lastAddedNodeIdRef.current
            : null;
      const anchorIndex = canvasNodes.findIndex((node) => node.id === anchorId);
      const canvasBounds = document.querySelector(".react-flow")?.getBoundingClientRect();
      const viewTopLeft = reactFlow.screenToFlowPosition({ x: canvasBounds?.left ?? 0, y: canvasBounds?.top ?? 0 });
      const viewBottomRight = reactFlow.screenToFlowPosition({
        x: canvasBounds?.right ?? window.innerWidth,
        y: canvasBounds?.bottom ?? window.innerHeight,
      });
      const position = placeNewNode({
        boxes,
        size: newSize,
        ...(anchorIndex === -1 ? {} : { anchor: boxes[anchorIndex] }),
        view: {
          x: viewTopLeft.x,
          y: viewTopLeft.y,
          width: viewBottomRight.x - viewTopLeft.x,
          height: viewBottomRight.y - viewTopLeft.y,
        },
      });
      const id = crypto.randomUUID();
      lastAddedNodeIdRef.current = id;
      setAddedNodeId(id);
      setLocalNodes((current) => current.map((node) => ({ ...node, selected: false })));
      void addNodeInGroup({ id, kind, position, size: newSize });
      void reactFlow.setCenter(position.x + newSize.width / 2, position.y + newSize.height / 2, {
        duration: 250,
        zoom: reactFlow.getZoom(),
      });
    },
    [addNodeInGroup, reactFlow],
  );

  /*
    Copy, cut, paste and duplicate. Copies also go to the system clipboard
    as text, so they paste into another flow or another tab.
  */
  const pasteCascadeRef = useRef<{ text: string; count: number }>({ text: "", count: 0 });
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  const selectOnly = useCallback((ids: ReadonlySet<string>) => {
    setAddedNodeId(null);
    setPastedNodeIds(ids);
    setLocalNodes((current) => current.map((node) => ({ ...node, selected: ids.has(node.id) })));
  }, []);

  const pasteClipboard = useCallback(
    (clipboard: FlowClipboard, at: { x: number; y: number }) => {
      const paste = prepareFlowPaste({ clipboard, at, makeId: () => crypto.randomUUID() });
      selectOnly(new Set(paste.idMap.values()));
      const updates = joinGroupsForNewNodes(
        paste.nodes.map((pasted) => ({
          node: pasted as FlowNode,
          box: {
            ...pasted.position,
            width: pasted.size?.width ?? FLOW_NODE_DEFAULT_WIDTH,
            height: pasted.size?.height ?? 240,
          },
        })),
      );
      void (async () => {
        if (await dispatch({ name: "pasteNodes", input: { nodes: paste.nodes, edges: paste.edges } })) {
          await applyGroupUpdates(updates);
        }
      })();
    },
    [applyGroupUpdates, dispatch, joinGroupsForNewNodes, selectOnly],
  );

  const selectedNodeIds = useCallback(
    () =>
      reactFlow
        .getNodes()
        .filter((node) => node.selected)
        .map((node) => node.id),
    [reactFlow],
  );

  /*
    Cmd+G wraps the selection in a new group, sized to fit with padding
    and room for its name. Shift+Cmd+G takes selected groups apart and
    leaves their nodes where they are.
  */
  const groupSelection = useCallback(() => {
    const ids = selectedNodeIds().filter((id) => {
      const node = graphRef.current.nodes.find((candidate) => candidate.id === id);
      return node !== undefined && !isGroupNode(node);
    });
    if (ids.length === 0 || isLocked) {
      return false;
    }
    const boxes = currentBoxes();
    const frame = fitGroupFrame({ memberBoxes: ids.flatMap((id) => (boxes[id] === undefined ? [] : [boxes[id]])) });
    const id = crypto.randomUUID();
    setAddedNodeId(id);
    setPastedNodeIds(new Set());
    setLocalNodes((current) => current.map((node) => ({ ...node, selected: false })));
    /*
      A Shift-drag box leaves React Flow's selection rectangle over the
      nodes, where it would take the first click meant for the new
      group's name.
    */
    reactFlowStore.setState({ nodesSelectionActive: false });
    void dispatch({ name: "groupNodes", input: { id, nodeIds: ids, frame } });
    return true;
  }, [currentBoxes, dispatch, isLocked, reactFlowStore, selectedNodeIds]);

  const ungroupSelection = useCallback(() => {
    const groupIds = selectedNodeIds().filter((id) => {
      const node = graphRef.current.nodes.find((candidate) => candidate.id === id);
      return node !== undefined && isGroupNode(node);
    });
    if (groupIds.length === 0 || isLocked) {
      return false;
    }
    for (const id of groupIds) {
      void dispatch({ name: "ungroup", input: { id } });
    }
    return true;
  }, [dispatch, isLocked, selectedNodeIds]);

  /*
    Cmd+D, or Duplicate in the right-click menu: copies of the selection a
    step down and across, selected.
  */
  const duplicateSelection = useCallback(() => {
    if (isLocked) {
      return false;
    }
    const clipboard = copyFlowNodes({ graph: graphRef.current, nodeIds: selectedNodeIds(), boxes: currentBoxes() });
    if (clipboard === null) {
      return false;
    }
    const origin = {
      x: Math.min(...clipboard.nodes.map((node) => node.position.x)),
      y: Math.min(...clipboard.nodes.map((node) => node.position.y)),
    };
    pasteClipboard(clipboard, { x: origin.x + PASTE_OFFSET, y: origin.y + PASTE_OFFSET });
    return true;
  }, [currentBoxes, isLocked, pasteClipboard, selectedNodeIds]);

  /*
    The right-click menu. Right-clicking a node outside the selection
    selects just that node first, the way design tools do.
  */
  const [contextMenu, setContextMenu] = useState<
    (FlowContextMenuState & { flowPosition: { x: number; y: number } }) | null
  >(null);
  const lastClipboardRef = useRef<FlowClipboard | null>(null);
  const openContextMenu = useCallback(
    (event: { preventDefault: () => void; clientX: number; clientY: number }, nodeId?: string) => {
      event.preventDefault();
      let ids = reactFlow
        .getNodes()
        .filter((node) => node.selected)
        .map((node) => node.id);
      if (nodeId !== undefined && !ids.includes(nodeId)) {
        ids = [nodeId];
        selectOnly(new Set(ids));
      } else if (nodeId === undefined) {
        ids = [];
      }
      const selected = ids.flatMap((id) => graphRef.current.nodes.filter((node) => node.id === id));
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        flowPosition: reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
        selectedCount: selected.length,
        canGroup: selected.some((node) => !isGroupNode(node)),
        canUngroup: selected.some((node) => isGroupNode(node)),
        canPaste: lastClipboardRef.current !== null,
      });
    },
    [reactFlow, selectOnly],
  );
  const copySelection = useCallback(() => {
    const clipboard = copyFlowNodes({ graph: graphRef.current, nodeIds: selectedNodeIds(), boxes: currentBoxes() });
    if (clipboard === null) {
      return;
    }
    lastClipboardRef.current = clipboard;
    void navigator.clipboard?.writeText(JSON.stringify(clipboard)).catch(() => undefined);
  }, [currentBoxes, selectedNodeIds]);
  const deleteSelection = useCallback(() => {
    const ids = selectedNodeIds();
    if (ids.length > 0 && !isLocked) {
      void dispatch({ name: "removeNodes", input: { ids } });
    }
  }, [dispatch, isLocked, selectedNodeIds]);

  useEffect(() => {
    function hasTextSelection() {
      const selection = window.getSelection();
      return selection !== null && !selection.isCollapsed && selection.toString().length > 0;
    }
    function onCopy(event: ClipboardEvent, isCut: boolean) {
      if (isLocked || isTypingTarget(document.activeElement) || hasTextSelection()) {
        return;
      }
      const clipboard = copyFlowNodes({ graph: graphRef.current, nodeIds: selectedNodeIds(), boxes: currentBoxes() });
      if (clipboard === null) {
        return;
      }
      event.preventDefault();
      lastClipboardRef.current = clipboard;
      event.clipboardData?.setData("text/plain", JSON.stringify(clipboard));
      if (isCut) {
        void dispatch({ name: "removeNodes", input: { ids: clipboard.nodes.map((node) => node.id) } });
      }
    }
    function onPaste(event: ClipboardEvent) {
      if (isLocked || isTypingTarget(document.activeElement)) {
        return;
      }
      const text = event.clipboardData?.getData("text/plain") ?? "";
      const clipboard = text.includes(FLOW_CLIPBOARD_MARKER) ? parseFlowClipboard(text) : null;
      if (clipboard === null) {
        return;
      }
      event.preventDefault();
      /*
        Under the pointer when it's over the canvas, otherwise a step down
        and across from what was copied. Pasting the same copy again steps
        further each time instead of stacking.
      */
      const cascade = pasteCascadeRef.current;
      pasteCascadeRef.current = { text, count: cascade.text === text ? cascade.count + 1 : 1 };
      const step = pasteCascadeRef.current.count;
      const base = pointerRef.current ?? {
        x: Math.min(...clipboard.nodes.map((node) => node.position.x)),
        y: Math.min(...clipboard.nodes.map((node) => node.position.y)),
      };
      const extra = pointerRef.current === null ? step : step - 1;
      pasteClipboard(clipboard, { x: base.x + PASTE_OFFSET * extra, y: base.y + PASTE_OFFSET * extra });
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Shift") {
        isShiftDownRef.current = true;
      }
      const isCommand = (event.metaKey || event.ctrlKey) && !event.altKey;
      if (isCommand && event.key.toLowerCase() === "g" && !isTypingTarget(event.target)) {
        const isDone = event.shiftKey ? ungroupSelection() : groupSelection();
        if (isDone) {
          event.preventDefault();
        }
        return;
      }
      const isDuplicate = isCommand && event.key.toLowerCase() === "d";
      if (!isDuplicate || isTypingTarget(event.target)) {
        return;
      }
      if (duplicateSelection()) {
        event.preventDefault();
      }
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.key === "Shift") {
        isShiftDownRef.current = false;
        setAlignmentGuides([]);
      }
    }
    function onBlur() {
      isShiftDownRef.current = false;
    }
    const copyListener = (event: ClipboardEvent) => onCopy(event, false);
    const cutListener = (event: ClipboardEvent) => onCopy(event, true);
    document.addEventListener("copy", copyListener);
    document.addEventListener("cut", cutListener);
    document.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("copy", copyListener);
      document.removeEventListener("cut", cutListener);
      document.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [currentBoxes, dispatch, duplicateSelection, groupSelection, isLocked, pasteClipboard, selectedNodeIds, ungroupSelection]);

  /*
    Cmd, Ctrl or Option-drag duplicates: copies of the dragged nodes stay
    where they were and, on drop, the originals (with their wires) go back
    there while the copies land where you let go.
  */
  const duplicateDragRef = useRef<{
    starts: Map<string, { x: number; y: number }>;
    copyIdByOriginal: Map<string, string>;
  } | null>(null);

  const startDuplicateDrag = useCallback(
    (draggedNodes: FlowCanvasNode[]) => {
      const clipboard = copyFlowNodes({ graph: graphRef.current, nodeIds: draggedNodes.map((node) => node.id), boxes: currentBoxes() });
      if (clipboard === null) {
        return false;
      }
      const origin = {
        x: Math.min(...clipboard.nodes.map((node) => node.position.x)),
        y: Math.min(...clipboard.nodes.map((node) => node.position.y)),
      };
      const paste = prepareFlowPaste({ clipboard, at: origin, makeId: () => crypto.randomUUID() });
      duplicateDragRef.current = {
        starts: new Map(clipboard.nodes.map((node) => [node.id, node.position])),
        copyIdByOriginal: paste.idMap,
      };
      const draggedIds = new Set(draggedNodes.map((node) => node.id));
      setHiddenEdgeIds(
        new Set(
          graphRef.current.edges
            .filter((edge) => draggedIds.has(edge.source) !== draggedIds.has(edge.target))
            .map((edge) => edge.id),
        ),
      );
      void dispatch({ name: "pasteNodes", input: { nodes: paste.nodes, edges: paste.edges } });
      return true;
    },
    [currentBoxes, dispatch],
  );

  const finishDuplicateDrag = useCallback(
    (draggedNodes: FlowCanvasNode[]) => {
      const drag = duplicateDragRef.current;
      duplicateDragRef.current = null;
      setHiddenEdgeIds(new Set());
      if (drag === null) {
        return false;
      }
      const moves: { id: string; position: { x: number; y: number } }[] = [];
      for (const node of draggedNodes) {
        const start = drag.starts.get(node.id);
        const copyId = drag.copyIdByOriginal.get(node.id);
        if (start === undefined || copyId === undefined) {
          continue;
        }
        moves.push({ id: node.id, position: start });
        moves.push({ id: copyId, position: { x: Math.round(node.position.x), y: Math.round(node.position.y) } });
      }
      selectOnly(new Set(drag.copyIdByOriginal.values()));
      if (moves.length > 0) {
        const copyIds = [...drag.copyIdByOriginal.values()];
        const updates = planGroupChangesAfterDrag({
          graph: graphRef.current,
          draggedIds: copyIds,
          boxes: currentBoxes(new Map(moves.map((move) => [move.id, move.position]))),
        });
        void (async () => {
          if (await dispatch({ name: "moveNodes", input: { moves } })) {
            await applyGroupUpdates(updates);
          }
        })();
      }
      return true;
    },
    [applyGroupUpdates, currentBoxes, dispatch, selectOnly],
  );

  /*
    Shift-drag lines the dragged nodes up with their neighbours. The node
    under the pointer leads; the rest of the selection moves with it.
  */
  function alignDraggedChanges(changes: NodeChange<FlowCanvasNode>[]): NodeChange<FlowCanvasNode>[] {
    const moving = changes.filter(
      (change): change is Extract<NodeChange<FlowCanvasNode>, { type: "position" }> =>
        change.type === "position" && change.dragging === true && change.position !== undefined,
    );
    if (moving.length === 0) {
      return changes;
    }
    if (!isShiftDownRef.current) {
      if (alignmentGuides.length > 0) {
        setAlignmentGuides([]);
      }
      return changes;
    }
    const movingIds = new Set(moving.map((change) => change.id));
    const lead = moving[0];
    const leadNode = nodes.find((node) => node.id === lead.id);
    if (leadNode === undefined || lead.position === undefined) {
      return changes;
    }
    const sizeOf = (node: FlowCanvasNode) => ({
      width: node.measured?.width ?? node.width ?? FLOW_NODE_DEFAULT_WIDTH,
      height: node.measured?.height ?? node.height ?? 200,
    });
    const snap = computeAlignmentSnap({
      moving: { ...lead.position, ...sizeOf(leadNode) },
      others: nodes
        .filter((node) => !movingIds.has(node.id) && node.type !== "group")
        .map((node) => ({ ...node.position, ...sizeOf(node) })),
      threshold: ALIGN_THRESHOLD_PX / reactFlow.getZoom(),
    });
    setAlignmentGuides(snap.guides);
    if (snap.dx === 0 && snap.dy === 0) {
      return changes;
    }
    return changes.map((change) =>
      change.type === "position" && movingIds.has(change.id) && change.position !== undefined
        ? { ...change, position: { x: change.position.x + snap.dx, y: change.position.y + snap.dy } }
        : change,
    );
  }

  /*
    Picking a wire up off an input: press on an input terminal that holds
    exactly one wire and drag. Drop it on another input to move it there,
    on empty canvas to remove it, or back where it was to leave it.
  */
  const pickedEdgeRef = useRef<FlowEdgeRecord | null>(null);
  const [pickedEdge, setPickedEdge] = useState<FlowEdgeRecord | null>(null);

  const startPick = useCallback(
    ({ nodeId, handleId, handleType }: { nodeId: string | null; handleId: string | null; handleType: string | null }) => {
      if (handleType !== "target" || nodeId === null || handleId === null || isLocked) {
        return;
      }
      const wires = graphRef.current.edges.filter((edge) => edge.target === nodeId && edge.targetHandle === handleId);
      if (wires.length !== 1) {
        return;
      }
      pickedEdgeRef.current = wires[0];
      setPickedEdge(wires[0]);
      setHiddenEdgeIds(new Set([wires[0].id]));
    },
    [isLocked],
  );

  const finishPick = useCallback(
    (event: MouseEvent | TouchEvent) => {
      const picked = pickedEdgeRef.current;
      pickedEdgeRef.current = null;
      setPickedEdge(null);
      setHiddenEdgeIds(new Set());
      if (picked === null) {
        return;
      }
      const point = "changedTouches" in event ? event.changedTouches[0] : event;
      /*
        While a wire is dragged React Flow turns pointer events off on the
        other inputs, so the drop target is found by position: the input
        whose box (plus a little slack) holds the pointer, nearest first.
      */
      const handle =
        point === undefined
          ? null
          : ([...document.querySelectorAll<HTMLElement>(".react-flow__handle.target")]
              .map((element) => {
                const box = element.getBoundingClientRect();
                const distance = Math.hypot(
                  point.clientX - (box.left + box.width / 2),
                  point.clientY - (box.top + box.height / 2),
                );
                return { element, distance, reach: Math.max(box.width, box.height) / 2 + DROP_SLACK_PX };
              })
              .filter((candidate) => candidate.distance <= candidate.reach)
              .sort((left, right) => left.distance - right.distance)[0]?.element ?? null);
      const targetNodeId = handle?.dataset.nodeid;
      const targetHandleId = handle?.dataset.handleid;
      if (handle === null || targetNodeId === undefined || targetHandleId === undefined) {
        void dispatch({ name: "disconnect", input: { ids: [picked.id] } });
        return;
      }
      if (targetNodeId === picked.target && targetHandleId === picked.targetHandle) {
        return;
      }
      const connection = {
        source: picked.source,
        sourceHandle: picked.sourceHandle,
        target: targetNodeId,
        targetHandle: targetHandleId,
      };
      const verdict = validateConnection({
        graph: { ...graphRef.current, edges: graphRef.current.edges.filter((edge) => edge.id !== picked.id) },
        connection,
      });
      if (!verdict.isValid) {
        toast.error(verdict.message);
        return;
      }
      void (async () => {
        if (await dispatch({ name: "disconnect", input: { ids: [picked.id] } })) {
          await dispatch({ name: "connect", input: connection });
        }
      })();
    },
    [dispatch],
  );

  const edges: FlowCanvasEdge[] = useMemo(
    () =>
      graph.edges.map((edge) => ({
        id: edge.id,
        type: "flow" as const,
        source: edge.source,
        sourceHandle: edge.sourceHandle,
        target: edge.target,
        targetHandle: edge.targetHandle,
        selected: selectedEdgeIds.has(edge.id),
        className: hiddenEdgeIds.has(edge.id)
          ? "flow-edge-hidden"
          : runningNodeIds.has(edge.target)
            ? "flow-edge-live"
            : queuedNodeIds.has(edge.target)
              ? "flow-edge-queued"
              : undefined,
        data: {
          portType: edge.portType,
          sourceCount: estimateEdgeItemCount({ graph, edge }),
          targetCount: estimateWireCount({ graph, edge }),
        },
      })),
    [graph, selectedEdgeIds, runningNodeIds, queuedNodeIds, hiddenEdgeIds],
  );

  const contextValue: FlowEditorContextValue = useMemo(
    () => ({
      flowId,
      sessionId,
      graph,
      dispatch,
      updateNodeData,
      runNode,
      runningNodeIds,
      queuedNodeIds,
      isRunInProgress,
      openLightbox: setLightbox,
      isDebugEnabled,
    }),
    [flowId, sessionId, graph, dispatch, updateNodeData, runNode, runningNodeIds, queuedNodeIds, isRunInProgress, isDebugEnabled],
  );

  return (
    <FlowEditorContext.Provider value={contextValue}>
      <div className={`flows-canvas flex h-full w-full overflow-hidden bg-background${isArranging ? " is-arranging" : ""}`}>
        <div
          className="relative min-w-0 flex-1"
          onPointerMove={(event) => {
            const target = event.target as HTMLElement | null;
            const isOverCanvas = target?.closest(".react-flow__pane, .react-flow__node") != null;
            const isOverNode = target?.closest(".react-flow__node") != null;
            if (isOverNode !== isPointerOverNode) {
              setIsPointerOverNode(isOverNode);
            }
            pointerRef.current = isOverCanvas ? reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY }) : null;
          }}
          onPointerLeave={() => {
            pointerRef.current = null;
          }}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes(RAIL_DRAG_TYPE) && !isLocked) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={(event) => {
            const kind = event.dataTransfer.getData(RAIL_DRAG_TYPE) as FlowNodeKind;
            if (isLocked || !(kind in FLOW_NODE_SPECS)) {
              return;
            }
            event.preventDefault();
            addNode(kind, reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
          }}
        >
        <PickedWireContext.Provider value={pickedEdge}>
        <ReactFlow<FlowCanvasNode, FlowCanvasEdge>
          nodes={displayedNodes}
          edges={edges}
          nodeTypes={FLOW_NODE_TYPES}
          edgeTypes={FLOW_EDGE_TYPES}
          onNodesChange={(changes: NodeChange<FlowCanvasNode>[]) => {
            setLocalNodes(applyNodeChanges(alignDraggedChanges(changes.filter((change) => change.type !== "remove")), nodes));
          }}
          onEdgesChange={(changes) => {
            setSelectedEdgeIds((current) => {
              const next = new Set(current);
              for (const change of changes) {
                if (change.type === "select") {
                  if (change.selected) {
                    next.add(change.id);
                  } else {
                    next.delete(change.id);
                  }
                }
              }
              return next;
            });
          }}
          onNodeDragStart={(...dragArgs: Parameters<OnNodeDrag<FlowCanvasNode>>) => {
            const [event, , draggedNodes] = dragArgs;
            const isDuplicate = (event.altKey || event.metaKey || event.ctrlKey) && startDuplicateDrag(draggedNodes);
            groupDragRef.current = isDuplicate ? null : startGroupDrag(draggedNodes);
          }}
          onNodeDrag={(...dragArgs: Parameters<OnNodeDrag<FlowCanvasNode>>) => {
            const draggedNow = dragArgs[2];
            if (duplicateDragRef.current === null && draggedNow.some((node) => node.type !== "group")) {
              const drawn = new Map(draggedNow.map((node) => [node.id, node.position]));
              const target = findDropTargetGroup({
                graph: graphRef.current,
                draggedIds: draggedNow.map((node) => node.id),
                boxes: currentBoxes(drawn),
              });
              const targetId = target?.id ?? null;
              if (targetId !== dropGroupId) {
                setDropGroupId(targetId);
              }
            }
            const followers = followGroupDrag(dragArgs[2]);
            if (followers.size > 0) {
              setLocalNodes((current) =>
                current.map((node) => {
                  const position = followers.get(node.id);
                  return position === undefined ? node : { ...node, position, dragging: true };
                }),
              );
            }
          }}
          onNodeDragStop={(...dragArgs: Parameters<OnNodeDrag<FlowCanvasNode>>) => {
            setAlignmentGuides([]);
            /*
              Where the nodes ended up as drawn, which includes any Shift
              alignment.
            */
            const drawnById = new Map(nodesRef.current.map((node) => [node.id, node.position]));
            const draggedNodes = dragArgs[2].map((node) => ({ ...node, position: drawnById.get(node.id) ?? node.position }));
            if (finishDuplicateDrag(draggedNodes)) {
              groupDragRef.current = null;
              return;
            }
            setDropGroupId(null);
            const followers = followGroupDrag(draggedNodes);
            groupDragRef.current = null;
            const moves = [
              ...draggedNodes.map((node) => ({ id: node.id, position: node.position })),
              ...[...followers].map(([id, position]) => ({ id, position })),
            ].map((move) => ({ id: move.id, position: { x: Math.round(move.position.x), y: Math.round(move.position.y) } }));
            /*
              Before the move is saved, while the graph still has where the
              nodes started: join a group they were dropped on, grow a group
              a member was pulled partly out of, or let a member go.
            */
            const groupUpdates = planGroupChangesAfterDrag({
              graph: graphRef.current,
              draggedIds: draggedNodes.map((node) => node.id),
              boxes: currentBoxes(new Map(moves.map((move) => [move.id, move.position]))),
            });
            void (async () => {
              if (await dispatch({ name: "moveNodes", input: { moves } })) {
                await applyGroupUpdates(groupUpdates);
              }
            })();
            if (followers.size > 0) {
              setLocalNodes((current) =>
                current.map((node) => (followers.has(node.id) ? { ...node, dragging: false } : node)),
              );
            }
          }}
          onNodeContextMenu={(event, node) => openContextMenu(event, node.id)}
          onSelectionContextMenu={(event) => openContextMenu(event, reactFlow.getNodes().find((node) => node.selected)?.id)}
          onPaneContextMenu={(event) => openContextMenu(event)}
          onNodesDelete={(deletedNodes) => {
            void dispatch({ name: "removeNodes", input: { ids: deletedNodes.map((node) => node.id) } });
          }}
          onEdgesDelete={(deletedEdges) => {
            void dispatch({ name: "disconnect", input: { ids: deletedEdges.map((edge) => edge.id) } });
          }}
          onConnectStart={(_event, params) => startPick(params)}
          onConnectEnd={(event) => {
            if (pickedEdgeRef.current !== null) {
              finishPick(event);
            }
          }}
          connectionLineComponent={FlowConnectionLine}
          onConnect={(connection: Connection) => {
            if (pickedEdgeRef.current !== null) {
              return;
            }
            void dispatch({
              name: "connect",
              input: {
                source: connection.source,
                sourceHandle: connection.sourceHandle ?? "",
                target: connection.target,
                targetHandle: connection.targetHandle ?? "",
              },
            });
          }}
          isValidConnection={(connection) =>
            pickedEdgeRef.current === null &&
            validateConnection({
              graph: graphRef.current,
              connection: {
                source: connection.source,
                sourceHandle: connection.sourceHandle ?? "",
                target: connection.target,
                targetHandle: connection.targetHandle ?? "",
              },
            }).isValid
          }
          selectionKeyCode={isPointerOverNode ? null : "Shift"}
          snapToGrid={isSnapEnabled}
          snapGrid={[FLOW_GRID_SIZE, FLOW_GRID_SIZE]}
          nodesDraggable={!isLocked}
          nodesConnectable={!isLocked}
          elementsSelectable={!isLocked}
          deleteKeyCode={["Backspace", "Delete"]}
          fitView
          fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
          minZoom={0.2}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={FLOW_GRID_SIZE} size={1.4} color="var(--flow-dot)" />
          <FlowAlignmentGuides guides={alignmentGuides} />
        </ReactFlow>
        </PickedWireContext.Provider>
        <FlowContextMenu
          menu={contextMenu}
          isLocked={isLocked}
          onClose={() => setContextMenu(null)}
          onGroup={() => groupSelection()}
          onUngroup={() => ungroupSelection()}
          onDuplicate={() => duplicateSelection()}
          onCopy={copySelection}
          onPaste={() => {
            if (lastClipboardRef.current !== null && contextMenu !== null) {
              pasteClipboard(lastClipboardRef.current, contextMenu.flowPosition);
            }
          }}
          onDelete={deleteSelection}
        />

        <header className="pointer-events-none absolute top-3 right-3 left-3 flex items-center gap-2">
          <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Back to all flows" side="bottom">
            <Button
              variant="outline"
              size="sm"
              className="pointer-events-auto"
              render={<Link href="/flows" />}
              nativeButton={false}
            >
              <ArrowLeftIcon />
              Flows
            </Button>
          </IconButtonTooltip>
          <FlowTitle title={title} rename={(nextTitle) => renameFlow({ flowId, title: nextTitle, ...(sessionId === null ? {} : { sessionId }) })} />
          <div className="ml-auto flex items-center gap-2">
            {isDebugEnabled && (
              <span className="pointer-events-auto rounded-full border bg-card px-2.5 py-1 font-mono text-2xs text-muted-foreground">
                debug mode
              </span>
            )}
            <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Run every step, in order" side="bottom">
              <Button
                size="sm"
                className="pointer-events-auto"
                onClick={() => void runFlow()}
                disabled={isRunInProgress}
              >
                {isRunInProgress ? <LoaderCircleIcon className="animate-spin" /> : <PlayIcon />}
                {isRunInProgress ? "Running" : "Run flow"}
              </Button>
            </IconButtonTooltip>
          </div>
        </header>

        <FlowNodeRail isLocked={isLocked} onAdd={(kind) => addNode(kind)} />

        <FlowCanvasControls
          layout={{ isSnapEnabled, setIsSnapEnabled, onCleanUp: cleanUp }}
          lock={{ isLocked, setIsLocked }}
        />

        </div>

        {selectedFlowNode !== null && (
          <FlowPropertiesPanel
            key={selectedFlowNode.id}
            node={selectedFlowNode}
            onClose={() => setLocalNodes(nodes.map((node) => ({ ...node, selected: false })))}
          />
        )}

        <RunConfirmDialog
          pending={pendingRun}
          graph={graph}
          onCancel={() => setPendingRun(null)}
          onConfirm={() => {
            const plan = pendingRun?.plan ?? [];
            setPendingRun(null);
            void runPlan(plan);
          }}
        />

        <ImageLightbox
          isOpen={lightbox !== null}
          onOpenChange={(isOpen) => {
            if (!isOpen) {
              setLightbox(null);
            }
          }}
          imageUrl={lightbox?.imageUrl ?? null}
          title={lightbox?.title ?? ""}
        />
      </div>
    </FlowEditorContext.Provider>
  );
}

/*
  The flow's name. Click it to rename it in place (InlineRename).
*/
function FlowTitle({
  title,
  rename,
}: {
  title: string;
  rename: (title: string) => Promise<unknown>;
}) {
  return (
    <InlineRename
      name={title}
      rename={rename}
      ariaLabel="Flow name"
      className="pointer-events-auto"
      labelClassName="h-8 max-w-72 rounded-lg bg-card/80 px-2.5"
      inputClassName="h-8 max-w-72 rounded-lg px-2.5"
      testId="flow-title"
    />
  );
}

/*
  A flow link that resolves to nothing: either the cleanup cron swept it
  because nobody claimed it in time, or it never existed.
*/
function MissingFlow({ flowKey }: { flowKey: string }) {
  const expiredLink = useQuery(api.expiredLinks.getExpiredLink, { linkId: flowKey });
  if (expiredLink === undefined) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading flow…</div>;
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm">
      {expiredLink !== null ? (
        <div className="max-w-sm">
          <p className="font-medium">{getExpiredTitle("flow")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{EXPIRED_DESCRIPTION}</p>
        </div>
      ) : (
        <p>This flow was deleted or never existed.</p>
      )}
      <Button variant="outline" size="sm" render={<Link href="/flows" />} nativeButton={false}>
        Back to your flows
      </Button>
    </div>
  );
}
