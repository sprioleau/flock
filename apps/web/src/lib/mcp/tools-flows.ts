import "server-only";
import sharp from "sharp";
import type { CallToolResult, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  estimatePlanCost,
  FLOW_ACTIONS,
  FLOW_NODE_SPECS,
  FLOW_RECIPES,
  FLOW_RUN_CREDIT_COST,
  findNode,
  getIncomingEdges,
  getNodeOutputItems,
  getOutputNodeIds,
  getRouterSlots,
  isRunnableKind,
  layoutFlowGraph,
  planRun,
  planRunAll,
  resolveTextAnchor,
  type FlowActionName,
  type FlowGraph,
  type FlowItem,
  type FlowNode,
  type RunCostEstimate,
} from "@flock/flows";
import type { BrandKitContextInput } from "@/app/api/chat/brand-context";
import { resolveChatModel, selectChatProvider } from "@/app/api/chat/provider";
import { runFlowNode, toFlowBrand, type FlowRunServices } from "@/app/api/flows/run/run-node";
import type { McpCaller } from "./caller";
import { silentProgress, type ToolProgress } from "./progress";
import { McpToolError } from "./errors";
import {
  createProgress,
  decodeCursor,
  errorResult,
  IDEMPOTENCY_KEY_DESCRIPTION,
  idempotencyKeySchema,
  pageRows,
  requireConfirmation,
  withIdempotency,
  type ConfirmationPreview,
  type RegisterTools,
} from "./tool-kit";

/*
  Flows: Flock's visual composer. A flow is a graph of nodes (typed copy,
  images, the brand, model steps that write copy or make images, free
  image edits and named outputs) joined by typed wires. A person builds one
  on /flows/<id> and presses Run; each runnable step runs on the server
  through /api/flows/run, upstream first.

  These tools give an agent the same loop: list, read, create (blank or
  from a gallery recipe), edit through the same `flows.dispatch` mutation
  the canvas calls, run through the same runFlowNode the run route calls,
  and read back the latest runs.

  Convex treats a flow id as a capability (anyone holding it may read and
  edit). Here every id is checked against the caller's own flows first,
  and someone else's id reads as "not found".
*/

const MAX_ACTIONS_PER_EDIT = 50;
const MAX_TEXT_PREVIEW_CHARS = 160;
const MAX_ITEM_CHARS = 2_000;
const MAX_ITEMS_SHOWN = 8;
const MAX_IMAGES_SHOWN = 4;
const MAX_SOURCE_IMAGE_BYTES = 20_000_000;
const PREVIEW_WIDTH = 600;

/*
  Actions an agent may dispatch. runNode is excluded: runs spend credits
  and go through run_flow, as the canvas sends them through the run route.
*/
const EDIT_ACTION_NAMES = (Object.keys(FLOW_ACTIONS) as FlowActionName[]).filter(
  (name) => FLOW_ACTIONS[name].isRun !== true,
) as [FlowActionName, ...FlowActionName[]];

/*
  ---------------------------------------------------------------------------
  Ownership
  ---------------------------------------------------------------------------
*/

export interface LoadedFlow {
  flowId: Id<"flows">;
  title: string;
  graph: FlowGraph;
}

export async function loadOwnedFlow(caller: McpCaller, flowId: string): Promise<LoadedFlow> {
  const flows = await caller.convex.query(api.flows.listMyFlows, { sessionId: caller.sessionId });
  if (!flows.some((flow) => flow.flowId === flowId)) {
    throw new McpToolError(`No flow with id ${flowId}.`, { code: "NOT_FOUND", next: "Call list_flows for your flow ids." });
  }
  const flow = await caller.convex.query(api.flows.getFlow, { flowKey: flowId, sessionId: caller.sessionId });
  if (flow === null) {
    throw new McpToolError(`No flow with id ${flowId}.`, { code: "NOT_FOUND", next: "Call list_flows for your flow ids." });
  }
  return { flowId: flow.flowId, title: flow.title, graph: flow.graph as FlowGraph };
}

export function buildFlowUrl({ origin, flowId }: { origin: string; flowId: string }): string {
  return `${origin}/flows/${flowId}`;
}

/*
  ---------------------------------------------------------------------------
  Reading a flow
  ---------------------------------------------------------------------------
*/

