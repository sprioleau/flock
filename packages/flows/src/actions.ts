import { z } from "zod";
import { findNode, getRouterSlots, isRunnableNode, validateConnection, type RouterSlot } from "./graph";
import { fitGroupFrame, getNodeBox, isGroupNode } from "./groups";
import { resolveNodeRuns } from "./runs";
import {
  FLOW_NODE_DATA_SCHEMAS,
  createDefaultNodeData,
  flowNodeKindSchema,
  flowPositionSchema,
  flowSizeSchema,
  groupNodeDataSchema,
  isRunnableKind,
  LEGACY_ROUTER_PORT_ID,
  MAX_GROUP_MEMBERS,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
} from "./model";

/*
  Flow actions: the ONE way a graph changes, whoever is asking.

  The canvas, the Convex `flows.dispatch` mutation, the agent's MCP tools
  and a future CLI all call `dispatchFlowAction` with an action name and a
  JSON input. Each action validates its input, checks the graph rules and
  returns a patch; the surface only persists the patch. That keeps every
  rule in one place: a connection the canvas refuses is one an agent cannot
  make either.

  Shaped after the email SDK's action envelope
  (packages/email-sdk/src/actions/define.ts): a zod input schema, a model
  facing description and a provenance-aware approval gate.
*/

export type FlowCaller = {
  kind: "human" | "agent";
  /*
    Set when a person approved this specific agent call (an MCP approval
    prompt, a confirm card). A human caller never needs it.
  */
  isApprovedByHuman?: boolean;
};

export type FlowPatch = {
  upsertNodes: FlowNode[];
  removeNodeIds: string[];
  upsertEdges: FlowEdge[];
  removeEdgeIds: string[];
};

export type FlowActionRefusal = {
  isOk: false;
  code: "unknown_action" | "invalid_input" | "approval_required" | "refused";
  message: string;
};

export type FlowActionSuccess = {
  isOk: true;
  patch: FlowPatch;
  graph: FlowGraph;
};

export type FlowActionResult = FlowActionSuccess | FlowActionRefusal;

type ApplyResult = FlowPatch | { refusal: string };

type FlowActionDefinition<Input> = {
  name: string;
  description: string;
  inputSchema: z.ZodType<Input>;
  /*
    True for actions that only spend inference or read; they return an empty
    patch and the surface performs the work (see `runNode`).
  */
  isRun?: boolean;
  needsApproval?: (args: { input: Input; caller: FlowCaller }) => boolean;
  apply: (args: { graph: FlowGraph; input: Input }) => ApplyResult;
};

function defineFlowAction<Input>(definition: FlowActionDefinition<Input>): FlowActionDefinition<Input> {
  return definition;
}

function emptyPatch(): FlowPatch {
  return { upsertNodes: [], removeNodeIds: [], upsertEdges: [], removeEdgeIds: [] };
}

function createId(): string {
  return globalThis.crypto.randomUUID();
}

const nodeIdSchema = z.string().min(1).max(100);

/*
  Give nodes to one group: keep the ids of nodes that exist and aren't
  groups, once each, and take them off every other group's list in the
  same change, so a node sits in one group at most. Old groups without a
  list hold nodes by their frame; a listed member wins over a frame, so
  they need no change.
*/
function claimGroupMembers({
  graph,
  groupId,
  memberIds,
  allowedIds,
}: {
  graph: FlowGraph;
  groupId: string;
  memberIds: readonly string[];
  allowedIds?: ReadonlySet<string>;
}): { memberIds: string[]; otherGroups: FlowNode[] } {
  const claimed = [...new Set(memberIds)].filter((id) => {
    if (id === groupId || (allowedIds !== undefined && !allowedIds.has(id))) {
      return false;
    }
    const node = findNode({ graph, nodeId: id });
    return node !== undefined && !isGroupNode(node);
  });
  const claimedIds = new Set(claimed);
  const otherGroups = graph.nodes
    .filter(isGroupNode)
    .filter((group) => group.id !== groupId && group.data.memberIds?.some((id) => claimedIds.has(id)) === true)
    .map((group) => ({
      ...group,
      data: { ...group.data, memberIds: (group.data.memberIds ?? []).filter((id) => !claimedIds.has(id)) },
    }));
  return { memberIds: claimed, otherGroups };
}

