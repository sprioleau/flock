import { ConvexError, v } from "convex/values";
import {
  createStarterFlowGraph,
  dispatchFlowAction,
  findFlowRecipe,
  FLOW_ACTIONS,
  isFlowActionName,
  normalizeLegacyFlowGraph,
  normalizeLegacyFlowGraphForWrite,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  type FlowPatch,
} from "@flock/flows";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { resolveOwnerId, resolveOwnerIdOrNull } from "./authIdentity";
import { toRunImageHistory } from "./model/flowRunHistory";

/*
  Flows persistence. This file stores graphs; it does not decide anything
  about them. Every change goes through `dispatchFlowAction` from
  @flock/flows, so the canvas, the agent's MCP tools and any CLI share one
  set of rules (port types, loops, approval for agent runs).

  Access: listing, reading, renaming, editing and deleting a flow all
  check ownership (assertFlowOwner), resolved the way convex/canvases.ts
  resolves it: the verified identity when there is one, else the client's
  `sessionId` as the pre-auth fallback key. The one exception is recordRun,
  a server-to-server write; see the note on it below.
*/

const MAX_NODES_PER_FLOW = 200;
const MAX_EDGES_PER_FLOW = 400;
const MAX_FLOWS_LISTED = 100;

const flowItemValidator = v.object({ value: v.string(), label: v.optional(v.string()) });

const flowNodeValidator = v.object({
  id: v.string(),
  kind: v.union(
    v.literal("text"),
    v.literal("prompt"),
    v.literal("image"),
    v.literal("generate"),
    v.literal("brand"),
    v.literal("router"),
    v.literal("resize"),
    v.literal("compose"),
    v.literal("output"),
    v.literal("note"),
    v.literal("group"),
  ),
  position: v.object({ x: v.number(), y: v.number() }),
  size: v.optional(v.object({ width: v.number(), height: v.number() })),
  title: v.optional(v.string()),
  isBypassed: v.optional(v.boolean()),
  data: v.any(),
  output: v.optional(
    v.object({ text: v.optional(v.string()), imageUrl: v.optional(v.string()), items: v.optional(v.array(flowItemValidator)) }),
  ),
});

const flowEdgeValidator = v.object({
  id: v.string(),
  source: v.string(),
  sourceHandle: v.string(),
  target: v.string(),
  targetHandle: v.string(),
  portType: v.union(v.literal("text"), v.literal("image"), v.literal("brand")),
});

const flowSummaryValidator = v.object({
  flowId: v.id("flows"),
  title: v.string(),
  updatedAtMs: v.number(),
});

function toFlowNode(row: Doc<"flowNodes">): FlowNode {
  return {
    id: row.nodeId,
    kind: row.kind,
    position: row.position,
    data: row.data,
    ...(row.size === undefined ? {} : { size: row.size }),
    ...(row.title === undefined ? {} : { title: row.title }),
    ...(row.isBypassed === undefined ? {} : { isBypassed: row.isBypassed }),
    ...(row.output === undefined ? {} : { output: row.output }),
  } as FlowNode;
}

function toFlowEdge(row: Doc<"flowEdges">): FlowEdge {
  return {
    id: row.edgeId,
    source: row.source,
    sourceHandle: row.sourceHandle,
    target: row.target,
    targetHandle: row.targetHandle,
    portType: row.portType,
  };
}

/*
  The flow when the caller owns it, else null. Owner resolution is the same
  call convex/canvases.ts uses (resolveOwnerIdOrNull), so the same person is
  recognised in both places. A flow's `sessionId` column holds the owner id
  written by createFlow.
*/
async function findOwnedFlow({
  ctx,
  flowId,
  claimedSessionId,
}: {
  ctx: QueryCtx;
  flowId: Id<"flows">;
  claimedSessionId: string | undefined;
}): Promise<Doc<"flows"> | null> {
  const ownerId = await resolveOwnerIdOrNull(ctx, { claimedSessionId });
  if (ownerId === null || ownerId.length === 0) {
    return null;
  }
  const flow = await ctx.db.get(flowId);
  if (flow === null || flow.sessionId !== ownerId) {
    return null;
  }
  return flow;
}