function clip(text: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars - 1).trimEnd()}…` : flat;
}

function describeNodeName(node: FlowNode): string {
  const label = FLOW_NODE_SPECS[node.kind].label;
  return node.title === undefined ? label : `${node.title} (${label})`;
}

function describeVariables(variables: Record<string, string[]> | undefined): string | null {
  const entries = Object.entries(variables ?? {}).filter(([, values]) => values.length > 0);
  if (entries.length === 0) {
    return null;
  }
  return entries.map(([name, values]) => `{${name}}: ${values.join(" | ")}`).join("; ");
}

function describeSettings({ graph, node }: { graph: FlowGraph; node: FlowNode }): string[] {
  switch (node.kind) {
    case "text":
      return [
        `text: "${clip(node.data.text, MAX_TEXT_PREVIEW_CHARS)}"`,
        describeVariables(node.data.variables),
      ].filter((line): line is string => line !== null);
    case "prompt":
      return [
        `instruction: "${clip(node.data.instruction, MAX_TEXT_PREVIEW_CHARS)}"`,
        (node.data.listCount ?? 1) > 1 ? `writes a list of ${node.data.listCount}` : null,
        describeVariables(node.data.variables),
      ].filter((line): line is string => line !== null);
    case "image":
      return [node.data.source.kind === "none" ? "no image chosen yet" : `image: ${node.data.source.url}`];
    case "generate":
      return (node.data.variations ?? 1) > 1 ? [`${node.data.variations} variations per prompt`] : [];
    case "resize":
      return [`preset ${node.data.preset ?? "hero"}, keeps the ${node.data.focus ?? "center"}`];
    case "compose":
      return [
        `logo ${node.data.logoCorner ?? "top-left"}${node.data.logoSize === undefined ? "" : ` at ${node.data.logoSize}% wide`}, text ${resolveTextAnchor(node.data)} in ${node.data.textColor ?? "white"}${node.data.overlay === undefined ? "" : `, overlay ${node.data.overlay}`}`,
      ];
    case "output":
      return node.data.name === undefined ? [] : [`name: "${node.data.name}"`];
    case "note":
      return [`"${clip(node.data.text, MAX_TEXT_PREVIEW_CHARS)}"`];
    case "group":
      return [
        `label: "${node.data.label}"`,
        node.data.memberIds === undefined
          ? "holds the nodes inside its frame (no member list yet)"
          : `holds ${node.data.memberIds.length === 0 ? "no nodes" : node.data.memberIds.join(", ")}`,
      ];
    case "router":
      return getRouterSlots({ graph, nodeId: node.id }).map((slot) =>
        slot.type === null
          ? `next free input: ${slot.inputPortId}`
          : `row ${slot.slot}: ${slot.inputPortId} <- ${slot.inputEdge === undefined ? "nothing yet" : `${slot.inputEdge.source}.${slot.inputEdge.sourceHandle}`} (${slot.type}), sends the same on ${slot.outputPortId}`,
      );
    case "brand":
      return [];
  }
}

function describeItems(items: FlowItem[] | undefined, maxChars: number): string {
  if (items === undefined) {
    return "none yet";
  }
  const shown = items
    .slice(0, MAX_ITEMS_SHOWN)
    .map((item) => `${item.label === undefined ? "" : `[${item.label}] `}${clip(item.value, maxChars)}`);
  const more = items.length > MAX_ITEMS_SHOWN ? ` (+${items.length - MAX_ITEMS_SHOWN} more)` : "";
  return `${items.length} item${items.length === 1 ? "" : "s"}: ${shown.join(" | ")}${more}`;
}

/*
  The run plan for Run flow (or for one node) and what it will cost,
  priced the way the canvas prices its confirm step.
*/
export function planFlowRun({
  graph,
  nodeId,
  shouldReuseOutputs,
}: {
  graph: FlowGraph;
  nodeId: string | null;
  shouldReuseOutputs: boolean;
}): { plan: string[]; estimate: RunCostEstimate } {
  if (nodeId !== null && findNode({ graph, nodeId }) === undefined) {
    throw new McpToolError(`This flow has no node ${nodeId}.`, {
      code: "NOT_FOUND",
      next: "Call get_flow for this flow's node ids.",
    });
  }
  let plan: string[];
  try {
    plan = nodeId === null ? planRunAll(graph) : planRun({ graph, nodeId, shouldReuseOutputs });
  } catch {
    throw new McpToolError("This flow has a loop, so it can't run.", {
      code: "CONFLICT",
      next: "Call get_flow to find the wire that closes the loop, then remove it with edit_flow (disconnect).",
    });
  }
  return { plan, estimate: estimatePlanCost({ graph, plan }) };
}

function describeEstimate({ graph, estimate }: { graph: FlowGraph; estimate: RunCostEstimate }): string {
  if (estimate.lines.length === 0) {
    return "Nothing to run yet.";
  }
  const steps = estimate.lines.map((line) => {
    const node = findNode({ graph, nodeId: line.nodeId });
    const name = node === undefined ? line.nodeId : `${line.nodeId} ${describeNodeName(node)}`;
    return `${name}: ${line.runs} run${line.runs === 1 ? "" : "s"}, ${line.credits} credit${line.credits === 1 ? "" : "s"}`;
  });
  return `${steps.join("; ")}. Total ${estimate.totalCredits} credit${estimate.totalCredits === 1 ? "" : "s"}.`;
}

export interface FlowNodeView {
  id: string;
  kind: FlowNode["kind"];
  name: string;
  isBypassed: boolean;
  data: unknown;
  inputs: { edgeId: string; fromNodeId: string; fromPort: string; toPort: string; type: string }[];
  output: FlowItem[] | null;
}

export interface FlowView {
  flowId: string;
  title: string;
  editorUrl: string;
  outline: string;
  nodes: FlowNodeView[];
  runAll: { steps: string[]; totalRuns: number; totalCredits: number };
}

function capItems(items: FlowItem[] | undefined): FlowItem[] | null {
  if (items === undefined) {
    return null;
  }
  return items.map((item) => ({ ...item, value: item.value.slice(0, MAX_ITEM_CHARS) }));
}

export function describeFlow({ flow, origin }: { flow: LoadedFlow; origin: string }): FlowView {
  const { graph } = flow;
  const lines: string[] = [`Flow "${flow.title}" (id ${flow.flowId}), ${graph.nodes.length} nodes.`];
  const nodes: FlowNodeView[] = [];
  for (const node of graph.nodes) {
    const incoming = getIncomingEdges({ graph, nodeId: node.id });
    const outputs = getNodeOutputItems({ graph, node });
    const hasOutput = node.kind !== "note" && node.kind !== "group" && node.kind !== "brand";
    lines.push(`- ${node.id}: ${describeNodeName(node)}${node.isBypassed === true ? " [bypassed]" : ""}`);
    for (const setting of describeSettings({ graph, node })) {
      lines.push(`    ${setting}`);
    }
    if (incoming.length > 0) {
      lines.push(
        `    in: ${incoming.map((edge) => `${edge.targetHandle} <- ${edge.source}.${edge.sourceHandle} (${edge.portType})`).join("; ")}`,
      );
    }
    if (hasOutput) {
      lines.push(`    output: ${describeItems(outputs, MAX_TEXT_PREVIEW_CHARS)}`);
    }
    nodes.push({
      id: node.id,
      kind: node.kind,
      name: describeNodeName(node),
      isBypassed: node.isBypassed === true,
      data: node.data,
      inputs: incoming.map((edge) => ({
        edgeId: edge.id,
        fromNodeId: edge.source,
        fromPort: edge.sourceHandle,
        toPort: edge.targetHandle,
        type: edge.portType,
      })),
      output: hasOutput ? capItems(outputs) : null,
    });
  }
  let runAll: FlowView["runAll"] = { steps: [], totalRuns: 0, totalCredits: 0 };
  try {
    const { plan, estimate } = planFlowRun({ graph, nodeId: null, shouldReuseOutputs: false });
    runAll = { steps: plan, totalRuns: estimate.totalRuns, totalCredits: estimate.totalCredits };
    lines.push(`Run flow: ${describeEstimate({ graph, estimate })}`);
  } catch (error) {
    lines.push(error instanceof McpToolError ? error.message : "This flow can't run as it is.");
  }
  const editorUrl = buildFlowUrl({ origin, flowId: flow.flowId });
  lines.push(`Open it in Flock: ${editorUrl}`);
  return { flowId: flow.flowId, title: flow.title, editorUrl, outline: lines.join("\n"), nodes, runAll };
}

/*
  ---------------------------------------------------------------------------
  Editing
  ---------------------------------------------------------------------------
*/

export interface FlowEditAction {
  name: FlowActionName;
  input: Record<string, unknown>;
}

export interface FlowEditOutcome {
  appliedCount: number;
  /*
    Ids minted for addNode and connect calls that came without one, in
    action order, so the agent can wire what it just added.
  */
  createdIds: { actionIndex: number; id: string }[];
  failure: { actionIndex: number; name: string; message: string } | null;
  isArranged: boolean;
}

/*
  What an edit that removes nodes would take away, named so the person can
  say yes to it. Used for the confirmation preview.
*/
export async function describeNodeRemoval({
  caller,
  flowId,
  actions,
}: {
  caller: McpCaller;
  flowId: string;
  actions: FlowEditAction[];
}): Promise<ConfirmationPreview> {
  const flow = await loadOwnedFlow(caller, flowId);
  const ids = new Set(
    actions
      .filter((action) => action.name === "removeNodes")
      .flatMap((action) => (Array.isArray(action.input.ids) ? action.input.ids.filter((id): id is string => typeof id === "string") : [])),
  );
  const nodes = flow.graph.nodes.filter((node) => ids.has(node.id));
  const wireCount = flow.graph.edges.filter((edge) => ids.has(edge.source) || ids.has(edge.target)).length;
  const names = nodes.map((node) => `${node.id} ${describeNodeName(node)}`);
  const nodeText = nodes.length === 0 ? "no matching nodes" : `${nodes.length} node${nodes.length === 1 ? "" : "s"} (${names.join(", ")})`;
  return {
    description: `Edit "${flow.title}" and permanently remove ${nodeText} and ${wireCount} wire${wireCount === 1 ? "" : "s"} attached to ${nodes.length === 1 ? "it" : "them"}. This cannot be undone.`,
    details: { flowId: flow.flowId, title: flow.title, removedNodes: names, removedWireCount: wireCount },
  };
}

export async function editFlow({
  caller,
  flowId,
  title,
  actions,
  progress = silentProgress,
}: {
  caller: McpCaller;
  flowId: string;
  title: string | null;
  actions: FlowEditAction[];
  progress?: ToolProgress;
}): Promise<FlowEditOutcome> {
  const flow = await loadOwnedFlow(caller, flowId);
  if (title === null && actions.length === 0) {
    throw new McpToolError("Pass a title or at least one action.", {
      code: "INVALID_INPUT",
      next: "Call edit_flow again with a title, actions or both.",
    });
  }
  progress.setTotal(actions.length + (title === null ? 0 : 1) + 1);
  if (title !== null) {
    await progress.step("flow.renaming");
    await caller.convex.mutation(api.flows.renameFlow, { flowId: flow.flowId, title, sessionId: caller.sessionId });
  }

  const createdIds: FlowEditOutcome["createdIds"] = [];
  let shouldArrange = false;
  let appliedCount = 0;
  let failure: FlowEditOutcome["failure"] = null;
  for (const [index, action] of actions.entries()) {
    await progress.step("flow.editing", { index: index + 1, count: actions.length, action: action.name });
    let input = action.input;
    let mintedId: string | null = null;
    /*
      As the canvas does: mint ids here so the reply can name them. A node
      added without a position goes at the origin and the flow is
      arranged into columns afterwards (the canvas's Clean up).
    */
    if ((action.name === "addNode" || action.name === "connect") && typeof input.id !== "string") {
      mintedId = globalThis.crypto.randomUUID();
      input = { ...input, id: mintedId };
    }
    const isUnplaced = action.name === "addNode" && input.position === undefined;
    if (isUnplaced) {
      input = { ...input, position: { x: 0, y: 0 } };
    }
    const result = await caller.convex.mutation(api.flows.dispatch, {
      flowId: flow.flowId,
      name: action.name,
      input,
      sessionId: caller.sessionId,
    });
    if (!result.isOk) {
      failure = { actionIndex: index, name: action.name, message: result.message };
      break;
    }
    appliedCount += 1;
    shouldArrange = shouldArrange || isUnplaced;
    if (mintedId !== null) {
      createdIds.push({ actionIndex: index, id: mintedId });
    }
  }

  /*
    Arranged even after a refusal, so the nodes that did land never sit
    stacked at the origin.
  */
  if (shouldArrange) {
    await progress.step("flow.arranging");
    const updated = await loadOwnedFlow(caller, flowId);
    const positions = layoutFlowGraph({ graph: updated.graph });
    const moves = Object.entries(positions).map(([id, position]) => ({ id, position }));
    if (moves.length > 0) {
      await caller.convex.mutation(api.flows.dispatch, {
        flowId: flow.flowId,
        name: "moveNodes",
        input: { moves },
        sessionId: caller.sessionId,
      });
    }
  }
  return { appliedCount, createdIds, failure, isArranged: shouldArrange };
}

/*
  ---------------------------------------------------------------------------
  Running
  ---------------------------------------------------------------------------
*/

/*
  Who pays, whose brand and whose library, for an MCP caller: the same
  Convex functions the cookie path reaches, called with the caller's own
  verified token. There is no owner override over MCP and no mock header.
*/
export function createMcpRunServices(caller: McpCaller): FlowRunServices {
  return {
    convex: caller.convex,
    chargeCredits: async ({ amount, isMockRun }) => {
      if (isMockRun || amount === 0) {
        return { isAllowed: true, isUnlimited: isMockRun, remaining: null, message: "" };
      }
      const result = await caller.convex.mutation(api.authCredits.spend, { sessionId: caller.sessionId, amount });
      return {
        isAllowed: result.isAllowed,
        isUnlimited: false,
        remaining: result.balance === null ? null : result.balance.remaining,
        message: result.isAllowed ? "" : `Not enough credits for this step (${amount}). They refill automatically.`,
      };
    },
    readBrand: async () => {
      const kit = await caller.convex
        .query(api.brandKits.getActiveBrandKit, { sessionId: caller.sessionId })
        .catch(() => null);
      return kit === null ? null : toFlowBrand(kit as unknown as BrandKitContextInput);
    },
    storeImage: async ({ base64, mimeType, prompt, alt }) => {
      try {
        const postUrl = await caller.convex.mutation(api.files.generateUploadUrl, {});
        const bytes = Buffer.from(base64, "base64");
        const upload = await fetch(postUrl, {
          method: "POST",
          headers: { "Content-Type": mimeType },
          body: new Blob([new Uint8Array(bytes)], { type: mimeType }),
        });
        if (!upload.ok) {
          return { isStored: false, message: "the image couldn't be saved to storage." };
        }
        const { storageId } = (await upload.json()) as { storageId: Id<"_storage"> };
        const registered = await caller.convex.mutation(api.assets.register, {
          sessionId: caller.sessionId,
          storageId,
          kind: "generated",
          alt,
          ...(prompt === undefined ? {} : { prompt }),
        });
        return { isStored: true, src: registered.url };
      } catch {
        return { isStored: false, message: "the image couldn't be saved to storage." };
      }
    },
    selectTextModel: () => {
      const selection = selectChatProvider({ requestedProviderId: undefined, hasOwnerOverride: false, isMockForced: false });
      return {
        modelId: selection.modelId,
        isMockRun: selection.isUsingMockModel,
        model: selection.isUsingMockModel
          ? null
          : resolveChatModel({
              requestedProviderId: undefined,
              hasOwnerOverride: false,
              isMockForced: false,
              createMockModel: () => {
                throw new Error("Mock model requested after a real provider was selected");
              },
            }).model,
      };
    },
    isImageMockForced: false,
  };
}

export interface FlowStepResult {
  nodeId: string;
  name: string;
  status: "succeeded" | "failed";
  items: FlowItem[];
  failedCount: number;
  creditsCharged: number;
  isMockRun: boolean;
  message: string | null;
}

export type RunFlowOutcome = {
  status: "succeeded" | "failed";
  plan: string[];
  steps: FlowStepResult[];
  creditsCharged: number;
  remainingCredits: number | null;
  /*
    Results of the flow's end nodes (Outputs, or the last steps when
    there are none) after the run.
  */
  results: { nodeId: string; name: string; items: FlowItem[] }[];
};

export interface FlowRunQuote {
  flow: LoadedFlow;
  plan: string[];
  estimate: RunCostEstimate;
  estimateText: string;
}

/*
  What a run would do and cost, checked the way a run is checked, so a run
  that cannot start is refused before anyone is asked to pay for it.
*/
export async function quoteFlowRun({
  caller,
  flowId,
  nodeId,
  shouldReuseOutputs,
}: {
  caller: McpCaller;
  flowId: string;
  nodeId: string | null;
  shouldReuseOutputs: boolean;
}): Promise<FlowRunQuote> {
  const flow = await loadOwnedFlow(caller, flowId);
  const { plan, estimate } = planFlowRun({ graph: flow.graph, nodeId, shouldReuseOutputs });
  if (plan.length === 0) {
    throw new McpToolError("Nothing to run yet. Write a Prompt or wire one into Generate image first.", {
      code: "INVALID_INPUT",
      next: "Call edit_flow to add or fill a Prompt or Generate image step, then run again.",
    });
  }
  const overLimitId = estimate.overLimitNodeIds[0];
  if (overLimitId !== undefined) {
    const line = estimate.lines.find((candidate) => candidate.nodeId === overLimitId);
    throw new McpToolError(
      `Step ${overLimitId} would run ${line?.runs ?? "too many"} times, over the limit of 16. Switch some items off.`,
      { code: "INVALID_INPUT", next: "Call edit_flow to cut the step's list or variables, then run again." },
    );
  }
  return { flow, plan, estimate, estimateText: describeEstimate({ graph: flow.graph, estimate }) };
}

/*
  The confirmation preview for a run that spends credits: each step with its
  price, then the total.
*/
export function describeRunQuote(quote: FlowRunQuote): ConfirmationPreview {
  return {
    description: `Run flow "${quote.flow.title}" for ${quote.estimate.totalCredits} credit${quote.estimate.totalCredits === 1 ? "" : "s"}. ${quote.estimateText}`,
    details: {
      flowId: quote.flow.flowId,
      plan: quote.plan,
      totalRuns: quote.estimate.totalRuns,
      totalCredits: quote.estimate.totalCredits,
      lines: quote.estimate.lines,
    },
  };
}

/*
  Runs the plan. The caller has already shown the price and got a yes when
  it costs credits (requireConfirmation in the tool), so this goes ahead.
*/
export async function runFlow({
  caller,
  flowId,
  nodeId,
  shouldReuseOutputs,
  services = createMcpRunServices(caller),
  progress = silentProgress,
}: {
  caller: McpCaller;
  flowId: string;
  nodeId: string | null;
  shouldReuseOutputs: boolean;
  services?: FlowRunServices;
  progress?: ToolProgress;
}): Promise<RunFlowOutcome> {
  const { flow, plan } = await quoteFlowRun({ caller, flowId, nodeId, shouldReuseOutputs });

  progress.setTotal(plan.length);
  const steps: FlowStepResult[] = [];
  let remainingCredits: number | null = null;
  for (const [index, stepNodeId] of plan.entries()) {
    /*
      Read the flow again before each step: the step before it just wrote
      the output this one reads.
    */
    const current = index === 0 ? flow : await loadOwnedFlow(caller, flowId);
    const node = findNode({ graph: current.graph, nodeId: stepNodeId });
    const name = node === undefined ? stepNodeId : describeNodeName(node);
    const result = await progress.during(
      { step: "flow.running", values: { index: index + 1, count: plan.length, name } },
      () =>
        runFlowNode({
          flowId: current.flowId,
          graph: current.graph,
          nodeId: stepNodeId,
          /*
            The person approved this call in their MCP client and, for a
            plan that costs credits, after seeing its price (confirmationId).
          */
          caller: { kind: "agent", isApprovedByHuman: true },
          services,
        }),
    );
    if (!result.isOk) {
      steps.push({
        nodeId: stepNodeId,
        name,
        status: "failed",
        items: [],
        failedCount: 0,
        creditsCharged: 0,
        isMockRun: false,
        message: result.message,
      });
      break;
    }
    remainingCredits = result.remaining ?? remainingCredits;
    steps.push({
      nodeId: stepNodeId,
      name,
      status: "succeeded",
      items: result.items,
      failedCount: result.failedCount,
      creditsCharged: result.creditsCharged,
      isMockRun: result.isMockRun,
      message: result.failedCount === 0 ? null : `${result.failedCount} of its runs didn't finish.`,
    });
  }

  const finalFlow = await loadOwnedFlow(caller, flowId);
  const endIds =
    nodeId !== null
      ? [nodeId]
      : getOutputNodeIds(finalFlow.graph).filter((id) => {
          const node = findNode({ graph: finalFlow.graph, nodeId: id });
          return node !== undefined && (node.kind === "output" || node.kind === "router" || isRunnableKind(node.kind));
        });
  const results = endIds.flatMap((id) => {
    const node = findNode({ graph: finalFlow.graph, nodeId: id });
    const items = node === undefined ? undefined : getNodeOutputItems({ graph: finalFlow.graph, node });
    return node === undefined || items === undefined ? [] : [{ nodeId: id, name: describeNodeName(node), items }];
  });
  return {
    status: steps.every((step) => step.status === "succeeded") ? "succeeded" : "failed",
    plan,
    steps,
    creditsCharged: steps.reduce((total, step) => total + step.creditsCharged, 0),
    remainingCredits,
    results,
  };
}

