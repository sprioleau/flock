import { getIncomingEdges } from "./graph";
import type { FlowGraph, FlowPosition, FlowSize } from "./model";

/*
  Clean up: arrange a flow into columns that read left to right.

  1. Columns. A node sits one column right of the furthest node that feeds
     it, so every wire points right. Nodes with nothing wired in are inputs;
     an input sits just left of the first step that reads it, so an input
     used only late in the flow does not stretch a wire across the canvas.
     The first column therefore only ever holds inputs.
  2. Order. Within a column, nodes are sorted toward the average place of
     the nodes they connect to, a few sweeps each way, which untangles
     crossing wires. Ties keep the current top-to-bottom order, so a person's
     own arrangement survives where it does no harm.
  3. Rows. Each node is placed level with the middle of what it connects
     to, then pushed down just enough not to overlap its neighbor.

  Pure and deterministic: the same graph and sizes give the same layout,
  whether a person presses Clean up or an agent asks for it.

  Notes and Groups are left where the person put them: they annotate the
  flow rather than take part in it.
*/

export const FLOW_GRID_SIZE = 20;

const DEFAULT_NODE_SIZE: FlowSize = { width: 320, height: 200 };
const COLUMN_GAP = 120;
const ROW_GAP = 60;
const ORDER_SWEEPS = 4;

function snap(value: number): number {
  return Math.round(value / FLOW_GRID_SIZE) * FLOW_GRID_SIZE;
}

function assignColumns(graph: FlowGraph): Map<string, number> {
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const node of graph.nodes) {
    parents.set(
      node.id,
      getIncomingEdges({ graph, nodeId: node.id }).map((edge) => edge.source),
    );
    children.set(node.id, []);
  }
  for (const edge of graph.edges) {
    children.get(edge.source)?.push(edge.target);
  }

  const columns = new Map<string, number>();
  function columnOf(nodeId: string, trail: Set<string>): number {
    const known = columns.get(nodeId);
    if (known !== undefined) {
      return known;
    }
    if (trail.has(nodeId)) {
      return 0;
    }
    trail.add(nodeId);
    const nodeParents = parents.get(nodeId) ?? [];
    const column =
      nodeParents.length === 0 ? 0 : 1 + Math.max(...nodeParents.map((parentId) => columnOf(parentId, trail)));
    trail.delete(nodeId);
    columns.set(nodeId, column);
    return column;
  }
  for (const node of graph.nodes) {
    columnOf(node.id, new Set());
  }

  /*
    Pull each input right, next to the first step that reads it.
  */
  for (const node of graph.nodes) {
    const nodeChildren = children.get(node.id) ?? [];
    if ((parents.get(node.id) ?? []).length > 0 || nodeChildren.length === 0) {
      continue;
    }
    const firstReader = Math.min(...nodeChildren.map((childId) => columns.get(childId) ?? 1));
    columns.set(node.id, Math.max(0, firstReader - 1));
  }
  return columns;
}

