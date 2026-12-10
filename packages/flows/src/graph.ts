import {
  ADAPTIVE_PORT_KINDS,
  FLOW_NODE_SPECS,
  isRunnableKind,
  ROUTER_INPUT_PREFIX,
  ROUTER_OUTPUT_PREFIX,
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
  An Output has no type of its own: it takes the type of the wire in. Null
  until something is wired.
*/
export function getRouterPortType({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): FlowPortType | null {
  return (
    getIncomingEdges({ graph, nodeId })[0]?.portType ?? getOutgoingEdges({ graph, nodeId })[0]?.portType ?? null
  );
}

/*
  Router rows. Row n has the input "in-n" and the output "out-n". A row is
  shown while a wire comes in or goes out of it, top to bottom by number,
  then one empty row to wire the next thing into.
*/
export type RouterSlot = {
  slot: number;
  inputPortId: string;
  outputPortId: string;
  /*
    The wire in, if any. A row whose wire in was taken out keeps its wires
    out until they are removed too, waiting for a new wire of the same type.
  */
  inputEdge: FlowEdge | undefined;
  outputEdges: FlowEdge[];
  /*
    The type the row carries; null for the empty row at the bottom.
  */
  type: FlowPortType | null;
};

export function routerInputPortId(slot: number): string {
  return `${ROUTER_INPUT_PREFIX}${slot}`;
}

export function routerOutputPortId(slot: number): string {
  return `${ROUTER_OUTPUT_PREFIX}${slot}`;
}

/*
  The row number in a Router port id, or undefined for anything else.
*/
export function parseRouterPortId({ portId, direction }: { portId: string; direction: "input" | "output" }): number | undefined {
  const prefix = direction === "input" ? ROUTER_INPUT_PREFIX : ROUTER_OUTPUT_PREFIX;
  if (!portId.startsWith(prefix)) {
    return undefined;
  }
  const digits = portId.slice(prefix.length);
  if (!/^[1-9][0-9]{0,3}$/.test(digits)) {
    return undefined;
  }
  return Number(digits);
}

export function getRouterSlots({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): RouterSlot[] {
  const bySlot = new Map<number, { inputEdge: FlowEdge | undefined; outputEdges: FlowEdge[] }>();
  function entry(slot: number) {
    const existing = bySlot.get(slot);
    if (existing !== undefined) {
      return existing;
    }
    const created = { inputEdge: undefined as FlowEdge | undefined, outputEdges: [] as FlowEdge[] };
    bySlot.set(slot, created);
    return created;
  }
  for (const edge of graph.edges) {
    if (edge.target === nodeId) {
      const slot = parseRouterPortId({ portId: edge.targetHandle, direction: "input" });
      if (slot !== undefined) {
        entry(slot).inputEdge ??= edge;
      }
    }
    if (edge.source === nodeId) {
      const slot = parseRouterPortId({ portId: edge.sourceHandle, direction: "output" });
      if (slot !== undefined) {
        entry(slot).outputEdges.push(edge);
      }
    }
  }
  const slots: RouterSlot[] = [...bySlot.entries()]
    .sort(([left], [right]) => left - right)
    .map(([slot, { inputEdge, outputEdges }]) => ({
      slot,
      inputPortId: routerInputPortId(slot),
      outputPortId: routerOutputPortId(slot),
      inputEdge,
      outputEdges,
      type: inputEdge?.portType ?? outputEdges[0]?.portType ?? null,
    }));
  const nextSlot = (slots.at(-1)?.slot ?? 0) + 1;
  slots.push({
    slot: nextSlot,
    inputPortId: routerInputPortId(nextSlot),
    outputPortId: routerOutputPortId(nextSlot),
    inputEdge: undefined,
    outputEdges: [],
    type: null,
  });
  return slots;
}

/*
  Follows a wire back through any Routers to the wire that leaves the node
  that made its items. Undefined when a Router row on the way has nothing
  wired in.
*/
export function resolveEdgeOrigin({ graph, edge }: { graph: FlowGraph; edge: FlowEdge }): FlowEdge | undefined {
  let current: FlowEdge | undefined = edge;
  const seen = new Set<string>();
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    const source = findNode({ graph, nodeId: current.source });
    if (source?.kind !== "router") {
      return current;
    }
    current = getRouterSlotInputEdge({ graph, nodeId: source.id, outputPortId: current.sourceHandle });
  }
  return undefined;
}

/*
  The wire into the row a Router output belongs to.
*/
export function getRouterSlotInputEdge({
  graph,
  nodeId,
  outputPortId,
}: {
  graph: FlowGraph;
  nodeId: string;
  outputPortId: string;
}): FlowEdge | undefined {
  const slot = parseRouterPortId({ portId: outputPortId, direction: "output" });
  if (slot === undefined) {
    return undefined;
  }
  const inputPortId = routerInputPortId(slot);
  return graph.edges.find((candidate) => candidate.target === nodeId && candidate.targetHandle === inputPortId);
}

/*
  A short name for what a wire brings: the node it comes from, looked up
  through any Routers on the way.
*/
export function describeEdgeSource({ graph, edge }: { graph: FlowGraph; edge: FlowEdge }): string {
  const origin = resolveEdgeOrigin({ graph, edge }) ?? edge;
  const source = findNode({ graph, nodeId: origin.source });
  if (source === undefined) {
    return "Input";
  }
  return source.title ?? FLOW_NODE_SPECS[source.kind].label;
}

const PORT_TYPE_LABELS: Record<FlowPortType, string> = { text: "Text", image: "Image", brand: "Brand" };

/*
  Row labels share the card's width with the output label, so long names
  are cut short.
*/
const MAX_ROUTER_LABEL_LENGTH = 22;

function clipLabel(label: string): string {
  return label.length > MAX_ROUTER_LABEL_LENGTH ? `${label.slice(0, MAX_ROUTER_LABEL_LENGTH - 1).trimEnd()}…` : label;
}

function routerPorts({ graph, node, direction }: { graph: FlowGraph; node: FlowNode; direction: "input" | "output" }): FlowPortSpec[] {
  const slots = getRouterSlots({ graph, nodeId: node.id });
  if (direction === "input") {
    return slots.map((slot) => ({
      id: slot.inputPortId,
      type: slot.type ?? "text",
      label: slot.inputEdge === undefined ? "Wire in" : clipLabel(describeEdgeSource({ graph, edge: slot.inputEdge })),
      isMulti: false,
    }));
  }
  return slots.flatMap((slot) =>
    slot.type === null ? [] : [{ id: slot.outputPortId, type: slot.type, label: PORT_TYPE_LABELS[slot.type], isMulti: true }],
  );
}

/*
  A node's ports, with an Output's resolved to its current type and a
  Router's made from its rows.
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
  if (node.kind === "router") {
    return routerPorts({ graph, node, direction });
  }
  const spec = FLOW_NODE_SPECS[node.kind];
  const ports = direction === "input" ? spec.inputs : spec.outputs;
  if (!ADAPTIVE_PORT_KINDS.includes(node.kind)) {
    return ports;
  }
  const adaptiveType = getRouterPortType({ graph, nodeId: node.id }) ?? "text";
  return ports.map((port) => ({ ...port, type: adaptiveType }));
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
  const port = getNodePorts({ graph, node, direction }).find((candidate) => candidate.id === portId);
  if (port !== undefined || node.kind !== "router" || direction !== "input") {
    return port;
  }
  /*
    Any unused Router row number is a valid place to wire in, not only the
    empty row the card shows, so an agent can pick its own numbers.
  */
  return parseRouterPortId({ portId, direction }) === undefined
    ? undefined
    : { id: portId, type: "text", label: "Wire in", isMulti: false };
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
    A Router output carries its row's type. A Router input takes any type,
    unless its row still has wires out, which fixes the type. An unwired
    Output adopts the other end's type and never takes a brand.
  */
  const sourceType = sourcePort.type;
  let targetType: FlowPortType | null = targetPort.type;
  if (targetNode.kind === "router") {
    const slot = parseRouterPortId({ portId: connection.targetHandle, direction: "input" });
    targetType = getRouterSlots({ graph, nodeId: targetNode.id }).find((candidate) => candidate.slot === slot)?.type ?? null;
  } else if (ADAPTIVE_PORT_KINDS.includes(targetNode.kind)) {
    targetType = getRouterPortType({ graph, nodeId: targetNode.id });
    if (sourceType === "brand") {
      return refuse("type_mismatch", `A ${FLOW_NODE_SPECS[targetNode.kind].label} takes text or images, not a brand.`);
    }
  }
  if (targetType !== null && sourceType !== targetType) {
    const sourceLabel = sourceNode.kind === "router" ? "This Router row's" : sourcePort.label;
    const targetLabel =
      targetNode.kind === "router"
        ? "this Router row's"
        : ADAPTIVE_PORT_KINDS.includes(targetNode.kind)
          ? `this ${FLOW_NODE_SPECS[targetNode.kind].label}'s`
          : `a ${targetPort.label}`;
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
  The items a node currently offers on its output. Text expands its
  variables, Image offers its picture, Prompt and Generate image offer the
  last run's results, an Output shows what arrives and a Router joins every
  row's items (a summary only: what one wire carries is getEdgeItems).
  Undefined means "nothing yet", which tells the run planner an upstream
  node must run first.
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
      const edges =
        node.kind === "router"
          ? getRouterSlots({ graph, nodeId: node.id }).flatMap((slot) => (slot.inputEdge === undefined ? [] : [slot.inputEdge]))
          : getIncomingEdges({ graph, nodeId: node.id });
      return joinEdgeItems({ graph, edges });
    }
  }
}