/*
  ---------------------------------------------------------------------------
  Run history
  ---------------------------------------------------------------------------
*/

export interface FlowRunRecord {
  nodeId: string;
  name: string;
  lastRun: {
    status: "succeeded" | "failed";
    ranAt: string;
    modelId: string;
    isMockRun: boolean;
    creditCost: number;
    errorMessage: string | null;
    resolvedPrompt: string;
  } | null;
  output: FlowItem[] | null;
}

export async function getFlowRuns({
  caller,
  flowId,
  nodeId,
}: {
  caller: McpCaller;
  flowId: string;
  nodeId: string | null;
}): Promise<{ flow: LoadedFlow; records: FlowRunRecord[] }> {
  const flow = await loadOwnedFlow(caller, flowId);
  const nodes =
    nodeId === null
      ? flow.graph.nodes.filter((node) => isRunnableKind(node.kind))
      : flow.graph.nodes.filter((node) => node.id === nodeId);
  if (nodeId !== null && nodes.length === 0) {
    throw new McpToolError(`This flow has no node ${nodeId}.`, {
      code: "NOT_FOUND",
      next: "Call get_flow for this flow's node ids.",
    });
  }
  const records = await Promise.all(
    nodes.map(async (node): Promise<FlowRunRecord> => {
      const run = await caller.convex.query(api.flows.getLatestRun, { flowId: flow.flowId, nodeId: node.id });
      return {
        nodeId: node.id,
        name: describeNodeName(node),
        lastRun:
          run === null
            ? null
            : {
                status: run.status,
                ranAt: new Date(run.createdAtMs).toISOString(),
                modelId: run.modelId,
                isMockRun: run.isMockRun,
                creditCost: run.creditCost,
                errorMessage: run.errorMessage ?? null,
                resolvedPrompt: clip(run.resolvedPrompt, nodeId === null ? 300 : MAX_ITEM_CHARS),
              },
        output: capItems(getNodeOutputItems({ graph: flow.graph, node })),
      };
    }),
  );
  return { flow, records };
}

