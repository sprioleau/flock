import type { FlowPatch } from "./actions";
import { routerInputPortId, routerOutputPortId, topologicalOrder } from "./graph";
import { FLOW_NODE_SPECS, LEGACY_ROUTER_PORT_ID, type FlowEdge, type FlowGraph, type FlowNode } from "./model";

/*
  Flows made before Text and Prompt split (and Image and Generate image)
  stored one kind that changed role with its wiring: a Text node with
  inputs generated copy, an Image node with inputs generated a picture.
  Read them as the node they behaved like, so old flows open and run
  unchanged. Ports keep their ids across the split, so every wire still
  fits. Writing the node back stores the new kind.
*/
export function normalizeLegacyNodeKinds(graph: FlowGraph): FlowGraph {
  const targetIds = new Set(graph.edges.map((edge) => edge.target));
  return {
    nodes: graph.nodes.map((node): FlowNode => {
      if (!targetIds.has(node.id)) {
        return node;
      }
      if (node.kind === "text") {
        return {
          id: node.id,
          kind: "prompt",
          position: node.position,
          data: { instruction: node.data.text },
          ...(node.size === undefined ? {} : { size: node.size }),
          ...(node.output === undefined ? {} : { output: node.output }),
        };
      }
      if (node.kind === "image") {
        return {
          id: node.id,
          kind: "generate",
          position: node.position,
          data: {},
          ...(node.size === undefined ? {} : { size: node.size }),
          ...(node.output === undefined ? {} : { output: node.output }),
        };
      }
      return node;
    }),
    edges: graph.edges,
  };
}

/*
  Everything an old flow needs to open in today's shape: the node kinds
  above, then Routers moved onto rows (see migrateLegacyRouters).
*/
export function normalizeLegacyFlowGraph(graph: FlowGraph): FlowGraph {
  return migrateLegacyRouters(normalizeLegacyNodeKinds(graph)).graph;
}

/*
  The same, with the writes that store the migrated Routers, for a surface
  about to change the flow. Kind changes need no write; they are stored the
  next time the node is.
*/
export function normalizeLegacyFlowGraphForWrite(graph: FlowGraph): { graph: FlowGraph; patch: FlowPatch } {
  return migrateLegacyRouters(normalizeLegacyNodeKinds(graph));
}

/*
  Routers used to gather many wires into one "items" input and send one
  list out of one "items" output. Today each wire gets its own row and
  comes back out on its own output. An old Router becomes:
  - one row per old wire in, in its saved order (data.order, then the rest
    in the order they were made); each wire keeps its id and moves to
    "in-n"
  - each old wire out of the list becomes one wire per row to the same
    input when that input takes several wires, or a wire from the first
    row when it takes one. The first keeps the old id; the others add
    "-2", "-3" and so on, so loading the same flow twice gives the same ids.
  - data.order is dropped
  Routers are done upstream first, so a Router fed by another old Router
  sees that Router's new wires in place of the old list. Returns the new
  graph and the patch that stores it; a flow with no old Routers comes
  back unchanged with an empty patch.
*/
export function migrateLegacyRouters(graph: FlowGraph): { graph: FlowGraph; patch: FlowPatch } {
  const emptyPatch: FlowPatch = { upsertNodes: [], removeNodeIds: [], upsertEdges: [], removeEdgeIds: [] };
  const legacyRouterIds = new Set(
    graph.nodes
      .filter(
        (node) =>
          node.kind === "router" &&
          (node.data.order !== undefined ||
            graph.edges.some(
              (edge) =>
                (edge.target === node.id && edge.targetHandle === LEGACY_ROUTER_PORT_ID) ||
                (edge.source === node.id && edge.sourceHandle === LEGACY_ROUTER_PORT_ID),
            )),
      )
      .map((node) => node.id),
  );
  if (legacyRouterIds.size === 0) {
    return { graph, patch: emptyPatch };
  }
  let order: string[];
  try {
    order = topologicalOrder(graph);
  } catch {
    order = graph.nodes.map((node) => node.id);
  }
  let edges: FlowEdge[] = [...graph.edges];
  const usedIds = new Set(edges.map((edge) => edge.id));
  /*
    Old wire id to the wires that replaced it, for Routers whose saved
    order names a wire that was split.
  */
  const replacedBy = new Map<string, string[]>();
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));

  for (const routerId of order.filter((id) => legacyRouterIds.has(id))) {
    const router = nodesById.get(routerId);
    const savedOrder = router?.kind === "router" ? (router.data.order ?? []) : [];
    const expandedOrder = savedOrder.flatMap((edgeId) => replacedBy.get(edgeId) ?? [edgeId]);
    const incoming = edges.filter((edge) => edge.target === routerId && edge.targetHandle === LEGACY_ROUTER_PORT_ID);
    const placed = expandedOrder
      .map((edgeId) => incoming.find((edge) => edge.id === edgeId))
      .filter((edge) => edge !== undefined);
    const rows = [...placed, ...incoming.filter((edge) => !expandedOrder.includes(edge.id))];
    const rowById = new Map(rows.map((edge, index) => [edge.id, index + 1]));
    edges = edges.map((edge) => {
      const row = rowById.get(edge.id);
      return row === undefined ? edge : { ...edge, targetHandle: routerInputPortId(row) };
    });

    edges = edges.flatMap((edge) => {
      if (edge.source !== routerId || edge.sourceHandle !== LEGACY_ROUTER_PORT_ID) {
        return [edge];
      }
      if (rows.length === 0) {
        return [{ ...edge, sourceHandle: routerOutputPortId(1) }];
      }
      const target = nodesById.get(edge.target);
      const takesMany =
        target !== undefined &&
        (target.kind === "router" ||
          FLOW_NODE_SPECS[target.kind].inputs.find((port) => port.id === edge.targetHandle)?.isMulti === true);
      const count = takesMany ? rows.length : 1;
      const split = Array.from({ length: count }, (_unused, index): FlowEdge => {
        const row = rows[index] as FlowEdge;
        let id = edge.id;
        if (index > 0) {
          id = `${edge.id}-${index + 1}`;
          while (usedIds.has(id)) {
            id = `${id}-${index + 1}`;
          }
          usedIds.add(id);
        }
        return { ...edge, id, sourceHandle: routerOutputPortId(index + 1), portType: row.portType };
      });
      replacedBy.set(
        edge.id,
        split.map((splitEdge) => splitEdge.id),
      );
      return split;
    });
  }

  const upsertNodes: FlowNode[] = [];
  const nodes = graph.nodes.map((node): FlowNode => {
    if (node.kind !== "router" || node.data.order === undefined) {
      return node;
    }
    const migrated: FlowNode = { ...node, data: {} };
    upsertNodes.push(migrated);
    return migrated;
  });
  const before = new Map(graph.edges.map((edge) => [edge.id, JSON.stringify(edge)]));
  const upsertEdges = edges.filter((edge) => before.get(edge.id) !== JSON.stringify(edge));
  return { graph: { nodes, edges }, patch: { ...emptyPatch, upsertNodes, upsertEdges } };
}