export function layoutFlowGraph({
  graph: fullGraph,
  sizes = {},
}: {
  graph: FlowGraph;
  sizes?: Record<string, FlowSize>;
}): Record<string, FlowPosition> {
  const wiredNodes = fullGraph.nodes.filter((node) => node.kind !== "note" && node.kind !== "group");
  const graph: FlowGraph = { nodes: wiredNodes, edges: fullGraph.edges };
  if (graph.nodes.length === 0) {
    return {};
  }
  function sizeOf(nodeId: string): FlowSize {
    return sizes[nodeId] ?? graph.nodes.find((node) => node.id === nodeId)?.size ?? DEFAULT_NODE_SIZE;
  }
  const columns = assignColumns(graph);
  const columnCount = Math.max(...columns.values()) + 1;

  const neighbors = new Map<string, string[]>(graph.nodes.map((node) => [node.id, []]));
  for (const edge of graph.edges) {
    neighbors.get(edge.source)?.push(edge.target);
    neighbors.get(edge.target)?.push(edge.source);
  }

  /*
    Start from the current top-to-bottom order, then untangle.
  */
  const currentY = new Map(graph.nodes.map((node) => [node.id, node.position.y]));
  const byColumn: string[][] = Array.from({ length: columnCount }, () => []);
  for (const node of [...graph.nodes].sort((a, b) => a.position.y - b.position.y || a.id.localeCompare(b.id))) {
    byColumn[columns.get(node.id) ?? 0]?.push(node.id);
  }
  const rankOf = new Map<string, number>();
  function refreshRanks() {
    for (const columnIds of byColumn) {
      columnIds.forEach((nodeId, index) => rankOf.set(nodeId, (index + 0.5) / columnIds.length));
    }
  }
  refreshRanks();
  for (let sweep = 0; sweep < ORDER_SWEEPS; sweep += 1) {
    const columnIndexes = [...byColumn.keys()];
    for (const columnIndex of sweep % 2 === 0 ? columnIndexes : columnIndexes.reverse()) {
      const columnIds = byColumn[columnIndex] as string[];
      const barycenter = new Map(
        columnIds.map((nodeId) => {
          const linked = (neighbors.get(nodeId) ?? []).map((otherId) => rankOf.get(otherId) ?? 0);
          const average = linked.length === 0 ? (rankOf.get(nodeId) ?? 0) : linked.reduce((a, b) => a + b, 0) / linked.length;
          return [nodeId, average];
        }),
      );
      columnIds.sort(
        (a, b) =>
          (barycenter.get(a) ?? 0) - (barycenter.get(b) ?? 0) ||
          (currentY.get(a) ?? 0) - (currentY.get(b) ?? 0) ||
          a.localeCompare(b),
      );
      refreshRanks();
    }
  }

  /*
    Column x positions from the widest node in each column.
  */
  const columnX: number[] = [];
  let nextX = 0;
  for (const columnIds of byColumn) {
    columnX.push(nextX);
    const width = Math.max(0, ...columnIds.map((nodeId) => sizeOf(nodeId).width));
    nextX += width + COLUMN_GAP;
  }

  /*
    Rows: level each node with what it connects to, never overlapping.
  */
  const centerY = new Map<string, number>();
  function placeColumn(columnIds: string[], desiredCenter: (nodeId: string) => number | undefined) {
    let previousBottom = -Infinity;
    for (const nodeId of columnIds) {
      const height = sizeOf(nodeId).height;
      const desired = desiredCenter(nodeId);
      const top = Math.max(desired === undefined ? previousBottom + ROW_GAP : desired - height / 2, previousBottom + ROW_GAP);
      const placedTop = Number.isFinite(top) ? top : 0;
      centerY.set(nodeId, placedTop + height / 2);
      previousBottom = placedTop + height;
    }
  }
  function averageCenter(nodeIds: string[]): number | undefined {
    const placed = nodeIds.map((nodeId) => centerY.get(nodeId)).filter((value) => value !== undefined);
    return placed.length === 0 ? undefined : placed.reduce((a, b) => a + b, 0) / placed.length;
  }
  for (const columnIds of byColumn) {
    placeColumn(columnIds, (nodeId) =>
      averageCenter(
        getIncomingEdges({ graph, nodeId })
          .map((edge) => edge.source)
          .filter((sourceId) => (columns.get(sourceId) ?? 0) < (columns.get(nodeId) ?? 0)),
      ),
    );
  }
  /*
    Second pass right to left: inputs and early steps line up with the
    steps they feed.
  */
  for (let columnIndex = columnCount - 2; columnIndex >= 0; columnIndex -= 1) {
    const columnIds = byColumn[columnIndex] as string[];
    placeColumn(columnIds, (nodeId) =>
      averageCenter(
        graph.edges
          .filter((edge) => edge.source === nodeId)
          .map((edge) => edge.target)
          .filter((targetId) => (columns.get(targetId) ?? 0) > columnIndex),
      ),
    );
  }

  /*
    Keep the layout where the flow already was, on the grid.
  */
  const originX = Math.min(...graph.nodes.map((node) => node.position.x));
  const originY = Math.min(...graph.nodes.map((node) => node.position.y));
  const minTop = Math.min(...graph.nodes.map((node) => (centerY.get(node.id) ?? 0) - sizeOf(node.id).height / 2));
  const positions: Record<string, FlowPosition> = {};
  for (const node of graph.nodes) {
    const column = columns.get(node.id) ?? 0;
    const top = (centerY.get(node.id) ?? 0) - sizeOf(node.id).height / 2;
    positions[node.id] = {
      x: snap(originX + (columnX[column] ?? 0)),
      y: snap(originY + top - minTop),
    };
  }
  return positions;
}