/*
  ---------------------------------------------------------------------------
  Images in results
  ---------------------------------------------------------------------------
*/

function isImageUrl(value: string): boolean {
  return /^https:\/\/\S+$/.test(value) && !/\s/.test(value);
}

async function fetchImageBlocks(urls: string[]): Promise<CallToolResult["content"]> {
  const blocks: CallToolResult["content"] = [];
  for (const url of urls.slice(0, MAX_IMAGES_SHOWN)) {
    try {
      const response = await fetch(url);
      const mimeType = response.headers.get("content-type") ?? "";
      if (!response.ok || !mimeType.startsWith("image/")) {
        continue;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.byteLength > MAX_SOURCE_IMAGE_BYTES) {
        continue;
      }
      /*
        A small JPEG is enough to see the result and keeps the reply light;
        the full image stays at its URL.
      */
      const preview = await sharp(bytes)
        .resize({ width: PREVIEW_WIDTH, withoutEnlargement: true })
        .jpeg({ quality: 75 })
        .toBuffer();
      blocks.push({ type: "image", data: preview.toString("base64"), mimeType: "image/jpeg" });
    } catch {
      /*
        A preview is a nicety; the URL is still in the text.
      */
    }
  }
  return blocks;
}

/*
  ---------------------------------------------------------------------------
  Tools
  ---------------------------------------------------------------------------
*/

