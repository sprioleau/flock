import {
  FLOW_NODE_SPECS,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  type FlowPortSpec,
  type FlowPortType,
} from "./model";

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

export function findPort({
  node,
  portId,
  direction,
}: {
  node: FlowNode;
  portId: string;
  direction: "input" | "output";
}): FlowPortSpec | undefined {
  const spec = FLOW_NODE_SPECS[node.kind];
  const ports = direction === "input" ? spec.inputs : spec.outputs;
  return ports.find((port) => port.id === portId);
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
  const sourcePort = findPort({ node: sourceNode, portId: connection.sourceHandle, direction: "output" });
  const targetPort = findPort({ node: targetNode, portId: connection.targetHandle, direction: "input" });
  if (sourcePort === undefined || targetPort === undefined) {
    return refuse("unknown_port", "That port doesn't exist on this node.");
  }
  if (sourcePort.type !== targetPort.type) {
    return refuse(
      "type_mismatch",
      `${sourcePort.label} output can't plug into a ${targetPort.label} input.`,
    );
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
  return { isValid: true, portType: sourcePort.type };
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

export function getIncomingEdges({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): FlowEdge[] {
  return graph.edges.filter((edge) => edge.target === nodeId);
}

/*
  A node with something wired into it transforms its inputs when run; a
  node with nothing wired in is a SOURCE whose own fields are its output.
  Brand nodes are always sources.
*/
export function isSourceNode({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): boolean {
  return getIncomingEdges({ graph, nodeId }).length === 0;
}

/*
  Can ▶ run this node today? Text nodes generate once something is wired
  in. Image generation arrives in milestone 2, so image nodes stay sources.
*/
export function isRunnableNode({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): boolean {
  const node = findNode({ graph, nodeId });
  if (node === undefined || node.kind !== "text") {
    return false;
  }
  return !isSourceNode({ graph, nodeId });
}

/*
  The value a node currently offers on its output: a source's own field, or
  the last run's result for a transforming node. Undefined means "nothing
  yet", which is what tells the run planner an upstream node must run first.
*/
export function getNodeOutputValue({
  graph,
  node,
}: {
  graph: FlowGraph;
  node: FlowNode;
}): string | undefined {
  const isSource = isSourceNode({ graph, nodeId: node.id });
  if (node.kind === "brand") {
    return "brand";
  }
  if (node.kind === "text") {
    const value = isSource ? node.data.text : node.output?.text;
    return value !== undefined && value.trim().length > 0 ? value : undefined;
  }
  if (isSource) {
    return node.data.source.kind === "none" ? undefined : node.data.source.url;
  }
  return node.output?.imageUrl;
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
  What a node will receive when it runs, in edge order.
*/
export function resolveNodeInputs({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): ResolvedNodeInputs {
  const inputs: ResolvedNodeInputs = { texts: [], imageUrls: [], hasBrand: false, missingNodeIds: [] };
  for (const edge of getIncomingEdges({ graph, nodeId })) {
    const sourceNode = findNode({ graph, nodeId: edge.source });
    if (sourceNode === undefined) {
      continue;
    }
    const value = getNodeOutputValue({ graph, node: sourceNode });
    if (value === undefined) {
      inputs.missingNodeIds.push(sourceNode.id);
      continue;
    }
    if (edge.portType === "text") {
      inputs.texts.push(value);
    } else if (edge.portType === "image") {
      inputs.imageUrls.push(value);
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
  The runs ▶ on `nodeId` needs, upstream first: every runnable ancestor that
  has no output yet, then the node itself. Ancestors that already have a
  result are reused rather than spent again.
*/
export function planRun({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): string[] {
  const ancestors = collectAncestorIds({ graph, nodeId });
  return topologicalOrder(graph).filter((candidateId) => {
    if (candidateId === nodeId) {
      return true;
    }
    if (!ancestors.has(candidateId) || !isRunnableNode({ graph, nodeId: candidateId })) {
      return false;
    }
    const candidate = findNode({ graph, nodeId: candidateId }) as FlowNode;
    return getNodeOutputValue({ graph, node: candidate }) === undefined;
  });
}