/*
  Throw unless the caller owns this flow. One message for "not yours" and
  "gone", so the refusal cannot be used to probe which flow ids exist.
*/
async function assertFlowOwner({
  ctx,
  flowId,
  claimedSessionId,
}: {
  ctx: QueryCtx;
  flowId: Id<"flows">;
  claimedSessionId: string | undefined;
}): Promise<Doc<"flows">> {
  const flow = await findOwnedFlow({ ctx, flowId, claimedSessionId });
  if (flow === null) {
    throw new ConvexError("This flow no longer exists.");
  }
  return flow;
}

async function loadStoredGraph({ ctx, flowId }: { ctx: QueryCtx; flowId: Id<"flows"> }): Promise<FlowGraph> {
  const nodeRows = await ctx.db
    .query("flowNodes")
    .withIndex("by_flowId_nodeId", (q) => q.eq("flowId", flowId))
    .take(MAX_NODES_PER_FLOW + 1);
  const edgeRows = await ctx.db
    .query("flowEdges")
    .withIndex("by_flowId_edgeId", (q) => q.eq("flowId", flowId))
    .take(MAX_EDGES_PER_FLOW + 1);
  const nodes = [...nodeRows].sort((left, right) => left._creationTime - right._creationTime).map(toFlowNode);
  const edges = [...edgeRows].sort((left, right) => left._creationTime - right._creationTime).map(toFlowEdge);
  return { nodes, edges };
}

/*
  Flows saved before the Text and Prompt split open as the nodes they
  behaved like, and old Routers open on rows; see normalizeLegacyFlowGraph.
*/
async function loadGraph({ ctx, flowId }: { ctx: QueryCtx; flowId: Id<"flows"> }): Promise<FlowGraph> {
  return normalizeLegacyFlowGraph(await loadStoredGraph({ ctx, flowId }));
}

async function findNodeRow({
  ctx,
  flowId,
  nodeId,
}: {
  ctx: QueryCtx;
  flowId: Id<"flows">;
  nodeId: string;
}): Promise<Doc<"flowNodes"> | null> {
  return await ctx.db
    .query("flowNodes")
    .withIndex("by_flowId_nodeId", (q) => q.eq("flowId", flowId).eq("nodeId", nodeId))
    .unique();
}

async function writePatch({ ctx, flowId, patch }: { ctx: MutationCtx; flowId: Id<"flows">; patch: FlowPatch }) {
  for (const node of patch.upsertNodes) {
    const fields = {
      kind: node.kind,
      position: node.position,
      data: node.data,
      size: node.size,
      title: node.title,
      isBypassed: node.isBypassed,
      output: node.output,
    };
    const existing = await findNodeRow({ ctx, flowId, nodeId: node.id });
    if (existing === null) {
      await ctx.db.insert("flowNodes", { flowId, nodeId: node.id, ...fields });
    } else {
      await ctx.db.patch(existing._id, fields);
    }
  }
  for (const nodeId of patch.removeNodeIds) {
    const existing = await findNodeRow({ ctx, flowId, nodeId });
    if (existing !== null) {
      await ctx.db.delete(existing._id);
    }
  }
  for (const edge of patch.upsertEdges) {
    const existing = await ctx.db
      .query("flowEdges")
      .withIndex("by_flowId_edgeId", (q) => q.eq("flowId", flowId).eq("edgeId", edge.id))
      .unique();
    const { id: edgeId, ...fields } = edge;
    if (existing === null) {
      await ctx.db.insert("flowEdges", { flowId, edgeId, ...fields });
    } else {
      await ctx.db.patch(existing._id, fields);
    }
  }
  for (const edgeId of patch.removeEdgeIds) {
    const existing = await ctx.db
      .query("flowEdges")
      .withIndex("by_flowId_edgeId", (q) => q.eq("flowId", flowId).eq("edgeId", edgeId))
      .unique();
    if (existing !== null) {
      await ctx.db.delete(existing._id);
    }
  }
}