const flowIdSchema = z.string().min(1).describe("A flow id from list_flows or create_flow.");

function describeRecipes(): string {
  return FLOW_RECIPES.map((recipe) => `- ${recipe.id}: ${recipe.description} Before running: ${recipe.howTo}`).join("\n");
}

const NODE_GUIDE = [
  "Node kinds and their data: text { text, variables? } (free copy; {name} in the text fans out over variables { name: [values] });",
  "prompt { instruction, listCount? 1-8, variables? } (writes copy with a model, 1 credit per run; inputs text and brand);",
  "image { source: { kind: \"url\", url } } (free);",
  `generate { variations? 1-4 } (makes an image, ${FLOW_RUN_CREDIT_COST.generate} credits per image; inputs text (the prompt, one wire), image (references) and brand);`,
  "brand {} (the active brand kit); resize { preset: hero|banner|square|tall, focus: center|top|bottom|left|right } (free);",
  "compose { logoCorner: one of 9 anchors top-left|top-center|top-right|middle-left|center|middle-right|bottom-left|bottom-center|bottom-right or none, logoSize: 5-60 (% of width), logoOffsetX and logoOffsetY: 0-45 (% of the shorter side, in from the anchor), textAnchor: one of the 9 anchors (replaces textPosition top|center|bottom), textAlign: left|center|right, textSize: 2-20 (% of width), textWidth: 20-100 (% of the width inside the margins; the headline wraps), lineHeight: 0.8-2, textOffsetX and textOffsetY: 0-45, textFont: sans|serif|display, textWeight: regular|bold, textColor: white|black|brand, overlay: gradient|tint|none, overlayColor: auto|black|white|brand, overlayStrength: 0-100 } (free; inputs image, logo (an image used as the logo, else the brand's logo), brand and text);",
  "router {} (tidies wiring: each input row in-1, in-2 and so on takes one wire of any type and sends exactly the same items out on out-1, out-2 and so on; get_flow lists its rows and next free input);",
  "output { name? } (a named result; its input port is items); note { text }; group { label, memberIds? } (a frame that holds the listed nodes and moves them together; make one with groupNodes, change it with setGroup, remove it with ungroup).",
  "Ports: other output and input ports are named by type (text, image or brand).",
].join(" ");