/*
  The items one wire carries: its source's output, or for a wire leaving a
  Router row, exactly what came into that row.
*/
export function getEdgeItems({ graph, edge }: { graph: FlowGraph; edge: FlowEdge }): FlowItem[] | undefined {
  const origin = resolveEdgeOrigin({ graph, edge });
  const source = origin === undefined ? undefined : findNode({ graph, nodeId: origin.source });
  return source === undefined ? undefined : getNodeOutputItems({ graph, node: source });
}

function joinEdgeItems({ graph, edges }: { graph: FlowGraph; edges: FlowEdge[] }): FlowItem[] | undefined {
  const items: FlowItem[] = [];
  for (const edge of edges) {
    const edgeItems = getEdgeItems({ graph, edge });
    if (edgeItems === undefined) {
      return undefined;
    }
    items.push(...edgeItems);
  }
  return items.length === 0 ? undefined : items;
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
  return joinEdgeItems({ graph, edges: getBypassEdges({ graph, node }) });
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
    if (findNode({ graph, nodeId: edge.source }) === undefined) {
      continue;
    }
    const items = getEdgeItems({ graph, edge });
    if (items === undefined) {
      inputs.missingNodeIds.push(resolveEdgeOrigin({ graph, edge })?.source ?? edge.source);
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

/*
  Every node that feeds `nodeId`, walking wires backwards. A wire out of a
  Router row only leads back to the wire into that row, so steps feeding
  the Router's other rows are not pulled in.
*/
function collectAncestorIds({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): Set<string> {
  const ancestors = new Set<string>();
  const visitedEdgeIds = new Set<string>();
  const stack = [...getIncomingEdges({ graph, nodeId })];
  while (stack.length > 0) {
    const edge = stack.pop() as FlowEdge;
    if (visitedEdgeIds.has(edge.id)) {
      continue;
    }
    visitedEdgeIds.add(edge.id);
    ancestors.add(edge.source);
    const source = findNode({ graph, nodeId: edge.source });
    if (source?.kind === "router") {
      const rowInput = getRouterSlotInputEdge({ graph, nodeId: source.id, outputPortId: edge.sourceHandle });
      if (rowInput !== undefined) {
        stack.push(rowInput);
      }
      continue;
    }
    stack.push(...getIncomingEdges({ graph, nodeId: edge.source }));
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
  runs each of these. A Router with a filled row that goes nowhere counts
  too, so what is wired into that row still runs.
*/
export function getOutputNodeIds(graph: FlowGraph): string[] {
  const feedingIds = new Set(graph.edges.map((edge) => edge.source));
  return graph.nodes
    .filter((node) => {
      if (!feedingIds.has(node.id)) {
        return true;
      }
      return (
        node.kind === "router" &&
        getRouterSlots({ graph, nodeId: node.id }).some((slot) => slot.inputEdge !== undefined && slot.outputEdges.length === 0)
      );
    })
    .map((node) => node.id);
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
