import { getGroupMemberIds, isGroupNode, type FlowBoxes } from "./groups";
import type { FlowEdge, FlowGraph, FlowNode, FlowPosition, FlowSize } from "./model";

/*
  Copy, paste and duplicate on the canvas. Copying takes the chosen nodes
  and only the wires between them; pasting gives every node a fresh id and
  moves the whole set together, so a pasted cluster keeps its shape and
  its inner wiring. A copied group brings its members along, and the
  pasted group holds the pasted copies.
*/

export const FLOW_CLIPBOARD_MARKER = "flock-flow-nodes/v1";

export type FlowClipboardNode = {
  id: string;
  kind: FlowNode["kind"];
  position: FlowPosition;
  data: unknown;
  title?: string;
  size?: FlowSize;
  isBypassed?: boolean;
};

export type FlowClipboardEdge = Pick<FlowEdge, "id" | "source" | "sourceHandle" | "target" | "targetHandle">;

export type FlowClipboard = {
  marker: typeof FLOW_CLIPBOARD_MARKER;
  nodes: FlowClipboardNode[];
  edges: FlowClipboardEdge[];
};

export function copyFlowNodes({
  graph,
  nodeIds,
  boxes = {},
}: {
  graph: FlowGraph;
  nodeIds: readonly string[];
  /*
    Measured boxes, so an old group without a member list copies the nodes
    its frame holds on screen. Stored sizes or an estimate stand in.
  */
  boxes?: FlowBoxes;
}): FlowClipboard | null {
  const chosen = new Set(nodeIds);
  const groupMembers = new Map<string, string[]>();
  for (const node of graph.nodes) {
    if (chosen.has(node.id) && isGroupNode(node)) {
      groupMembers.set(node.id, getGroupMemberIds({ graph, groupId: node.id, boxes }));
    }
  }
  for (const memberIds of groupMembers.values()) {
    memberIds.forEach((id) => chosen.add(id));
  }
  const nodes: FlowClipboardNode[] = graph.nodes
    .filter((node) => chosen.has(node.id))
    .map((node) => ({
      id: node.id,
      kind: node.kind,
      position: node.position,
      data: isGroupNode(node) ? { ...node.data, memberIds: groupMembers.get(node.id) ?? [] } : node.data,
      ...(node.title === undefined ? {} : { title: node.title }),
      ...(node.size === undefined ? {} : { size: node.size }),
      ...(node.isBypassed === true ? { isBypassed: true } : {}),
    }));
  if (nodes.length === 0) {
    return null;
  }
  const edges = graph.edges
    .filter((edge) => chosen.has(edge.source) && chosen.has(edge.target))
    .map(({ id, source, sourceHandle, target, targetHandle }) => ({ id, source, sourceHandle, target, targetHandle }));
  return { marker: FLOW_CLIPBOARD_MARKER, nodes, edges };
}

export function parseFlowClipboard(text: string): FlowClipboard | null {
  try {
    const value = JSON.parse(text) as Partial<FlowClipboard> | null;
    if (value?.marker !== FLOW_CLIPBOARD_MARKER || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
      return null;
    }
    return value as FlowClipboard;
  } catch {
    return null;
  }
}

/*
  The top-left corner of a copied set, so it can be placed by that corner.
*/
export function clipboardOrigin(clipboard: FlowClipboard): FlowPosition {
  return {
    x: Math.min(...clipboard.nodes.map((node) => node.position.x)),
    y: Math.min(...clipboard.nodes.map((node) => node.position.y)),
  };
}

/*
  New ids for every node and wire, with the set's top-left corner moved to
  `at`. Returns the pasteNodes input plus the old-to-new id map.
*/
export function prepareFlowPaste({
  clipboard,
  at,
  makeId,
}: {
  clipboard: FlowClipboard;
  at: FlowPosition;
  makeId: () => string;
}): { nodes: FlowClipboardNode[]; edges: FlowClipboardEdge[]; idMap: Map<string, string> } {
  const origin = clipboardOrigin(clipboard);
  const idMap = new Map(clipboard.nodes.map((node) => [node.id, makeId()]));
  const nodes = clipboard.nodes.map((node) => ({
    ...node,
    id: idMap.get(node.id) as string,
    data: node.kind === "group" ? remapGroupMembers({ data: node.data, idMap }) : node.data,
    position: {
      x: Math.round(at.x + node.position.x - origin.x),
      y: Math.round(at.y + node.position.y - origin.y),
    },
  }));
  const edges = clipboard.edges.flatMap((edge) => {
    const source = idMap.get(edge.source);
    const target = idMap.get(edge.target);
    return source === undefined || target === undefined ? [] : [{ ...edge, id: makeId(), source, target }];
  });
  return { nodes, edges, idMap };
}

/*
  A pasted group lists the pasted copies of its members and drops members
  that weren't pasted.
*/
function remapGroupMembers({ data, idMap }: { data: unknown; idMap: Map<string, string> }): unknown {
  if (typeof data !== "object" || data === null || !("memberIds" in data) || !Array.isArray(data.memberIds)) {
    return data;
  }
  const memberIds = data.memberIds.flatMap((id: unknown) => {
    const newId = typeof id === "string" ? idMap.get(id) : undefined;
    return newId === undefined ? [] : [newId];
  });
  return { ...data, memberIds };
}