/*
  Run the flow and shape the reply: each step, the final outputs and image
  previews of any picture they hold.
*/
async function executeFlowRun({
  caller,
  flowId,
  nodeId,
  shouldReuseOutputs,
  origin,
  ctx,
}: {
  caller: McpCaller;
  flowId: string;
  nodeId: string | null;
  shouldReuseOutputs: boolean;
  origin: string;
  ctx: ServerContext;
}): Promise<CallToolResult> {
  const outcome = await runFlow({ caller, flowId, nodeId, shouldReuseOutputs, progress: createProgress(ctx) });
  const stepLines = outcome.steps.map((step) =>
    step.status === "failed"
      ? `- ${step.nodeId} ${step.name}: failed. ${step.message ?? ""}`.trim()
      : `- ${step.nodeId} ${step.name}: ${describeItems(step.items, MAX_TEXT_PREVIEW_CHARS)}${step.message === null ? "" : ` ${step.message}`}${step.isMockRun ? " (mock run)" : ""}`,
  );
  const resultLines = outcome.results.map(
    (result) => `- ${result.nodeId} ${result.name}: ${describeItems(result.items, MAX_ITEM_CHARS)}`,
  );
  const summary = [
    outcome.status === "succeeded"
      ? `Ran ${outcome.steps.length} step${outcome.steps.length === 1 ? "" : "s"} for ${outcome.creditsCharged} credit${outcome.creditsCharged === 1 ? "" : "s"}.`
      : `The run stopped at step ${outcome.steps.length} of ${outcome.plan.length} (${outcome.creditsCharged} credits spent).`,
    outcome.remainingCredits === null ? null : `${outcome.remainingCredits} credits left.`,
    "Steps:",
    ...stepLines,
    resultLines.length === 0 ? null : "Results:",
    ...resultLines,
    `Open it in Flock: ${buildFlowUrl({ origin, flowId })}`,
  ]
    .filter((line) => line !== null)
    .join("\n");
  const imageUrls = outcome.results.flatMap((result) =>
    result.items.map((item) => item.value).filter((value) => isImageUrl(value)),
  );
  const images = imageUrls.length === 0 ? [] : await fetchImageBlocks(imageUrls);
  return {
    ...(outcome.status === "failed" ? { isError: true } : {}),
    content: [{ type: "text", text: summary }, ...images],
    structuredContent: {
      summary,
      status: outcome.status,
      creditsCharged: outcome.creditsCharged,
      remainingCredits: outcome.remainingCredits,
      steps: outcome.steps.map((step) => ({ ...step, items: capItems(step.items) ?? [] })),
      results: outcome.results.map((result) => ({ ...result, items: capItems(result.items) ?? [] })),
    },
  };
}

/*
  ---------------------------------------------------------------------------
  Deleting
  ---------------------------------------------------------------------------
*/

export async function describeFlowDeletion({
  caller,
  flowId,
}: {
  caller: McpCaller;
  flowId: string;
}): Promise<ConfirmationPreview> {
  const flow = await loadOwnedFlow(caller, flowId);
  const nodeCount = flow.graph.nodes.length;
  return {
    description: `Permanently delete the flow "${flow.title}" (${nodeCount} node${nodeCount === 1 ? "" : "s"}) and its run history. This cannot be undone. Images it made stay in your library.`,
    details: { flowId: flow.flowId, title: flow.title, nodeCount },
  };
}

/*
  Owner-checked twice: here (so someone else's id reads as not found) and in
  the deleteFlow mutation. A flow with a very long run history takes more
  than one call; this repeats until Convex says it is gone.
*/
export async function deleteFlow({
  caller,
  flowId,
}: {
  caller: McpCaller;
  flowId: string;
}): Promise<{ flowId: string; title: string; nodeCount: number }> {
  const flow = await loadOwnedFlow(caller, flowId);
  for (let round = 0; round < MAX_DELETE_ROUNDS; round += 1) {
    const result = await caller.convex.mutation(api.flows.deleteFlow, {
      flowId: flow.flowId,
      sessionId: caller.sessionId,
    });
    if (result.isComplete) {
      return { flowId: flow.flowId, title: flow.title, nodeCount: flow.graph.nodes.length };
    }
  }
  throw new McpToolError("Flock removed part of that flow's run history but could not finish deleting it.", {
    code: "UPSTREAM_FAILED",
    next: "Call delete_flow again to finish; it is safe to repeat.",
  });
}

const DEFAULT_FLOW_LIMIT = 20;
const MAX_FLOW_LIMIT = 50;
const MAX_DELETE_ROUNDS = 20;

const confirmationIdSchema = z
  .string()
  .min(1)
  .max(100)
  .optional()
  .describe("From the confirmation_required result of the first call. Leave out on the first call.");

const flowItemSchema = z.object({ value: z.string(), label: z.string().optional() });

export const listFlowsOutputSchema = z.object({
  summary: z.string(),
  totalFlows: z.number().int(),
  nextCursor: z.string().nullable(),
  flows: z.array(
    z.object({ flowId: z.string(), title: z.string(), updatedAt: z.string(), editorUrl: z.string() }),
  ),
});

export const getFlowRunOutputSchema = z.object({
  summary: z.string(),
  flowId: z.string(),
  steps: z.array(
    z.object({
      nodeId: z.string(),
      name: z.string(),
      lastRun: z
        .object({
          status: z.enum(["succeeded", "failed"]),
          ranAt: z.string(),
          modelId: z.string(),
          isMockRun: z.boolean(),
          creditCost: z.number(),
          errorMessage: z.string().nullable(),
          resolvedPrompt: z.string(),
        })
        .nullable(),
      output: z.array(flowItemSchema).nullable(),
    }),
  ),
});