/*
  A group node about to be saved, with its members checked and claimed.
  Other node kinds pass through unchanged.
*/
function withClaimedMembers({ graph, node }: { graph: FlowGraph; node: FlowNode }): FlowNode[] {
  if (!isGroupNode(node) || node.data.memberIds === undefined) {
    return [node];
  }
  const { memberIds, otherGroups } = claimGroupMembers({ graph, groupId: node.id, memberIds: node.data.memberIds });
  return [{ ...node, data: { ...node.data, memberIds } }, ...otherGroups];
}

const addNodeAction = defineFlowAction({
  name: "addNode",
  description:
    "Add a node at a canvas position: text (typed copy), prompt (writes copy with a model), image (a picture from a link or library), generate (makes an image), brand, router (tidies wiring: each wire in comes back out on its own row, inputs in-1, in-2 and so on, outputs out-1, out-2 and so on), resize (crops an image to a preset), compose (puts the logo and a line of copy on an image), output (a named result), note (a sticky note) or group (a labelled frame that holds the nodes listed in its memberIds; groupNodes is the easier way to make one).",
  inputSchema: z.object({
    id: nodeIdSchema.optional(),
    kind: flowNodeKindSchema,
    position: flowPositionSchema,
    data: z.unknown().optional(),
  }),
  apply: ({ graph, input }) => {
    const id = input.id ?? createId();
    if (findNode({ graph, nodeId: id }) !== undefined) {
      return { refusal: `A node with id ${id} already exists.` };
    }
    const parsedData = FLOW_NODE_DATA_SCHEMAS[input.kind].safeParse(
      input.data ?? createDefaultNodeData(input.kind),
    );
    if (!parsedData.success) {
      return { refusal: `That ${input.kind} node data isn't valid.` };
    }
    const node = { id, kind: input.kind, position: input.position, data: parsedData.data } as FlowNode;
    return { ...emptyPatch(), upsertNodes: withClaimedMembers({ graph, node }) };
  },
});

const moveNodesAction = defineFlowAction({
  name: "moveNodes",
  description: "Move one or more nodes to new canvas positions.",
  inputSchema: z.object({
    moves: z.array(z.object({ id: nodeIdSchema, position: flowPositionSchema })).min(1).max(200),
  }),
  apply: ({ graph, input }) => {
    const upsertNodes: FlowNode[] = [];
    for (const move of input.moves) {
      const node = findNode({ graph, nodeId: move.id });
      if (node !== undefined) {
        upsertNodes.push({ ...node, position: move.position });
      }
    }
    return { ...emptyPatch(), upsertNodes };
  },
});

const resizeNodeAction = defineFlowAction({
  name: "resizeNode",
  description: "Resize a node.",
  inputSchema: z.object({ id: nodeIdSchema, size: flowSizeSchema }),
  apply: ({ graph, input }) => {
    const node = findNode({ graph, nodeId: input.id });
    if (node === undefined) {
      return { refusal: "That node isn't on the canvas." };
    }
    return { ...emptyPatch(), upsertNodes: [{ ...node, size: input.size }] };
  },
});

const updateNodeDataAction = defineFlowAction({
  name: "updateNodeData",
  description:
    "Replace a node's editable fields: a Text node's text and variables, a Prompt's instruction, variables, list count and wire switches, an Image node's source, Generate image's variations and wire switches, Resize and crop's preset and focus, Compose's logo corner, text position and text color, an Output's name, a Note's text or a Group's label and members (memberIds: the nodes it holds; a node sits in one group at most and groups never hold groups).",
  inputSchema: z.object({ id: nodeIdSchema, data: z.unknown() }),
  apply: ({ graph, input }) => {
    const node = findNode({ graph, nodeId: input.id });
    if (node === undefined) {
      return { refusal: "That node isn't on the canvas." };
    }
    const parsedData = FLOW_NODE_DATA_SCHEMAS[node.kind].safeParse(input.data);
    if (!parsedData.success) {
      return { refusal: `That ${node.kind} node data isn't valid.` };
    }
    return { ...emptyPatch(), upsertNodes: withClaimedMembers({ graph, node: { ...node, data: parsedData.data } as FlowNode }) };
  },
});

