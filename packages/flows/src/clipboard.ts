import type { FlowEdge, FlowGraph, FlowNode, FlowPosition, FlowSize } from "./model";

/*
  Copy, paste and duplicate on the canvas. Copying takes the chosen nodes
  and only the wires between them; pasting gives every node a fresh id and
  moves the whole set together, so a pasted cluster keeps its shape and
  its inner wiring.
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

export function copyFlowNodes({ graph, nodeIds }: { graph: FlowGraph; nodeIds: readonly string[] }): FlowClipboard | null {
  const chosen = new Set(nodeIds);
  const nodes: FlowClipboardNode[] = graph.nodes
    .filter((node) => chosen.has(node.id))
    .map((node) => ({
      id: node.id,
      kind: node.kind,
      position: node.position,
      data: node.data,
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
