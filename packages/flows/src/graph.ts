import {
  ADAPTIVE_PORT_KINDS,
  FLOW_NODE_SPECS,
  isRunnableKind,
  type FlowEdge,
  type FlowGraph,
  type FlowItem,
  type FlowNode,
  type FlowPortSpec,
  type FlowPortType,
} from "./model";
import { expandVariables } from "./variables";

/*
  Graph rules: what may connect, in which order nodes run and what a node
  sees on its inputs. Every surface (canvas drag, Convex mutation, agent tool)
  asks these same functions, so a connection the canvas refuses is one the
  agent cannot make either.
*/

export type FlowConnection = {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
};

export type ConnectionVerdict =
  | { isValid: true; portType: FlowPortType }
  | { isValid: false; reason: ConnectionRefusal; message: string };

export type ConnectionRefusal =
  | "unknown_node"
  | "unknown_port"
  | "self_loop"
  | "type_mismatch"
  | "input_occupied"
  | "duplicate"
  | "cycle";

export function findNode({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): FlowNode | undefined {
  return graph.nodes.find((node) => node.id === nodeId);
}

export function getIncomingEdges({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): FlowEdge[] {
  return graph.edges.filter((edge) => edge.target === nodeId);
}

export function getOutgoingEdges({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): FlowEdge[] {
  return graph.edges.filter((edge) => edge.source === nodeId);
}

/*
  A Router or Output has no type of its own: it takes the type of the first
  wire in, or failing that the first wire out. Null until something is
  wired.
*/
export function getRouterPortType({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): FlowPortType | null {
  return (
    getIncomingEdges({ graph, nodeId })[0]?.portType ?? getOutgoingEdges({ graph, nodeId })[0]?.portType ?? null
  );
}

/*
  A node's ports with the Router's resolved to its current type.
*/
export function getNodePorts({
  graph,
  node,
  direction,
}: {
  graph: FlowGraph;
  node: FlowNode;
  direction: "input" | "output";
}): FlowPortSpec[] {
  const spec = FLOW_NODE_SPECS[node.kind];
  const ports = direction === "input" ? spec.inputs : spec.outputs;
  if (!ADAPTIVE_PORT_KINDS.includes(node.kind)) {
    return ports;
  }
  const routerType = getRouterPortType({ graph, nodeId: node.id }) ?? "text";
  return ports.map((port) => ({ ...port, type: routerType }));
}

export function findPort({
  graph,
  node,
  portId,
  direction,
}: {
  graph: FlowGraph;
  node: FlowNode;
  portId: string;
  direction: "input" | "output";
}): FlowPortSpec | undefined {
  return getNodePorts({ graph, node, direction }).find((port) => port.id === portId);
}

function refuse(reason: ConnectionRefusal, message: string): ConnectionVerdict {
  return { isValid: false, reason, message };
}

/*
  True when `toId` can already be reached by walking edges forward from
  `fromId`. Adding an edge target → source would then close a loop.
*/
export function isReachable({
  graph,
  fromId,
  toId,
}: {
  graph: FlowGraph;
  fromId: string;
  toId: string;
}): boolean {
  const visited = new Set<string>();
  const stack = [fromId];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (current === toId) {
      return true;
    }
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);
    for (const edge of graph.edges) {
      if (edge.source === current) {
        stack.push(edge.target);
      }
    }
  }
  return false;
}

export function validateConnection({
  graph,
  connection,
}: {
  graph: FlowGraph;
  connection: FlowConnection;
}): ConnectionVerdict {
  const sourceNode = findNode({ graph, nodeId: connection.source });
  const targetNode = findNode({ graph, nodeId: connection.target });
  if (sourceNode === undefined || targetNode === undefined) {
    return refuse("unknown_node", "One end of that connection isn't on the canvas.");
  }
  if (sourceNode.id === targetNode.id) {
    return refuse("self_loop", "A node can't feed itself.");
  }
  const sourcePort = findPort({ graph, node: sourceNode, portId: connection.sourceHandle, direction: "output" });
  const targetPort = findPort({ graph, node: targetNode, portId: connection.targetHandle, direction: "input" });
  if (sourcePort === undefined || targetPort === undefined) {
    return refuse("unknown_port", "That port doesn't exist on this node.");
  }
  /*
    An unwired Router or Output adopts the other end's type.
  */
  const isAdaptiveSource = ADAPTIVE_PORT_KINDS.includes(sourceNode.kind);
  const isAdaptiveTarget = ADAPTIVE_PORT_KINDS.includes(targetNode.kind);
  const adaptiveSourceType = isAdaptiveSource ? getRouterPortType({ graph, nodeId: sourceNode.id }) : sourcePort.type;
  const adaptiveTargetType = isAdaptiveTarget ? getRouterPortType({ graph, nodeId: targetNode.id }) : targetPort.type;
  const sourceType = adaptiveSourceType ?? adaptiveTargetType;
  const targetType = adaptiveTargetType ?? adaptiveSourceType;
  if (sourceType === null || targetType === null) {
    return refuse("type_mismatch", "Wire something into this Router first so it knows its type.");
  }
  if ((isAdaptiveSource || isAdaptiveTarget) && sourceType === "brand") {
    const adaptiveLabel = FLOW_NODE_SPECS[isAdaptiveTarget ? targetNode.kind : sourceNode.kind].label;
    return refuse("type_mismatch", `A ${adaptiveLabel} takes text or images, not a brand.`);
  }
  if (sourceType !== targetType) {
    const sourceLabel = isAdaptiveSource ? `This ${FLOW_NODE_SPECS[sourceNode.kind].label}'s` : sourcePort.label;
    const targetLabel = isAdaptiveTarget ? `this ${FLOW_NODE_SPECS[targetNode.kind].label}'s` : `a ${targetPort.label}`;
    return refuse("type_mismatch", `${sourceLabel} output can't plug into ${targetLabel} input.`);
  }
  const edgesIntoPort = graph.edges.filter(
    (edge) => edge.target === connection.target && edge.targetHandle === connection.targetHandle,
  );
  if (edgesIntoPort.some((edge) => edge.source === connection.source && edge.sourceHandle === connection.sourceHandle)) {
    return refuse("duplicate", "Those ports are already connected.");
  }
  if (!targetPort.isMulti && edgesIntoPort.length > 0) {
    return refuse("input_occupied", `The ${targetPort.label} input already has a connection.`);
  }
  if (isReachable({ graph, fromId: connection.target, toId: connection.source })) {
    return refuse("cycle", "That connection would make a loop.");
  }
  return { isValid: true, portType: sourceType };
}

/*
  Every node, upstream before downstream (Kahn's algorithm). Ties keep the
  graph's own node order so the result is stable for a given graph. Throws on
  a cycle, which `validateConnection` makes unreachable through the actions.
*/
export function topologicalOrder(graph: FlowGraph): string[] {
  const inDegree = new Map<string, number>(graph.nodes.map((node) => [node.id, 0]));
  for (const edge of graph.edges) {
    if (inDegree.has(edge.target) && inDegree.has(edge.source)) {
      inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
    }
  }
  const ready = graph.nodes.filter((node) => inDegree.get(node.id) === 0).map((node) => node.id);
  const order: string[] = [];
  while (ready.length > 0) {
    const nodeId = ready.shift() as string;
    order.push(nodeId);
    for (const edge of graph.edges) {
      if (edge.source !== nodeId || !inDegree.has(edge.target)) {
        continue;
      }
      const remaining = (inDegree.get(edge.target) ?? 0) - 1;
      inDegree.set(edge.target, remaining);
      if (remaining === 0) {
        ready.push(edge.target);
      }
    }
  }
  if (order.length !== graph.nodes.length) {
    throw new Error("Flow graph contains a cycle");
  }
  return order;
}

/*
  A node with nothing wired into it.
*/
export function isSourceNode({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): boolean {
  return getIncomingEdges({ graph, nodeId }).length === 0;
}

/*
  Can Run make this node? Prompt writes from its instruction alone or from
  wired text. Generate image needs a prompt wired into its Prompt input;
  wired images then act as references. Resize and crop and Compose need an
  image. A bypassed node never runs; the rest only pass things along.
*/
export function isRunnableNode({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): boolean {
  const node = findNode({ graph, nodeId });
  if (node === undefined || node.isBypassed === true) {
    return false;
  }
  if (node.kind === "resize" || node.kind === "compose") {
    return getIncomingEdges({ graph, nodeId }).some((edge) => edge.targetHandle === "image");
  }
  if (node.kind === "prompt") {
    return (
      node.data.instruction.trim().length > 0 ||
      getIncomingEdges({ graph, nodeId }).some((edge) => edge.targetHandle === "text")
    );
  }
  if (node.kind === "generate") {
    return getIncomingEdges({ graph, nodeId }).some((edge) => edge.targetHandle === "text");
  }
  return false;
}

/*
  A Router's wires top to bottom: its saved order first, then any wire it
  hasn't placed yet in the order it was made.
*/
export function getRouterInputEdges({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): FlowEdge[] {
  const node = findNode({ graph, nodeId });
  const incoming = getIncomingEdges({ graph, nodeId });
  const order = node?.kind === "router" ? (node.data.order ?? []) : [];
  const placed = order
    .map((edgeId) => incoming.find((edge) => edge.id === edgeId))
    .filter((edge) => edge !== undefined);
  return [...placed, ...incoming.filter((edge) => !order.includes(edge.id))];
}

/*
  The items a node currently offers on its output. Text expands its
  variables, Image offers its picture, Prompt and Generate image offer the
  last run's results and a Router joins its wires' items. Undefined means
  "nothing yet", which tells the run planner an upstream node must run
  first.
*/
export function getNodeOutputItems({ graph, node }: { graph: FlowGraph; node: FlowNode }): FlowItem[] | undefined {
  if (node.isBypassed === true && isRunnableKind(node.kind)) {
    return getBypassItems({ graph, node });
  }
  switch (node.kind) {
    case "brand":
      return [{ value: "brand" }];
    case "text": {
      if (node.data.text.trim().length === 0) {
        return undefined;
      }
      return expandVariables({ text: node.data.text, variables: node.data.variables }).map((version) => ({
        value: version.text,
        ...(version.labels.length === 0 ? {} : { label: version.labels.join(" · ") }),
      }));
    }
    case "image":
      return node.data.source.kind === "none" ? undefined : [{ value: node.data.source.url }];
    case "prompt":
    case "generate":
    case "resize":
    case "compose": {
      const items = node.output?.items;
      if (items !== undefined && items.length > 0) {
        return items;
      }
      const legacy = node.kind === "prompt" ? node.output?.text : node.kind === "generate" ? node.output?.imageUrl : undefined;
      return legacy !== undefined && legacy.trim().length > 0 ? [{ value: legacy }] : undefined;
    }
    case "note":
    case "group":
      return undefined;
    case "output":
    case "router": {
      const items: FlowItem[] = [];
      for (const edge of getRouterInputEdges({ graph, nodeId: node.id })) {
        const sourceNode = findNode({ graph, nodeId: edge.source });
        const sourceItems = sourceNode === undefined ? undefined : getNodeOutputItems({ graph, node: sourceNode });
        if (sourceItems === undefined) {
          return undefined;
        }
        items.push(...sourceItems);
      }
      return items.length === 0 ? undefined : items;
    }
  }
}

/*
  The wires a bypassed node passes straight through: those that carry the
  same type as its output, such as Generate image's references or Resize
  and crop's image.
*/
export function getBypassEdges({ graph, node }: { graph: FlowGraph; node: FlowNode }): FlowEdge[] {
  const outputType = FLOW_NODE_SPECS[node.kind].outputs[0]?.type;
  return getIncomingEdges({ graph, nodeId: node.id }).filter((edge) => edge.portType === outputType);
}

function getBypassItems({ graph, node }: { graph: FlowGraph; node: FlowNode }): FlowItem[] | undefined {
  const items: FlowItem[] = [];
  for (const edge of getBypassEdges({ graph, node })) {
    const source = findNode({ graph, nodeId: edge.source });
    const sourceItems = source === undefined ? undefined : getNodeOutputItems({ graph, node: source });
    if (sourceItems === undefined) {
      return undefined;
    }
    items.push(...sourceItems);
  }
  return items.length === 0 ? undefined : items;
}

/*
  The first item's value, for places that show one result.
*/
export function getNodeOutputValue({ graph, node }: { graph: FlowGraph; node: FlowNode }): string | undefined {
  return getNodeOutputItems({ graph, node })?.[0]?.value;
}

export type ResolvedNodeInputs = {
  texts: string[];
  imageUrls: string[];
  hasBrand: boolean;
  /*
    Upstream nodes wired in that have nothing to offer yet.
  */
  missingNodeIds: string[];
};

/*
  Everything wired into a node, every item of every wire, in edge order.
  For what each separate run receives, see resolveNodeRuns.
*/
export function resolveNodeInputs({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): ResolvedNodeInputs {
  const inputs: ResolvedNodeInputs = { texts: [], imageUrls: [], hasBrand: false, missingNodeIds: [] };
  for (const edge of getIncomingEdges({ graph, nodeId })) {
    const sourceNode = findNode({ graph, nodeId: edge.source });
    if (sourceNode === undefined) {
      continue;
    }
    const items = getNodeOutputItems({ graph, node: sourceNode });
    if (items === undefined) {
      inputs.missingNodeIds.push(sourceNode.id);
      continue;
    }
    if (edge.portType === "text") {
      inputs.texts.push(...items.map((item) => item.value));
    } else if (edge.portType === "image") {
      inputs.imageUrls.push(...items.map((item) => item.value));
    } else {
      inputs.hasBrand = true;
    }
  }
  return inputs;
}

function collectAncestorIds({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): Set<string> {
  const ancestors = new Set<string>();
  const stack = [nodeId];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    for (const edge of getIncomingEdges({ graph, nodeId: current })) {
      if (!ancestors.has(edge.source)) {
        ancestors.add(edge.source);
        stack.push(edge.source);
      }
    }
  }
  return ancestors;
}

/*
  The runs Run on `nodeId` performs, upstream first: every runnable ancestor
  and then the node itself, so pressing Run on any output runs the chain from
  its starting nodes down to that output and nothing else. Branches that do
  not feed the chosen node are left alone. A node that never runs (a Router
  at the end) still pulls in the steps that feed it.

  With `shouldReuseOutputs`, ancestors that already have a result are kept
  instead of run again (cheaper when only the last step changed).
*/
export function planRun({
  graph,
  nodeId,
  shouldReuseOutputs = false,
}: {
  graph: FlowGraph;
  nodeId: string;
  shouldReuseOutputs?: boolean;
}): string[] {
  const ancestors = collectAncestorIds({ graph, nodeId });
  return topologicalOrder(graph).filter((candidateId) => {
    if (candidateId !== nodeId && !ancestors.has(candidateId)) {
      return false;
    }
    if (!isRunnableNode({ graph, nodeId: candidateId })) {
      return false;
    }
    if (candidateId === nodeId || !shouldReuseOutputs) {
      return true;
    }
    const candidate = findNode({ graph, nodeId: candidateId }) as FlowNode;
    return getNodeOutputItems({ graph, node: candidate }) === undefined;
  });
}

/*
  Nodes nothing reads from: the ends of the flow. Running the whole flow
  runs each of these.
*/
export function getOutputNodeIds(graph: FlowGraph): string[] {
  const feedingIds = new Set(graph.edges.map((edge) => edge.source));
  return graph.nodes.filter((node) => !feedingIds.has(node.id)).map((node) => node.id);
}

/*
  Every runnable node that leads to an output, upstream first, each once.
*/
export function planRunAll(graph: FlowGraph): string[] {
  const planned = new Set<string>();
  for (const outputId of getOutputNodeIds(graph)) {
    for (const stepId of planRun({ graph, nodeId: outputId })) {
      planned.add(stepId);
    }
  }
  return topologicalOrder(graph).filter((nodeId) => planned.has(nodeId));
}