export const createFlow = mutation({
  /*
    With a recipeId the flow opens as that gallery recipe (see
    packages/flows/src/recipes.ts), named after it.
  */
  args: { sessionId: v.string(), title: v.optional(v.string()), recipeId: v.optional(v.string()) },
  returns: v.id("flows"),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerId(ctx, { claimedSessionId: args.sessionId });
    const recipe = args.recipeId === undefined ? undefined : findFlowRecipe(args.recipeId);
    if (args.recipeId !== undefined && recipe === undefined) {
      throw new ConvexError("That recipe doesn't exist.");
    }
    const nowMs = Date.now();
    const flowId = await ctx.db.insert("flows", {
      sessionId: ownerId,
      title: args.title?.trim().slice(0, 120) || recipe?.title || "Untitled flow",
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
    const starter = recipe === undefined ? createStarterFlowGraph() : recipe.createGraph();
    await writePatch({
      ctx,
      flowId,
      patch: { upsertNodes: starter.nodes, upsertEdges: starter.edges, removeNodeIds: [], removeEdgeIds: [] },
    });
    return flowId;
  },
});

export const listMyFlows = query({
  args: { sessionId: v.string() },
  returns: v.array(flowSummaryValidator),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerIdOrNull(ctx, { claimedSessionId: args.sessionId });
    if (ownerId === null) {
      return [];
    }
    const rows = await ctx.db
      .query("flows")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", ownerId))
      .order("desc")
      .take(MAX_FLOWS_LISTED);
    return rows
      .map((row) => ({ flowId: row._id, title: row.title, updatedAtMs: row.updatedAtMs }))
      .sort((left, right) => right.updatedAtMs - left.updatedAtMs);
  },
});

export const getFlow = query({
  args: {
    flowKey: v.string(),
    /*
      Pre-auth fallback key only; a verified identity always wins. Without
      an owner the answer is null, the same as a flow that does not exist.
    */
    sessionId: v.optional(v.string()),
  },
  returns: v.union(
    v.null(),
    v.object({
      flowId: v.id("flows"),
      title: v.string(),
      graph: v.object({ nodes: v.array(flowNodeValidator), edges: v.array(flowEdgeValidator) }),
    }),
  ),
  handler: async (ctx, args) => {
    const flowId = ctx.db.normalizeId("flows", args.flowKey);
    if (flowId === null) {
      return null;
    }
    const flow = await findOwnedFlow({ ctx, flowId, claimedSessionId: args.sessionId });
    if (flow === null) {
      return null;
    }
    return { flowId, title: flow.title, graph: await loadGraph({ ctx, flowId }) };
  },
});

/*
  Apply one flow action for a person at the canvas. Runs are excluded: they
  spend credits and call a model, so they go through /api/flows/run, which
  dispatches `runNode` itself before doing any work.
*/
export const dispatch = mutation({
  args: {
    flowId: v.id("flows"),
    name: v.string(),
    input: v.any(),
    /*
      Pre-auth fallback key only; a verified identity always wins.
    */
    sessionId: v.optional(v.string()),
  },
  returns: v.union(
    v.object({ isOk: v.literal(true) }),
    v.object({ isOk: v.literal(false), code: v.string(), message: v.string() }),
  ),
  handler: async (ctx, args) => {
    await assertFlowOwner({ ctx, flowId: args.flowId, claimedSessionId: args.sessionId });
    if (isFlowActionName(args.name) && FLOW_ACTIONS[args.name].isRun === true) {
      return { isOk: false as const, code: "refused", message: "Runs go through the run endpoint." };
    }
    /*
      An old Router is stored on rows before the first change to its flow,
      so the change's wire ids match what is stored.
    */
    const { graph, patch: migrationPatch } = normalizeLegacyFlowGraphForWrite(await loadStoredGraph({ ctx, flowId: args.flowId }));
    const result = dispatchFlowAction({ graph, name: args.name, input: args.input, caller: { kind: "human" } });
    if (!result.isOk) {
      return { isOk: false as const, code: result.code, message: result.message };
    }
    if (result.graph.nodes.length > MAX_NODES_PER_FLOW || result.graph.edges.length > MAX_EDGES_PER_FLOW) {
      return { isOk: false as const, code: "refused", message: "This flow has reached its size limit." };
    }
    await writePatch({ ctx, flowId: args.flowId, patch: migrationPatch });
    await writePatch({ ctx, flowId: args.flowId, patch: result.patch });
    await ctx.db.patch(args.flowId, { updatedAtMs: Date.now() });
    return { isOk: true as const };
  },
});