const MAX_TITLE_LENGTH = 60;

const renameNodeAction = defineFlowAction({
  name: "renameNode",
  description: "Give a node a name shown in place of its kind. An empty name goes back to the kind's name.",
  inputSchema: z.object({ id: nodeIdSchema, title: z.string().max(200) }),
  apply: ({ graph, input }) => {
    const node = findNode({ graph, nodeId: input.id });
    if (node === undefined) {
      return { refusal: "That node isn't on the canvas." };
    }
    const title = input.title.trim().slice(0, MAX_TITLE_LENGTH);
    const { title: _previousTitle, ...rest } = node;
    return { ...emptyPatch(), upsertNodes: [(title.length === 0 ? rest : { ...rest, title }) as FlowNode] };
  },
});

const setBypassAction = defineFlowAction({
  name: "setBypass",
  description:
    "Bypass a step (prompt, generate, resize or compose) so its input passes straight through without running, or turn the step back on.",
  inputSchema: z.object({ id: nodeIdSchema, isBypassed: z.boolean() }),
  apply: ({ graph, input }) => {
    const node = findNode({ graph, nodeId: input.id });
    if (node === undefined) {
      return { refusal: "That node isn't on the canvas." };
    }
    if (!isRunnableKind(node.kind)) {
      return { refusal: "Only steps that run can be bypassed." };
    }
    const { isBypassed: _previous, ...rest } = node;
    return { ...emptyPatch(), upsertNodes: [(input.isBypassed ? { ...rest, isBypassed: true } : rest) as FlowNode] };
  },
});

const removeNodesAction = defineFlowAction({
  name: "removeNodes",
  description:
    "Delete nodes and every connection touching them. A deleted node leaves its group; deleting a group keeps its members.",
  inputSchema: z.object({ ids: z.array(nodeIdSchema).min(1).max(200) }),
  apply: ({ graph, input }) => {
    const removedIds = new Set(input.ids.filter((id) => findNode({ graph, nodeId: id }) !== undefined));
    const upsertNodes = graph.nodes
      .filter(isGroupNode)
      .filter((group) => !removedIds.has(group.id) && group.data.memberIds?.some((id) => removedIds.has(id)) === true)
      .map((group) => ({
        ...group,
        data: { ...group.data, memberIds: (group.data.memberIds ?? []).filter((id) => !removedIds.has(id)) },
      }));
    return {
      ...emptyPatch(),
      upsertNodes,
      removeNodeIds: [...removedIds],
      removeEdgeIds: graph.edges
        .filter((edge) => removedIds.has(edge.source) || removedIds.has(edge.target))
        .map((edge) => edge.id),
    };
  },
});

const connectAction = defineFlowAction({
  name: "connect",
  description:
    "Connect an output port to an input port. Port types must match (text, image or brand) and loops are refused. A Router input (in-n) takes one wire of any type; its output out-n carries the same type.",
  inputSchema: z.object({
    id: z.string().min(1).max(100).optional(),
    source: nodeIdSchema,
    sourceHandle: z.string().min(1).max(40),
    target: nodeIdSchema,
    targetHandle: z.string().min(1).max(40),
  }),
  apply: ({ graph, input: rawInput }) => {
    /*
      Wiring into an old Router's "items" port lands on its next free row,
      so callers that still use that name keep working.
    */
    const targetNode = findNode({ graph, nodeId: rawInput.target });
    const input =
      targetNode?.kind === "router" && rawInput.targetHandle === LEGACY_ROUTER_PORT_ID
        ? { ...rawInput, targetHandle: (getRouterSlots({ graph, nodeId: targetNode.id }).at(-1) as RouterSlot).inputPortId }
        : rawInput;
    const verdict = validateConnection({ graph, connection: input });
    if (!verdict.isValid) {
      return { refusal: verdict.message };
    }
    const edge: FlowEdge = {
      id: input.id ?? createId(),
      source: input.source,
      sourceHandle: input.sourceHandle,
      target: input.target,
      targetHandle: input.targetHandle,
      portType: verdict.portType,
    };
    return { ...emptyPatch(), upsertEdges: [edge] };
  },
});

