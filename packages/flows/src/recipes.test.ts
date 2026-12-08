import { describe, expect, it } from "vitest";
import { dispatchFlowAction } from "./actions";
import { planRunAll } from "./graph";
import type { FlowGraph } from "./model";
import { FLOW_RECIPES } from "./recipes";
import { estimatePlanCost } from "./runs";

/*
  Every recipe must be a flow the canvas itself could have built: each
  node passes addNode's checks and each wire passes connect's, in order.
*/
describe.each(FLOW_RECIPES)("$title", (recipe) => {
  const graph = recipe.createGraph();

  it("is made only of nodes and wires the actions accept", () => {
    let rebuilt: FlowGraph = { nodes: [], edges: [] };
    for (const node of graph.nodes) {
      const result = dispatchFlowAction({
        graph: rebuilt,
        name: "addNode",
        input: { id: node.id, kind: node.kind, position: node.position, data: node.data },
        caller: { kind: "human" },
      });
      expect(result, `node ${node.id}`).toMatchObject({ isOk: true });
      rebuilt = result.isOk ? result.graph : rebuilt;
    }
    for (const edge of graph.edges) {
      const result = dispatchFlowAction({ graph: rebuilt, name: "connect", input: edge, caller: { kind: "human" } });
      expect(result, `wire ${edge.id}`).toMatchObject({ isOk: true });
      rebuilt = result.isOk ? result.graph : rebuilt;
    }
  });

  it("runs end to end within the per-step limit", () => {
    const plan = planRunAll(graph);
    expect(plan.length).toBeGreaterThan(0);
    expect(estimatePlanCost({ graph, plan }).overLimitNodeIds).toEqual([]);
  });

  it("doesn't stack nodes on top of each other", () => {
    const positions = graph.nodes.map((node) => `${node.position.x},${node.position.y}`);
    expect(new Set(positions).size).toBe(positions.length);
  });

  it("keeps its instructions on the card, not on the canvas", () => {
    expect(graph.nodes.some((node) => node.kind === "note")).toBe(false);
    expect(recipe.howTo).toMatch(/Run flow/);
  });
});