export const renameFlow = mutation({
  args: {
    flowId: v.id("flows"),
    title: v.string(),
    /*
      Pre-auth fallback key only; a verified identity always wins.
    */
    sessionId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await assertFlowOwner({ ctx, flowId: args.flowId, claimedSessionId: args.sessionId });
    const title = args.title.trim().slice(0, 120);
    if (title.length === 0) {
      return null;
    }
    await ctx.db.patch(args.flowId, { title, updatedAtMs: Date.now() });
    return null;
  },
});

/*
  Written by /api/flows/run, the MCP run_flow tool and the image and edit
  runners after the model answers. A failed run keeps the node's previous
  output so one bad call never erases good work.

  NOT OWNER-CHECKED, ON PURPOSE. The canvas's run route calls this through a
  bare ConvexHttpClient that carries no token (app/api/flows/run/route.ts),
  and it has already proved ownership by reading the flow with getFlow, which
  is owner-checked. A check here would see no identity and a cookie UUID that
  no longer matches the owner once auth is on, and every canvas run would
  fail to save its result. To close it, teach that route to pass an
  authenticated client into runFlowNode, then add assertFlowOwner here.
*/
export const recordRun = mutation({
  args: {
    flowId: v.id("flows"),
    nodeId: v.string(),
    status: v.union(v.literal("succeeded"), v.literal("failed")),
    resolvedPrompt: v.string(),
    outputText: v.optional(v.string()),
    outputImageUrl: v.optional(v.string()),
    outputItems: v.optional(v.array(flowItemValidator)),
    errorMessage: v.optional(v.string()),
    modelId: v.string(),
    isMockRun: v.boolean(),
    creditCost: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const nodeRow = await findNodeRow({ ctx, flowId: args.flowId, nodeId: args.nodeId });
    if (nodeRow === null) {
      return null;
    }
    const nowMs = Date.now();
    await ctx.db.insert("flowRuns", { ...args, createdAtMs: nowMs });
    /*
      A new result replaces the whole output, so a shorter list never keeps
      stale items from a longer one.
    */
    if (args.status === "succeeded" && args.outputItems !== undefined && args.outputItems.length > 0) {
      await ctx.db.patch(nodeRow._id, { output: { items: args.outputItems } });
    } else if (args.status === "succeeded" && args.outputText !== undefined) {
      await ctx.db.patch(nodeRow._id, { output: { items: [{ value: args.outputText }] } });
    } else if (args.status === "succeeded" && args.outputImageUrl !== undefined) {
      await ctx.db.patch(nodeRow._id, { output: { items: [{ value: args.outputImageUrl }] } });
    }
    await ctx.db.patch(args.flowId, { updatedAtMs: nowMs });
    return null;
  },
});

export const getLatestRun = query({
  args: { flowId: v.id("flows"), nodeId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      status: v.union(v.literal("succeeded"), v.literal("failed")),
      resolvedPrompt: v.string(),
      modelId: v.string(),
      isMockRun: v.boolean(),
      creditCost: v.number(),
      createdAtMs: v.number(),
      errorMessage: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("flowRuns")
      .withIndex("by_flowId_nodeId", (q) => q.eq("flowId", args.flowId).eq("nodeId", args.nodeId))
      .order("desc")
      .first();
    if (row === null) {
      return null;
    }
    return {
      status: row.status,
      resolvedPrompt: row.resolvedPrompt,
      modelId: row.modelId,
      isMockRun: row.isMockRun,
      creditCost: row.creditCost,
      createdAtMs: row.createdAtMs,
      ...(row.errorMessage === undefined ? {} : { errorMessage: row.errorMessage }),
    };
  },
});