const disconnectAction = defineFlowAction({
  name: "disconnect",
  description: "Remove connections by id.",
  inputSchema: z.object({ ids: z.array(z.string().min(1)).min(1).max(200) }),
  apply: ({ graph, input }) => {
    const existingIds = new Set(graph.edges.map((edge) => edge.id));
    return { ...emptyPatch(), removeEdgeIds: input.ids.filter((id) => existingIds.has(id)) };
  },
});

/*
  Paste or duplicate: new nodes (already given fresh ids by the caller) and
  the wires between them, in one change. Settings, names, sizes and bypass
  come along; run results don't, so a copy starts clean. Wires that no
  longer make sense (a Router row whose input was left behind) are dropped
  rather than refusing the whole paste.
*/
const MAX_PASTE_NODES = 100;

const pasteNodesAction = defineFlowAction({
  name: "pasteNodes",
  description:
    "Add copies of nodes in one change: each with a new id, kind, position and data (plus optional title, size and isBypassed), and optional wires between the new nodes.",
  inputSchema: z.object({
    nodes: z
      .array(
        z.object({
          id: nodeIdSchema,
          kind: flowNodeKindSchema,
          position: flowPositionSchema,
          data: z.unknown(),
          title: z.string().max(200).optional(),
          size: flowSizeSchema.optional(),
          isBypassed: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(MAX_PASTE_NODES),
    edges: z
      .array(
        z.object({
          id: z.string().min(1).max(100),
          source: nodeIdSchema,
          sourceHandle: z.string().min(1).max(40),
          target: nodeIdSchema,
          targetHandle: z.string().min(1).max(40),
        }),
      )
      .max(400)
      .default([]),
  }),
  apply: ({ graph, input }) => {
    const upsertNodes: FlowNode[] = [];
    for (const pasted of input.nodes) {
      if (findNode({ graph, nodeId: pasted.id }) !== undefined || upsertNodes.some((node) => node.id === pasted.id)) {
        return { refusal: `A node with id ${pasted.id} already exists.` };
      }
      const parsedData = FLOW_NODE_DATA_SCHEMAS[pasted.kind].safeParse(pasted.data);
      if (!parsedData.success) {
        return { refusal: `That ${pasted.kind} node data isn't valid.` };
      }
      const title = pasted.title?.trim().slice(0, MAX_TITLE_LENGTH) ?? "";
      upsertNodes.push({
        id: pasted.id,
        kind: pasted.kind,
        position: pasted.position,
        data: parsedData.data,
        ...(pasted.size === undefined ? {} : { size: pasted.size }),
        ...(title.length === 0 ? {} : { title }),
        ...(pasted.isBypassed === true && isRunnableKind(pasted.kind) ? { isBypassed: true } : {}),
      } as FlowNode);
    }
    const pastedIds = new Set(upsertNodes.map((node) => node.id));
    /*
      A pasted group holds only pasted nodes, each in one group at most.
    */
    const workingNodes: FlowGraph = { nodes: [...graph.nodes, ...upsertNodes], edges: graph.edges };
    const claimedIds = new Set<string>();
    for (const [index, node] of upsertNodes.entries()) {
      if (isGroupNode(node) && node.data.memberIds !== undefined) {
        const allowedIds = new Set([...pastedIds].filter((id) => !claimedIds.has(id)));
        const { memberIds } = claimGroupMembers({ graph: workingNodes, groupId: node.id, memberIds: node.data.memberIds, allowedIds });
        memberIds.forEach((id) => claimedIds.add(id));
        upsertNodes[index] = { ...node, data: { ...node.data, memberIds } };
      }
    }
    let working: FlowGraph = { nodes: [...graph.nodes, ...upsertNodes], edges: [...graph.edges] };
    const upsertEdges: FlowEdge[] = [];
    for (const wire of input.edges) {
      if (!pastedIds.has(wire.source) || !pastedIds.has(wire.target)) {
        continue;
      }
      if (working.edges.some((edge) => edge.id === wire.id)) {
        continue;
      }
      const verdict = validateConnection({ graph: working, connection: wire });
      if (!verdict.isValid) {
        continue;
      }
      const edge: FlowEdge = { ...wire, portType: verdict.portType };
      upsertEdges.push(edge);
      working = { ...working, edges: [...working.edges, edge] };
    }
    return { ...emptyPatch(), upsertNodes, upsertEdges };
  },
});

const groupFrameSchema = z.object({ position: flowPositionSchema, size: flowSizeSchema });

const groupNodesAction = defineFlowAction({
  name: "groupNodes",
  description:
    "Wrap nodes in a new group that holds them and moves them together. Without a frame the group fits around the nodes with room for its label. Groups and missing ids are skipped, and a node leaves any group it was in.",
  inputSchema: z.object({
    id: nodeIdSchema.optional(),
    nodeIds: z.array(nodeIdSchema).min(1).max(MAX_GROUP_MEMBERS),
    label: z.string().max(120).optional(),
    frame: groupFrameSchema.optional(),
  }),
  apply: ({ graph, input }) => {
    const id = input.id ?? createId();
    if (findNode({ graph, nodeId: id }) !== undefined) {
      return { refusal: `A node with id ${id} already exists.` };
    }
    const { memberIds, otherGroups } = claimGroupMembers({ graph, groupId: id, memberIds: input.nodeIds });
    if (memberIds.length === 0) {
      return { refusal: "Choose at least one node on the canvas that isn't a group." };
    }
    const frame =
      input.frame ??
      fitGroupFrame({
        memberBoxes: memberIds.map((memberId) => getNodeBox({ node: findNode({ graph, nodeId: memberId }) as FlowNode, boxes: {} })),
      });
    const label = input.label?.trim() ?? "";
    const data = groupNodeDataSchema.parse({ label: label.length === 0 ? "Group" : label, memberIds });
    const group: FlowNode = { id, kind: "group", position: frame.position, size: frame.size, data };
    return { ...emptyPatch(), upsertNodes: [group, ...otherGroups] };
  },
});

const ungroupAction = defineFlowAction({
  name: "ungroup",
  description: "Remove a group and leave its members where they are.",
  inputSchema: z.object({ id: nodeIdSchema }),
  apply: ({ graph, input }) => {
    const node = findNode({ graph, nodeId: input.id });
    if (node === undefined || !isGroupNode(node)) {
      return { refusal: "That isn't a group on the canvas." };
    }
    return { ...emptyPatch(), removeNodeIds: [node.id] };
  },
});

const setGroupAction = defineFlowAction({
  name: "setGroup",
  description:
    "Change a group's position, size and members in one change. memberIds replaces the whole list; groups and missing ids are skipped, and a node leaves any other group it was in.",
  inputSchema: z.object({
    id: nodeIdSchema,
    position: flowPositionSchema.optional(),
    size: flowSizeSchema.optional(),
    memberIds: z.array(nodeIdSchema).max(MAX_GROUP_MEMBERS).optional(),
  }),
  apply: ({ graph, input }) => {
    const node = findNode({ graph, nodeId: input.id });
    if (node === undefined || !isGroupNode(node)) {
      return { refusal: "That isn't a group on the canvas." };
    }
    const claim =
      input.memberIds === undefined
        ? undefined
        : claimGroupMembers({ graph, groupId: node.id, memberIds: input.memberIds });
    const group: FlowNode = {
      ...node,
      ...(input.position === undefined ? {} : { position: input.position }),
      ...(input.size === undefined ? {} : { size: input.size }),
      data: claim === undefined ? node.data : { ...node.data, memberIds: claim.memberIds },
    };
    return { ...emptyPatch(), upsertNodes: [group, ...(claim?.otherGroups ?? [])] };
  },
});

/*
  Running spends credits and calls a model, so an agent needs a person's
  explicit yes for every run. People run from the canvas freely.
*/
const runNodeAction = defineFlowAction({
  name: "runNode",
  description: "Run a node's generation with its current inputs. Agents need human approval for every run.",
  inputSchema: z.object({ nodeId: nodeIdSchema }),
  isRun: true,
  needsApproval: ({ caller }) => caller.kind === "agent" && caller.isApprovedByHuman !== true,
  apply: ({ graph, input }) => {
    if (!isRunnableNode({ graph, nodeId: input.nodeId })) {
      return { refusal: "That node has nothing to run. Wire an input into it first." };
    }
    const runs = resolveNodeRuns({ graph, nodeId: input.nodeId });
    if (!runs.isReady) {
      return { refusal: runs.message };
    }
    return emptyPatch();
  },
});

export const FLOW_ACTIONS = {
  addNode: addNodeAction,
  moveNodes: moveNodesAction,
  resizeNode: resizeNodeAction,
  updateNodeData: updateNodeDataAction,
  renameNode: renameNodeAction,
  setBypass: setBypassAction,
  removeNodes: removeNodesAction,
  connect: connectAction,
  disconnect: disconnectAction,
  pasteNodes: pasteNodesAction,
  groupNodes: groupNodesAction,
  ungroup: ungroupAction,
  setGroup: setGroupAction,
  runNode: runNodeAction,
} as const;

export type FlowActionName = keyof typeof FLOW_ACTIONS;

export const FLOW_ACTION_NAMES = Object.keys(FLOW_ACTIONS) as FlowActionName[];

export type FlowActionInput<Name extends FlowActionName> = z.input<(typeof FLOW_ACTIONS)[Name]["inputSchema"]>;

export function isFlowActionName(name: string): name is FlowActionName {
  return Object.hasOwn(FLOW_ACTIONS, name);
}

/*
  Apply a patch to an in-memory graph. Surfaces that keep a local copy (the
  canvas's optimistic state, tests) use this; Convex writes rows instead.
*/
export function applyFlowPatch({ graph, patch }: { graph: FlowGraph; patch: FlowPatch }): FlowGraph {
  const removedNodeIds = new Set(patch.removeNodeIds);
  const removedEdgeIds = new Set(patch.removeEdgeIds);
  const nodes = new Map(graph.nodes.filter((node) => !removedNodeIds.has(node.id)).map((node) => [node.id, node]));
  for (const node of patch.upsertNodes) {
    nodes.set(node.id, node);
  }
  const edges = new Map(graph.edges.filter((edge) => !removedEdgeIds.has(edge.id)).map((edge) => [edge.id, edge]));
  for (const edge of patch.upsertEdges) {
    edges.set(edge.id, edge);
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

export function dispatchFlowAction({
  graph,
  name,
  input,
  caller,
}: {
  graph: FlowGraph;
  name: string;
  input: unknown;
  caller: FlowCaller;
}): FlowActionResult {
  if (!isFlowActionName(name)) {
    return { isOk: false, code: "unknown_action", message: `There's no flow action named ${name}.` };
  }
  /*
    Each action is typed by its own schema; the registry erases that to
    run them uniformly.
  */
  const action = FLOW_ACTIONS[name] as unknown as FlowActionDefinition<unknown>;
  const parsedInput = action.inputSchema.safeParse(input);
  if (!parsedInput.success) {
    return {
      isOk: false,
      code: "invalid_input",
      message: parsedInput.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
    };
  }
  if (action.needsApproval?.({ input: parsedInput.data, caller }) === true) {
    return {
      isOk: false,
      code: "approval_required",
      message: "A person needs to approve this before it runs.",
    };
  }
  const applied = action.apply({ graph, input: parsedInput.data });
  if ("refusal" in applied) {
    return { isOk: false, code: "refused", message: applied.refusal };
  }
  return { isOk: true, patch: applied, graph: applyFlowPatch({ graph, patch: applied }) };
}

/*
  Model-facing catalogue: names, descriptions and JSON schemas, for MCP tool
  listings and the chat agent.
*/
export function describeFlowActions(): { name: FlowActionName; description: string; inputJsonSchema: unknown }[] {
  return FLOW_ACTION_NAMES.map((name) => ({
    name,
    description: FLOW_ACTIONS[name].description,
    inputJsonSchema: z.toJSONSchema(FLOW_ACTIONS[name].inputSchema),
  }));
}
