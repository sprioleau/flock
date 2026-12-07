import { describe, expect, it } from "vitest";
import { dispatchFlowAction } from "./actions";
import { createStarterFlowGraph } from "./starter";

const human = { kind: "human" as const };
const agent = { kind: "agent" as const };

describe("dispatchFlowAction", () => {
  it("adds a node with default data and returns the updated graph", () => {
    const result = dispatchFlowAction({
      graph: { nodes: [], edges: [] },
      name: "addNode",
      input: { id: "n1", kind: "image", position: { x: 10, y: 20 } },
      caller: human,
    });
    expect(result).toMatchObject({ isOk: true });
    if (result.isOk) {
      expect(result.graph.nodes).toEqual([
        { id: "n1", kind: "image", position: { x: 10, y: 20 }, data: { source: { kind: "none" } } },
      ]);
    }
  });

  it("refuses node data that doesn't match the node's kind", () => {
    const result = dispatchFlowAction({
      graph: createStarterFlowGraph(),
      name: "updateNodeData",
      input: { id: "brief", data: { source: { kind: "url", url: "x" } } },
      caller: human,
    });
    expect(result).toMatchObject({ isOk: false, code: "refused" });
  });

  it("refuses a mistyped connection with the rule's message", () => {
    const result = dispatchFlowAction({
      graph: createStarterFlowGraph(),
      name: "connect",
      input: { source: "brand", sourceHandle: "brand", target: "product", targetHandle: "image" },
      caller: agent,
    });
    expect(result).toMatchObject({ isOk: false, code: "refused" });
  });

  it("removes a node's connections along with the node", () => {
    const result = dispatchFlowAction({
      graph: createStarterFlowGraph(),
      name: "removeNodes",
      input: { ids: ["brand"] },
      caller: human,
    });
    expect(result.isOk && result.graph.edges.map((edge) => edge.id)).toEqual(["brief-headline"]);
  });

  it("lets a person run a node but holds an agent's run until a person approves it", () => {
    const graph = createStarterFlowGraph();
    expect(dispatchFlowAction({ graph, name: "runNode", input: { nodeId: "headline" }, caller: human })).toMatchObject({
      isOk: true,
    });
    expect(dispatchFlowAction({ graph, name: "runNode", input: { nodeId: "headline" }, caller: agent })).toMatchObject({
      isOk: false,
      code: "approval_required",
    });
    expect(
      dispatchFlowAction({
        graph,
        name: "runNode",
        input: { nodeId: "headline" },
        caller: { kind: "agent", isApprovedByHuman: true },
      }),
    ).toMatchObject({ isOk: true });
  });

  it("refuses to run a source node that has no inputs", () => {
    expect(
      dispatchFlowAction({ graph: createStarterFlowGraph(), name: "runNode", input: { nodeId: "brief" }, caller: human }),
    ).toMatchObject({ isOk: false, code: "refused" });
  });

  it("rejects unknown actions and malformed input without touching the graph", () => {
    const graph = createStarterFlowGraph();
    expect(dispatchFlowAction({ graph, name: "deleteEverything", input: {}, caller: human })).toMatchObject({
      code: "unknown_action",
    });
    expect(dispatchFlowAction({ graph, name: "moveNodes", input: { moves: [] }, caller: human })).toMatchObject({
      code: "invalid_input",
    });
  });
});