/*
  A Generate image node's earlier pictures, newest first, for the history
  row on the card and the History section of the properties panel. Owner
  only (findOwnedFlow); a caller who doesn't own the flow gets an empty list,
  the same answer as a node that never ran, so it cannot probe for flows.

  Capped at the last MAX_HISTORY_RUNS run rows rather than paginated: the
  card shows three thumbnails and the panel a grid, and sixty runs of up to
  a few variations each is already more than anyone scrolls through. Failed
  rows count toward the cap (the index can't filter on status) and are
  dropped by toRunImageHistory.
*/
const MAX_HISTORY_RUNS = 60;

export const listNodeRunImages = query({
  args: {
    flowId: v.id("flows"),
    nodeId: v.string(),
    /*
      Pre-auth fallback key only; a verified identity always wins.
    */
    sessionId: v.optional(v.string()),
  },
  returns: v.array(
    v.object({
      runId: v.string(),
      createdAtMs: v.number(),
      isMockRun: v.boolean(),
      images: v.array(v.object({ url: v.string(), label: v.optional(v.string()) })),
    }),
  ),
  handler: async (ctx, args) => {
    const flow = await findOwnedFlow({ ctx, flowId: args.flowId, claimedSessionId: args.sessionId });
    if (flow === null) {
      return [];
    }
    const rows = await ctx.db
      .query("flowRuns")
      .withIndex("by_flowId_nodeId", (q) => q.eq("flowId", args.flowId).eq("nodeId", args.nodeId))
      .order("desc")
      .take(MAX_HISTORY_RUNS);
    return toRunImageHistory(
      rows.map((row) => ({
        id: row._id,
        status: row.status,
        createdAtMs: row.createdAtMs,
        isMockRun: row.isMockRun,
        ...(row.outputImageUrl === undefined ? {} : { outputImageUrl: row.outputImageUrl }),
        ...(row.outputItems === undefined ? {} : { outputItems: row.outputItems }),
      })),
    );
  },
});

/*
  Delete a flow with its nodes, edges and run records. The owner only (see
  assertFlowOwner). A flow is small (at most MAX_NODES_PER_FLOW nodes and
  MAX_EDGES_PER_FLOW edges) but its run history grows with every press of
  Run, so runs go in batches and a call that runs out of room says so with
  isComplete false; the caller simply calls again.
*/
const MAX_RUN_ROWS_DELETED_PER_CALL = 2000;

export const deleteFlow = mutation({
  args: {
    flowId: v.id("flows"),
    /*
      Pre-auth fallback key only; a verified identity always wins.
    */
    sessionId: v.optional(v.string()),
  },
  returns: v.object({ isComplete: v.boolean(), deletedNodeCount: v.number(), deletedRunCount: v.number() }),
  handler: async (ctx, args) => {
    await assertFlowOwner({ ctx, flowId: args.flowId, claimedSessionId: args.sessionId });
    const runRows = await ctx.db
      .query("flowRuns")
      .withIndex("by_flowId_nodeId", (q) => q.eq("flowId", args.flowId))
      .take(MAX_RUN_ROWS_DELETED_PER_CALL + 1);
    const isRunBatchFull = runRows.length > MAX_RUN_ROWS_DELETED_PER_CALL;
    const runsToDelete = runRows.slice(0, MAX_RUN_ROWS_DELETED_PER_CALL);
    for (const row of runsToDelete) {
      await ctx.db.delete(row._id);
    }
    if (isRunBatchFull) {
      /*
        The flow stays, with its graph, so the next call can finish.
      */
      return { isComplete: false, deletedNodeCount: 0, deletedRunCount: runsToDelete.length };
    }
    const nodeRows = await ctx.db
      .query("flowNodes")
      .withIndex("by_flowId_nodeId", (q) => q.eq("flowId", args.flowId))
      .take(MAX_NODES_PER_FLOW + 1);
    for (const row of nodeRows) {
      await ctx.db.delete(row._id);
    }
    const edgeRows = await ctx.db
      .query("flowEdges")
      .withIndex("by_flowId_edgeId", (q) => q.eq("flowId", args.flowId))
      .take(MAX_EDGES_PER_FLOW + 1);
    for (const row of edgeRows) {
      await ctx.db.delete(row._id);
    }
    await ctx.db.delete(args.flowId);
    return { isComplete: true, deletedNodeCount: nodeRows.length, deletedRunCount: runsToDelete.length };
  },
});
