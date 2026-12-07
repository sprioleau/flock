import { describe, expect, it } from "vitest";
import { FLOW_GRID_SIZE, layoutFlowGraph } from "./layout";
import type { FlowEdge, FlowGraph, FlowNode } from "./model";

function node(id: string, y = 0): FlowNode {
  return { id, kind: "text", position: { x: 500, y }, data: { text: id } };
}

function edge(source: string, target: string): FlowEdge {
  return { id: `${source}-${target}`, source, sourceHandle: "text", target, targetHandle: "text", portType: "text" };
}

/*
  brief ─┬─ headline ── subject
  brand ─┘      └────── hero ── pose
                     lateNote ──┘
*/
const graph: FlowGraph = {
  nodes: [node("pose", 0), node("hero", 900), node("subject", 40), node("headline", 300), node("brand", 50), node("brief", 700), node("lateNote", 10)],
  edges: [
    edge("brief", "headline"),
    edge("brand", "headline"),
    edge("headline", "subject"),
    edge("headline", "hero"),
    edge("hero", "pose"),
    edge("lateNote", "pose"),
  ],
};
const size = { width: 300, height: 180 };
const sizes = Object.fromEntries(graph.nodes.map((item) => [item.id, size]));

describe("layoutFlowGraph", () => {
  const positions = layoutFlowGraph({ graph, sizes });

  it("puts every node to the right of the nodes that feed it", () => {
    for (const { source, target } of graph.edges) {
      expect(positions[target]!.x).toBeGreaterThan(positions[source]!.x);
    }
  });

  it("keeps only inputs in the first column", () => {
    const firstColumnX = Math.min(...Object.values(positions).map((position) => position.x));
    const firstColumn = Object.keys(positions).filter((id) => positions[id]!.x === firstColumnX);
    expect(firstColumn.sort()).toEqual(["brand", "brief"]);
  });

  it("places an input used late right next to the step that reads it", () => {
    expect(positions.lateNote!.x).toBe(positions.hero!.x);
  });

  it("never stacks two nodes on top of each other", () => {
    const ids = Object.keys(positions);
    for (const a of ids) {
      for (const b of ids) {
        if (a >= b || positions[a]!.x !== positions[b]!.x) {
          continue;
        }
        expect(Math.abs(positions[a]!.y - positions[b]!.y)).toBeGreaterThanOrEqual(size.height);
      }
    }
  });

  it("lands every node on the grid and gives the same answer every time", () => {
    for (const position of Object.values(positions)) {
      expect(position.x % FLOW_GRID_SIZE).toBe(0);
      expect(position.y % FLOW_GRID_SIZE).toBe(0);
    }
    expect(layoutFlowGraph({ graph, sizes })).toEqual(positions);
  });
});