export const registerFlowTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "list_flows",
    {
      title: "List flows",
      description:
        "List the person's flows in Flock's visual composer, newest first, with ids and editor links. A flow wires copy, images and the brand into model steps that write copy or make images. When nextCursor is not null there are more: pass it as cursor to get the next page.",
      inputSchema: z.object({
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_FLOW_LIMIT)
          .optional()
          .describe(`How many flows to return. Default ${DEFAULT_FLOW_LIMIT}, at most ${MAX_FLOW_LIMIT}.`),
        cursor: z
          .string()
          .max(500)
          .optional()
          .describe("The nextCursor of the previous page, unchanged. Leave out for the first page."),
      }),
      outputSchema: listFlowsOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ limit, cursor }) => {
      try {
        const filters = {};
        const offset = decodeCursor({ tool: "list_flows", cursor, filters });
        const flows = await caller.convex.query(api.flows.listMyFlows, { sessionId: caller.sessionId });
        const { page, nextCursor } = pageRows({ rows: flows, offset, limit: limit ?? DEFAULT_FLOW_LIMIT, filters });
        const rows = page.map((flow) => ({
          flowId: flow.flowId,
          title: flow.title,
          updatedAt: new Date(flow.updatedAtMs).toISOString(),
          editorUrl: buildFlowUrl({ origin, flowId: flow.flowId }),
        }));
        const summary =
          flows.length === 0
            ? "No flows yet. Make one with create_flow."
            : `Showing ${rows.length} of ${flows.length} flow${flows.length === 1 ? "" : "s"}${offset > 0 ? ` from number ${offset + 1}` : ""}:\n${rows.map((row) => `- ${row.title} (id ${row.flowId}), updated ${row.updatedAt}`).join("\n")}${nextCursor === null ? "" : `\nMore: pass cursor "${nextCursor}" for the next page.`}`;
        return {
          content: [{ type: "text", text: summary }],
          structuredContent: { summary, totalFlows: flows.length, nextCursor, flows: rows },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_flow",
    {
      title: "Read a flow",
      description:
        "Read one flow: every node with its id, kind, settings, what is wired into it and its current output, plus what Run flow would cost. Use the node ids with edit_flow and run_flow.",
      inputSchema: z.object({ flowId: flowIdSchema }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ flowId }) => {
      try {
        const view = describeFlow({ flow: await loadOwnedFlow(caller, flowId), origin });
        return {
          content: [{ type: "text", text: view.outline }],
          structuredContent: { summary: view.outline, ...view },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "create_flow",
    {
      title: "Create a flow",
      description: [
        "Make a new flow. With no recipe it opens as the starter: a brief and the brand feeding one Prompt.",
        "With a recipeId it opens as that gallery recipe, ready to run after one change:",
        describeRecipes(),
        "Then shape it with edit_flow and run it with run_flow.",
      ].join("\n"),
      inputSchema: z.object({
        title: z.string().min(1).max(120).optional().describe("Defaults to the recipe's title, or Untitled flow."),
        recipeId: z
          .enum(FLOW_RECIPES.map((recipe) => recipe.id) as [string, ...string[]])
          .optional()
          .describe("A gallery recipe to start from."),
        idempotencyKey: idempotencyKeySchema.optional().describe(IDEMPOTENCY_KEY_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ title, recipeId, idempotencyKey }) =>
      withIdempotency({
        caller,
        tool: "create_flow",
        key: idempotencyKey,
        run: async () => {
          try {
            const flowId = await caller.convex.mutation(api.flows.createFlow, {
              sessionId: caller.sessionId,
              ...(title === undefined ? {} : { title }),
              ...(recipeId === undefined ? {} : { recipeId }),
            });
            const view = describeFlow({ flow: await loadOwnedFlow(caller, flowId), origin });
            const summary = `Created the flow.\n${view.outline}`;
            return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...view } };
          } catch (error) {
            return errorResult(error);
          }
        },
      }),
  );

  server.registerTool(
    "edit_flow",
    {
      title: "Edit a flow",
      description: [
        "Rename a flow and/or apply changes to its graph in order, through the same rules as the canvas (port types must match, loops are refused).",
        `Actions (name and input): ${EDIT_ACTION_NAMES.map((name) => `${name}: ${FLOW_ACTIONS[name].description}`).join(" ")}`,
        "Input shapes: addNode { id?, kind, position?, data? } (give your own id to wire it later in the same call; leave out position and the flow is arranged into columns);",
        "updateNodeData { id, data } replaces the whole data, so send every field; connect { source, sourceHandle, target, targetHandle };",
        "renameNode { id, title }; setBypass { id, isBypassed }; disconnect { ids } (edge ids from get_flow); removeNodes { ids } is permanent, so the first call removes nothing and returns confirmation_required with a preview and a confirmationId: show it to the person, then call again with the same arguments and that confirmationId.",
        "groupNodes { id?, nodeIds, label?, frame? { position, size } } (leave out frame and the group fits around the nodes); ungroup { id }; setGroup { id, position?, size?, memberIds? } (memberIds replaces the whole list).",
        NODE_GUIDE,
        "Stops at the first refused action; earlier ones stay applied.",
      ].join(" "),
      inputSchema: z.object({
        flowId: flowIdSchema,
        title: z.string().min(1).max(120).optional().describe("A new name for the flow."),
        actions: z
          .array(
            z.object({
              name: z.enum(EDIT_ACTION_NAMES),
              input: z.record(z.string(), z.unknown()).describe("The action's input, as described above."),
            }),
          )
          .max(MAX_ACTIONS_PER_EDIT)
          .optional(),
        confirmationId: confirmationIdSchema,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ flowId, title, actions, confirmationId }, ctx) => {
      try {
        if (title === undefined && (actions ?? []).length === 0) {
          throw new McpToolError("Pass a title or at least one action.", {
            code: "INVALID_INPUT",
            next: "Call edit_flow again with a title, actions or both.",
          });
        }
        if ((actions ?? []).some((action) => action.name === "removeNodes")) {
          const pending = await requireConfirmation({
            caller,
            tool: "edit_flow",
            args: { flowId, title, actions },
            confirmationId,
            describe: () => describeNodeRemoval({ caller, flowId, actions: actions ?? [] }),
          });
          if (pending !== null) {
            return pending;
          }
        }
        const outcome = await editFlow({
          caller,
          flowId,
          title: title ?? null,
          actions: actions ?? [],
          progress: createProgress(ctx),
        });
        const view = describeFlow({ flow: await loadOwnedFlow(caller, flowId), origin });
        const total = actions?.length ?? 0;
        const header = [
          title === undefined ? null : `Renamed to "${title}".`,
          total === 0 ? null : `Applied ${outcome.appliedCount} of ${total} change${total === 1 ? "" : "s"}.`,
          outcome.failure === null
            ? null
            : `Stopped at action ${outcome.failure.actionIndex + 1} (${outcome.failure.name}): ${outcome.failure.message}`,
          outcome.createdIds.length === 0
            ? null
            : `New ids: ${outcome.createdIds.map((created) => `action ${created.actionIndex + 1} -> ${created.id}`).join(", ")}.`,
          outcome.isArranged ? "Arranged the flow into columns." : null,
        ]
          .filter((line) => line !== null)
          .join(" ");
        const summary = `${header}\n${view.outline}`;
        return {
          ...(outcome.failure === null ? {} : { isError: true }),
          content: [{ type: "text", text: summary }],
          structuredContent: { summary, ...outcome, flow: view },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "run_flow",
    {
      title: "Run a flow",
      description: [
        "Run the whole flow (every step that leads to an end, upstream first), or with nodeId only the steps that feed that node and the node itself.",
        `Steps run on Flock's servers exactly as the canvas's Run button does. Prompt costs ${FLOW_RUN_CREDIT_COST.prompt} credit per run and Generate image ${FLOW_RUN_CREDIT_COST.generate} per image; edits are free.`,
        "A run that costs credits takes two steps: the first call runs nothing and returns confirmation_required with the price step by step and a confirmationId. Show it to the person, then call again with the same arguments and that confirmationId. A run that costs nothing starts at once.",
        "Stops at the first step that fails. Returns each step's results and the flow's final outputs, with image previews.",
      ].join(" "),
      inputSchema: z.object({
        flowId: flowIdSchema,
        nodeId: z.string().min(1).optional().describe("Run up to this node only. Default: the whole flow."),
        shouldReuseOutputs: z
          .boolean()
          .optional()
          .describe("With nodeId, keep upstream steps that already have a result instead of running them again."),
        confirmationId: confirmationIdSchema,
        idempotencyKey: idempotencyKeySchema.optional().describe(IDEMPOTENCY_KEY_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ flowId, nodeId, shouldReuseOutputs, confirmationId, idempotencyKey }, ctx) => {
      try {
        const reuse = shouldReuseOutputs === true;
        const quote = await quoteFlowRun({ caller, flowId, nodeId: nodeId ?? null, shouldReuseOutputs: reuse });
        const isPaid = quote.estimate.totalCredits > 0;
        const confirmationArgs = { flowId, nodeId, shouldReuseOutputs, idempotencyKey };
        /*
          The price preview is never stored under the idempotencyKey: only
          the confirmed run is, so the second call is not answered with the
          first call's quote.
        */
        if (isPaid && confirmationId === undefined) {
          const preview = await requireConfirmation({
            caller,
            tool: "run_flow",
            args: confirmationArgs,
            confirmationId,
            describe: async () => describeRunQuote(quote),
          });
          if (preview !== null) {
            return preview;
          }
        }
        return await withIdempotency({
          caller,
          tool: "run_flow",
          key: idempotencyKey,
          run: async () => {
            try {
              if (isPaid) {
                const pending = await requireConfirmation({
                  caller,
                  tool: "run_flow",
                  args: confirmationArgs,
                  confirmationId,
                  describe: async () => describeRunQuote(quote),
                });
                if (pending !== null) {
                  return pending;
                }
              }
              return await executeFlowRun({ caller, flowId, nodeId: nodeId ?? null, shouldReuseOutputs: reuse, origin, ctx });
            } catch (error) {
              return errorResult(error);
            }
          },
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_flow_run",
    {
      title: "Read a flow's last runs",
      description:
        "For each step of a flow (or one nodeId), its latest run: when, succeeded or failed and why, the model, credits spent and the prompt it sent, plus the step's current output. Covers runs from the canvas too.",
      inputSchema: z.object({
        flowId: flowIdSchema,
        nodeId: z.string().min(1).optional().describe("One step. Default: every step that runs."),
      }),
      outputSchema: getFlowRunOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ flowId, nodeId }) => {
      try {
        const { flow, records } = await getFlowRuns({ caller, flowId, nodeId: nodeId ?? null });
        const lines = records.map((record) => {
          const run = record.lastRun;
          const runText =
            run === null
              ? "never run"
              : `${run.status} at ${run.ranAt} on ${run.modelId}${run.isMockRun ? " (mock)" : ""}, ${run.creditCost} credit${run.creditCost === 1 ? "" : "s"}${run.errorMessage === null ? "" : `. ${run.errorMessage}`}`;
          return `- ${record.nodeId} ${record.name}: ${runText}. Output: ${describeItems(record.output ?? undefined, MAX_TEXT_PREVIEW_CHARS)}`;
        });
        const summary =
          records.length === 0
            ? `Flow "${flow.title}" has no steps that run.`
            : `Latest runs in "${flow.title}":\n${lines.join("\n")}`;
        return { content: [{ type: "text", text: summary }], structuredContent: { summary, flowId: flow.flowId, steps: records } };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "delete_flow",
    {
      title: "Delete a flow",
      description:
        "Permanently delete a flow with all of its nodes and its run history. This cannot be undone. Images the flow made stay in the person's library. Two steps: the first call deletes nothing and returns confirmation_required with a preview and a confirmationId; show it to the person, then call again with the same arguments and that confirmationId.",
      inputSchema: z.object({
        flowId: flowIdSchema,
        confirmationId: confirmationIdSchema,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ flowId, confirmationId }) => {
      try {
        const pending = await requireConfirmation({
          caller,
          tool: "delete_flow",
          args: { flowId },
          confirmationId,
          describe: () => describeFlowDeletion({ caller, flowId }),
        });
        if (pending !== null) {
          return pending;
        }
        const result = await deleteFlow({ caller, flowId });
        const summary = `Deleted the flow "${result.title}" with its ${result.nodeCount} node${result.nodeCount === 1 ? "" : "s"} and run history.`;
        return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...result } };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
