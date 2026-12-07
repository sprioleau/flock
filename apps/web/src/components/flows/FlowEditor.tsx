"use client";

import "@xyflow/react/dist/style.css";
import "./flows.css";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type NodeChange,
  type OnNodeDrag,
} from "@xyflow/react";
import { useMutation, useQuery } from "convex/react";
import { ArrowLeftIcon, LoaderCircleIcon, PlayIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  dispatchFlowAction,
  estimateItemCount,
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
  type FlowGraph,
  type FlowNodeGroup,
  type FlowNodeKind,
  type RunCostEstimate,
} from "@flock/flows";
import { AppMenu } from "@/components/app-shell/AppMenu";
import { Button } from "@/components/ui/button";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { ImageLightbox } from "@/components/ui/image-lightbox";
import { toast } from "@/components/ui/toast";
import { FlowCanvasControls, FLOW_FIT_VIEW_OPTIONS } from "./FlowCanvasControls";
import { FlowEditorContext, type FlowEditorContextValue } from "./flow-editor-context";
import { FLOW_EDGE_TYPES, type FlowCanvasEdge } from "./FlowEdge";
import { FLOW_NODE_DEFAULT_WIDTH, NODE_ICONS, PORT_COLOR_VARIABLE } from "./FlowNodeCard";
import { RunConfirmDialog } from "./RunConfirmDialog";
import { FLOW_NODE_TYPES, type FlowCanvasNode } from "./FlowNodes";
import { FlowPropertiesPanel } from "./FlowPropertiesPanel";
import { useFlowsDebugMode } from "./use-flows-debug-mode";
import { useSessionId } from "./use-session-id";
import { useSnapToGrid } from "./use-snap-to-grid";

/*
  The Flows editor: a full-bleed React Flow canvas over one persisted flow.

  Convex is the source of truth. The canvas keeps a local copy of node
  positions only so dragging stays smooth; everything else (adding,
  connecting, editing, deleting) goes through `flows.dispatch`, which runs
  the shared @flock/flows actions. Runs go through /api/flows/run.
*/

/*
  The add rail in three groups: things you bring in (free), steps that
  call a model and ways to arrange what flows between them.
*/
const RAIL_GROUPS: { group: FlowNodeGroup; kinds: FlowNodeKind[] }[] = [
  { group: "inputs", kinds: ["text", "image", "brand"] },
  { group: "generate", kinds: ["prompt", "generate"] },
  { group: "arrange", kinds: ["router"] },
];

