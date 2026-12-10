import {
  findNode,
  findPort,
  getBypassEdges,
  getEdgeItems,
  getIncomingEdges,
  getRouterSlots,
  resolveEdgeOrigin,
} from "./graph";
import {
  COMPOSE_LOGO_PORT_ID,
  FLOW_RUN_CREDIT_COST,
  isRunnableKind,
  MAX_RUNS_PER_NODE,
  type FlowEdge,
  type FlowGraph,
  type FlowItem,
  type FlowNode,
  type FlowWireSettings,
  type ListMode,
} from "./model";
import { countVariableCombinations, expandVariables } from "./variables";

/*
  Lists, variables and combinations: how many times a node runs and what
  each run receives.

  A wire can carry several items. The receiving node decides per wire:
  "each" runs once per item, "together" hands every item to one run. Lists
  on "each" wires and the node's own variables multiply, so 3 settings and
  4 products make 12 runs. One node runs at most MAX_RUNS_PER_NODE times
  per press of Run, and the cost is shown before anything runs.
*/

function getWireSettings(node: FlowNode): FlowWireSettings {
  if (node.kind === "prompt" || node.kind === "generate" || node.kind === "resize" || node.kind === "compose") {
    return node.data.wires ?? {};
  }
  return {};
}

/*
  A list arrives one item per run unless the receiving node gathers it. A
  single input (Generate image's Prompt) always runs per item, and a brand
  wire is never a list. A Router passes lists through untouched, so a wire
  from one behaves like a wire straight from its source.
*/
export function getWireMode({ graph, node, edge }: { graph: FlowGraph; node: FlowNode; edge: FlowEdge }): ListMode {
  if (edge.portType === "brand") {
    return "together";
  }
  const port = findPort({ graph, node, portId: edge.targetHandle, direction: "input" });
  if (port !== undefined && !port.isMulti) {
    return "each";
  }
  return getWireSettings(node)[edge.id]?.mode ?? "each";
}

export function isWireModeChangeable({ graph, node, edge }: { graph: FlowGraph; node: FlowNode; edge: FlowEdge }): boolean {
  if (edge.portType === "brand") {
    return false;
  }
  return findPort({ graph, node, portId: edge.targetHandle, direction: "input" })?.isMulti === true;
}

export function getSwitchedOffPositions({ node, edgeId }: { node: FlowNode; edgeId: string }): number[] {
  return getWireSettings(node)[edgeId]?.off ?? [];
}

/*
  How many items a node will offer once it has run with its current
  settings, without running anything. This is what count badges and the
  cost preview use, so they are right before the first run.
*/
export function estimateItemCount({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): number {
  const node = findNode({ graph, nodeId });
  if (node === undefined) {
    return 0;
  }
  if (node.isBypassed === true && isRunnableKind(node.kind)) {
    return getBypassEdges({ graph, node }).reduce((total, edge) => total + estimateEdgeItemCount({ graph, edge }), 0);
  }
  switch (node.kind) {
    case "note":
    case "group":
      return 0;
    case "resize":
    case "compose":
      return estimateRunCount({ graph, nodeId });
    case "text":
      return countVariableCombinations({ text: node.data.text, variables: node.data.variables });
    case "image":
    case "brand":
      return 1;
    case "prompt":
      return estimateRunCount({ graph, nodeId }) * (node.data.listCount ?? 1);
    case "generate":
      return estimateRunCount({ graph, nodeId });
    case "router":
      return getRouterSlots({ graph, nodeId }).reduce(
        (total, slot) => total + (slot.inputEdge === undefined ? 0 : estimateEdgeItemCount({ graph, edge: slot.inputEdge })),
        0,
      );
    case "output":
      return getIncomingEdges({ graph, nodeId }).reduce((total, edge) => total + estimateEdgeItemCount({ graph, edge }), 0);
  }
}

/*
  How many items one wire carries before the receiving node's switches:
  its source's count, or for a wire leaving a Router row, the count of
  what came into that row. Use this for a wire rather than
  estimateItemCount on its source, which for a Router totals every row.
*/
export function estimateEdgeItemCount({ graph, edge }: { graph: FlowGraph; edge: FlowEdge }): number {
  const origin = resolveEdgeOrigin({ graph, edge });
  return origin === undefined ? 0 : estimateItemCount({ graph, nodeId: origin.source });
}

/*
  Items a wire delivers after the receiving node's switches.
*/
export function estimateWireCount({ graph, edge }: { graph: FlowGraph; edge: FlowEdge }): number {
  const target = findNode({ graph, nodeId: edge.target });
  const total = estimateEdgeItemCount({ graph, edge });
  if (target === undefined) {
    return total;
  }
  const off = getSwitchedOffPositions({ node: target, edgeId: edge.id }).filter((position) => position < total);
  return total - new Set(off).size;
}

/*
  Model calls one press of Run makes on this node: the product of its
  "each" wires and its own variables, times variations for an image.
*/
export function estimateRunCount({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): number {
  const node = findNode({ graph, nodeId });
  if (node === undefined || !isRunnableKind(node.kind) || node.isBypassed === true) {
    return 0;
  }
  let count = 1;
  for (const edge of getIncomingEdges({ graph, nodeId })) {
    if (getWireMode({ graph, node, edge }) === "each") {
      count *= estimateWireCount({ graph, edge });
    }
  }
  if (node.kind === "prompt") {
    count *= countVariableCombinations({ text: node.data.instruction, variables: node.data.variables });
  } else if (node.kind === "generate") {
    count *= node.data.variations ?? 1;
  }
  return count;
}

export type RunCostLine = {
  nodeId: string;
  /*
    The factors that multiply into `runs`, such as [3, 4] for 3 settings
    and 4 products. Empty when the node runs once.
  */
  factors: number[];
  runs: number;
  creditsPerRun: number;
  credits: number;
};

export type RunCostEstimate = {
  lines: RunCostLine[];
  totalRuns: number;
  totalCredits: number;
  /*
    Nodes over the per-node cap; the plan can't run until they're trimmed.
  */
  overLimitNodeIds: string[];
};

function runFactors({ graph, node }: { graph: FlowGraph; node: FlowNode }): number[] {
  const factors: number[] = [];
  for (const edge of getIncomingEdges({ graph, nodeId: node.id })) {
    if (getWireMode({ graph, node, edge }) === "each") {
      factors.push(estimateWireCount({ graph, edge }));
    }
  }
  if (node.kind === "prompt") {
    factors.push(countVariableCombinations({ text: node.data.instruction, variables: node.data.variables }));
  }
  if (node.kind === "generate") {
    factors.push(node.data.variations ?? 1);
  }
  return factors.filter((factor) => factor !== 1);
}

/*
  What a plan will cost before it runs, line by line, so the button and
  the confirm step can show the multiplication.
*/
export function estimatePlanCost({ graph, plan }: { graph: FlowGraph; plan: string[] }): RunCostEstimate {
  const lines: RunCostLine[] = [];
  for (const nodeId of plan) {
    const node = findNode({ graph, nodeId });
    if (node === undefined) {
      continue;
    }
    const runs = estimateRunCount({ graph, nodeId });
    const creditsPerRun = FLOW_RUN_CREDIT_COST[node.kind];
    lines.push({ nodeId, factors: runFactors({ graph, node }), runs, creditsPerRun, credits: runs * creditsPerRun });
  }
  return {
    lines,
    totalRuns: lines.reduce((total, line) => total + line.runs, 0),
    totalCredits: lines.reduce((total, line) => total + line.credits, 0),
    overLimitNodeIds: lines.filter((line) => line.runs > MAX_RUNS_PER_NODE).map((line) => line.nodeId),
  };
}

/*
  What one model call receives.
*/
export type FlowRunInput = {
  texts: string[];
  imageUrls: string[];
  /*
    Images wired into a Compose node's Logo input, kept apart from the
    picture the logo goes on.
  */
  logoUrls?: string[];
  hasBrand: boolean;
  /*
    A Prompt node's instruction with this run's variable values filled in.
  */
  instruction: string;
  /*
    Which items and values made this run ("café · Rooftop"), carried onto
    its results. Empty when nothing fanned out.
  */
  labels: string[];
};

export type FlowNodeRuns =
  | { isReady: true; runs: FlowRunInput[] }
  | { isReady: false; reason: "missing_input" | "nothing_selected" | "over_limit"; message: string; missingNodeIds: string[] };

type Contribution = {
  texts: string[];
  imageUrls: string[];
  logoUrls: string[];
  hasBrand: boolean;
  instruction?: string;
  labels: string[];
};

function emptyContribution(): Contribution {
  return { texts: [], imageUrls: [], logoUrls: [], hasBrand: false, labels: [] };
}

function itemContribution({ edge, items }: { edge: FlowEdge; items: FlowItem[] }): Contribution {
  const contribution = emptyContribution();
  if (edge.portType === "text") {
    contribution.texts = items.map((item) => item.value);
  } else if (edge.portType === "image" && edge.targetHandle === COMPOSE_LOGO_PORT_ID) {
    contribution.logoUrls = items.map((item) => item.value);
  } else if (edge.portType === "image") {
    contribution.imageUrls = items.map((item) => item.value);
  } else {
    contribution.hasBrand = true;
  }
  return contribution;
}

function merge(left: Contribution, right: Contribution): Contribution {
  return {
    texts: [...left.texts, ...right.texts],
    imageUrls: [...left.imageUrls, ...right.imageUrls],
    logoUrls: [...left.logoUrls, ...right.logoUrls],
    hasBrand: left.hasBrand || right.hasBrand,
    ...(right.instruction !== undefined
      ? { instruction: right.instruction }
      : left.instruction !== undefined
        ? { instruction: left.instruction }
        : {}),
    labels: [...left.labels, ...right.labels],
  };
}

/*
  A short name for an item that has no label of its own: the start of its
  copy for text, its place in the list for an image.
*/
export function describeItem({
  item,
  portType,
  position,
}: {
  item: FlowItem;
  portType: FlowEdge["portType"];
  position: number;
}): string {
  if (portType !== "text") {
    return `Image ${position + 1}`;
  }
  const text = item.value.replace(/\s+/g, " ").trim();
  return text.length > 28 ? `${text.slice(0, 27).trimEnd()}…` : text;
}

/*
  Every run a node makes, with exactly what each receives. The first
  "each" wire varies slowest, the node's own variables fastest. Variations
  of a generated image are repeats of these runs, made by the runner.
*/
export function resolveNodeRuns({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): FlowNodeRuns {
  const node = findNode({ graph, nodeId });
  if (node === undefined || !isRunnableKind(node.kind)) {
    return { isReady: false, reason: "missing_input", message: "This node doesn't run.", missingNodeIds: [] };
  }
  let base = emptyContribution();
  const axes: Contribution[][] = [];
  const missingNodeIds: string[] = [];
  for (const edge of getIncomingEdges({ graph, nodeId })) {
    const items = getEdgeItems({ graph, edge });
    if (items === undefined) {
      missingNodeIds.push(resolveEdgeOrigin({ graph, edge })?.source ?? edge.source);
      continue;
    }
    const off = new Set(getSwitchedOffPositions({ node, edgeId: edge.id }));
    const picked = items
      .map((item, position) => ({ item, position }))
      .filter((entry) => !off.has(entry.position));
    if (picked.length === 0) {
      return {
        isReady: false,
        reason: "nothing_selected",
        message: "Every item on one of this node's inputs is switched off. Turn at least one on.",
        missingNodeIds: [],
      };
    }
    if (getWireMode({ graph, node, edge }) === "together" || picked.length === 1) {
      base = merge(base, itemContribution({ edge, items: picked.map((entry) => entry.item) }));
      continue;
    }
    axes.push(
      picked.map((entry) => ({
        ...itemContribution({ edge, items: [entry.item] }),
        labels: [entry.item.label ?? describeItem({ item: entry.item, portType: edge.portType, position: entry.position })],
      })),
    );
  }
  if (missingNodeIds.length > 0) {
    return {
      isReady: false,
      reason: "missing_input",
      message: "An upstream node has no output yet. Run it first.",
      missingNodeIds,
    };
  }
  if (node.kind === "prompt") {
    const versions = expandVariables({ text: node.data.instruction, variables: node.data.variables });
    axes.push(versions.map((version) => ({ ...emptyContribution(), instruction: version.text, labels: version.labels })));
  }
  let combinations: Contribution[] = [base];
  for (const axis of axes) {
    combinations = combinations.flatMap((combination) => axis.map((choice) => merge(combination, choice)));
  }
  const variations = node.kind === "generate" ? (node.data.variations ?? 1) : 1;
  if (combinations.length * variations > MAX_RUNS_PER_NODE) {
    return {
      isReady: false,
      reason: "over_limit",
      message: `That's ${combinations.length * variations} runs, over the limit of ${MAX_RUNS_PER_NODE}. Switch some items off.`,
      missingNodeIds: [],
    };
  }
  return {
    isReady: true,
    runs: combinations.map((combination) => ({
      texts: combination.texts,
      imageUrls: combination.imageUrls,
      ...(combination.logoUrls.length === 0 ? {} : { logoUrls: combination.logoUrls }),
      hasBrand: combination.hasBrand,
      instruction: combination.instruction ?? (node.kind === "prompt" ? node.data.instruction : ""),
      labels: combination.labels,
    })),
  };
}

/*
  "3 × 4 = 12 runs · 36 credits", or "1 run · 3 credits".
*/
export function describeRunCost(estimate: Pick<RunCostEstimate, "totalRuns" | "totalCredits"> & { factors?: number[] }): string {
  const runs = `${estimate.totalRuns} run${estimate.totalRuns === 1 ? "" : "s"}`;
  const credits = `${estimate.totalCredits} credit${estimate.totalCredits === 1 ? "" : "s"}`;
  const factors = estimate.factors ?? [];
  const math = factors.length > 1 ? `${factors.join(" × ")} = ` : "";
  return `${math}${runs} · ${credits}`;
}