export function FlowEditor({ flowKey }: { flowKey: string }) {
  const flow = useQuery(api.flows.getFlow, { flowKey });
  if (flow === undefined) {
    return <div className="flex h-dvh items-center justify-center text-sm text-muted-foreground">Loading flow…</div>;
  }
  if (flow === null) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 text-sm">
        <p>This flow was deleted or never existed.</p>
        <Link href="/flows" className="text-primary underline-offset-4 hover:underline">
          Back to your flows
        </Link>
      </div>
    );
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
}: {
  graph: FlowGraph;
  previousNodes: FlowCanvasNode[];
  /*
    A node just added from the toolbar starts selected, like a duplicate in
    a design tool, so the next one lands beside it.
  */
  addedNodeId?: string | null;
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
    const width = isResizing ? previous.width : (flowNode.size?.width ?? FLOW_NODE_DEFAULT_WIDTH);
    const height = isResizing ? previous.height : flowNode.size?.height;
    return {
      id: flowNode.id,
      type: flowNode.kind,
      position: isDragging ? previous.position : flowNode.position,
      data: { flowNode },
      selected: previous?.selected ?? flowNode.id === addedNodeId,
      dragging: isDragging,
      resizing: isResizing,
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
  /*
    Optimistic updates run the SAME @flock/flows action locally, so the
    canvas moves instantly and the server confirms with an identical patch.
  */
  const dispatchMutation = useMutation(api.flows.dispatch).withOptimisticUpdate((localStore, args) => {
    const current = localStore.getQuery(api.flows.getFlow, { flowKey });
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
      localStore.setQuery(api.flows.getFlow, { flowKey }, { ...current, graph: result.graph });
    }
  });
  const renameFlow = useMutation(api.flows.renameFlow);
  const isDebugEnabled = useFlowsDebugMode();
  const sessionId = useSessionId();
  /*
    Local node state only matters while dragging and for selection; the
    server graph wins for everything else, so nodes are derived each render.
  */
  const [localNodes, setLocalNodes] = useState<FlowCanvasNode[]>([]);
  const [addedNodeId, setAddedNodeId] = useState<string | null>(null);
  const nodes = useMemo(
    () => toCanvasNodes({ graph, previousNodes: localNodes, addedNodeId }),
    [graph, localNodes, addedNodeId],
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
        const result = await dispatchMutation({ flowId, name, input: inputWithId });
        if (!result.isOk) {
          toast.error(result.message);
        }
        return result.isOk;
      } catch {
        toast.error("That change didn't save. Try again.");
        return false;
      }
    },
    [dispatchMutation, flowId],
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

  const isRunInProgress = runningNodeIds.size > 0 || queuedNodeIds.size > 0;
  const selectedNode = nodes.filter((node) => node.selected);
  const selectedFlowNode = selectedNode.length === 1 ? selectedNode[0].data.flowNode : null;

  const lastAddedNodeIdRef = useRef<string | null>(null);
  const addNode = useCallback(
    (kind: FlowNodeKind) => {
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
        size: { width: FLOW_NODE_DEFAULT_WIDTH, height: 240 },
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
      void dispatch({ name: "addNode", input: { id, kind, position } });
      void reactFlow.setCenter(position.x + FLOW_NODE_DEFAULT_WIDTH / 2, position.y + 120, {
        duration: 250,
        zoom: reactFlow.getZoom(),
      });
    },
    [dispatch, reactFlow],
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
        className: runningNodeIds.has(edge.target)
          ? "flow-edge-live"
          : queuedNodeIds.has(edge.target)
            ? "flow-edge-queued"
            : undefined,
        data: {
          portType: edge.portType,
          sourceCount: estimateItemCount({ graph, nodeId: edge.source }),
          targetCount: estimateWireCount({ graph, edge }),
        },
      })),
    [graph, selectedEdgeIds, runningNodeIds, queuedNodeIds],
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
      <div className={`flows-canvas flex h-dvh w-full overflow-hidden bg-background${isArranging ? " is-arranging" : ""}`}>
        <div className="relative min-w-0 flex-1">
        <ReactFlow<FlowCanvasNode, FlowCanvasEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={FLOW_NODE_TYPES}
          edgeTypes={FLOW_EDGE_TYPES}
          onNodesChange={(changes: NodeChange<FlowCanvasNode>[]) => {
            setLocalNodes(applyNodeChanges(changes.filter((change) => change.type !== "remove"), nodes));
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
          onNodeDragStop={(...dragArgs: Parameters<OnNodeDrag<FlowCanvasNode>>) => {
            const draggedNodes = dragArgs[2];
            void dispatch({
              name: "moveNodes",
              input: {
                moves: draggedNodes.map((node) => ({
                  id: node.id,
                  position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
                })),
              },
            });
          }}
          onNodesDelete={(deletedNodes) => {
            void dispatch({ name: "removeNodes", input: { ids: deletedNodes.map((node) => node.id) } });
          }}
          onEdgesDelete={(deletedEdges) => {
            void dispatch({ name: "disconnect", input: { ids: deletedEdges.map((edge) => edge.id) } });
          }}
          onConnect={(connection: Connection) => {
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
        </ReactFlow>

        <header className="pointer-events-none absolute top-3 right-3 left-3 flex items-center gap-2">
          <AppMenu className="pointer-events-auto" />
          <IconButtonTooltip label="Back to all flows" side="bottom">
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
          <FlowTitle
            key={title}
            title={title}
            onRename={(nextTitle) => void renameFlow({ flowId, title: nextTitle })}
          />
          <div className="ml-auto flex items-center gap-2">
            {isDebugEnabled && (
              <span className="pointer-events-auto rounded-full border bg-card px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
                debug mode
              </span>
            )}
            <IconButtonTooltip label="Run every step, in order" side="bottom">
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

        <nav
          aria-label="Add nodes"
          className="absolute top-1/2 left-3 flex -translate-y-1/2 flex-col gap-1 rounded-xl border bg-card p-1.5 shadow-sm"
        >
          {RAIL_GROUPS.map(({ group, kinds }, groupIndex) => (
            <div key={group} className="flex flex-col gap-1">
              {groupIndex > 0 && <div className="mx-1.5 my-0.5 border-t" role="separator" />}
              {kinds.map((kind) => {
                const Icon = NODE_ICONS[kind];
                const label = `Add ${FLOW_NODE_SPECS[kind].label}`;
                return (
                  <IconButtonTooltip key={kind} label={label} side="right">
                    <Button variant="ghost" size="icon-lg" aria-label={label} onClick={() => addNode(kind)}>
                      <Icon
                        className={kind === "router" ? "-rotate-90" : undefined}
                        style={{ color: PORT_COLOR_VARIABLE[FLOW_NODE_SPECS[kind].outputs[0]?.type ?? "text"] }}
                      />
                    </Button>
                  </IconButtonTooltip>
                );
              })}
            </div>
          ))}
        </nav>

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

function FlowTitle({ title, onRename }: { title: string; onRename: (title: string) => void }) {
  const [draft, setDraft] = useState(title);
  return (
    <input
      aria-label="Flow name"
      className="pointer-events-auto h-8 max-w-72 rounded-lg border border-transparent bg-card/80 px-2.5 text-sm font-medium outline-none hover:border-border focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft.trim().length > 0 && draft !== title) {
          onRename(draft);
        } else {
          setDraft(title);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        }
      }}
    />
  );
}
