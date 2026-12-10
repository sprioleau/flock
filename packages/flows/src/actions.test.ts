import { describe, expect, it } from "vitest";
import { dispatchFlowAction } from "./actions";
import type { FlowGraph, FlowNode } from "./model";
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

describe("groups", () => {
  function card({ id, x, y }: { id: string; x: number; y: number }): FlowNode {
    return { id, kind: "text", position: { x, y }, size: { width: 100, height: 100 }, data: { text: "" } };
  }

  function groupNode(id: string, memberIds?: string[]): FlowNode {
    return {
      id,
      kind: "group",
      position: { x: 0, y: 0 },
      size: { width: 600, height: 400 },
      data: { label: "Group", ...(memberIds === undefined ? {} : { memberIds }) },
    };
  }

  function nodeIn(graph: FlowGraph, id: string): FlowNode | undefined {
    return graph.nodes.find((node) => node.id === id);
  }

  it("lets a group grow far past a card's size", () => {
    const graph: FlowGraph = { nodes: [groupNode("g")], edges: [] };
    expect(
      dispatchFlowAction({ graph, name: "resizeNode", input: { id: "g", size: { width: 6000, height: 9000 } }, caller: human }),
    ).toMatchObject({ isOk: true });
    expect(
      dispatchFlowAction({ graph, name: "resizeNode", input: { id: "g", size: { width: 20_001, height: 400 } }, caller: human }),
    ).toMatchObject({ isOk: false, code: "invalid_input" });
    expect(
      dispatchFlowAction({ graph, name: "resizeNode", input: { id: "g", size: { width: 100, height: 400 } }, caller: human }),
    ).toMatchObject({ isOk: false, code: "invalid_input" });
  });

  it("groups nodes in a frame fitted around them", () => {
    const graph: FlowGraph = { nodes: [card({ id: "a", x: 0, y: 0 }), card({ id: "b", x: 200, y: 100 })], edges: [] };
    const result = dispatchFlowAction({
      graph,
      name: "groupNodes",
      input: { id: "g", nodeIds: ["a", "b"], label: "Copy" },
      caller: human,
    });
    expect(result.isOk && nodeIn(result.graph, "g")).toEqual({
      id: "g",
      kind: "group",
      position: { x: -40, y: -80 },
      size: { width: 380, height: 320 },
      data: { label: "Copy", memberIds: ["a", "b"] },
    });
  });

  it("uses a given frame, skips groups and missing ids and takes nodes from their old group", () => {
    const graph: FlowGraph = { nodes: [groupNode("old", ["a", "b"]), card({ id: "a", x: 0, y: 0 }), card({ id: "b", x: 200, y: 0 })], edges: [] };
    const frame = { position: { x: 10, y: 20 }, size: { width: 500, height: 500 } };
    const result = dispatchFlowAction({
      graph,
      name: "groupNodes",
      input: { id: "g", nodeIds: ["a", "old", "gone"], frame },
      caller: human,
    });
    expect(result.isOk).toBe(true);
    if (!result.isOk) {
      return;
    }
    expect(nodeIn(result.graph, "g")).toMatchObject({ ...frame, data: { label: "Group", memberIds: ["a"] } });
    expect(nodeIn(result.graph, "old")?.data).toEqual({ label: "Group", memberIds: ["b"] });
  });

  it("refuses to group nothing", () => {
    const graph: FlowGraph = { nodes: [groupNode("old")], edges: [] };
    expect(dispatchFlowAction({ graph, name: "groupNodes", input: { nodeIds: ["old", "gone"] }, caller: human })).toMatchObject({
      isOk: false,
      code: "refused",
    });
    expect(dispatchFlowAction({ graph, name: "groupNodes", input: { nodeIds: [] }, caller: human })).toMatchObject({
      isOk: false,
      code: "invalid_input",
    });
  });

  it("ungroups by removing the group and leaving its members where they are", () => {
    const graph: FlowGraph = { nodes: [groupNode("g", ["a"]), card({ id: "a", x: 50, y: 50 })], edges: [] };
    const result = dispatchFlowAction({ graph, name: "ungroup", input: { id: "g" }, caller: human });
    expect(result.isOk && result.graph.nodes).toEqual([card({ id: "a", x: 50, y: 50 })]);
    expect(dispatchFlowAction({ graph, name: "ungroup", input: { id: "a" }, caller: human })).toMatchObject({
      isOk: false,
      code: "refused",
    });
  });

  it("sets a group's frame and members in one change", () => {
    const graph: FlowGraph = {
      nodes: [groupNode("g", ["a"]), groupNode("other", ["b", "c"]), card({ id: "a", x: 0, y: 0 }), card({ id: "b", x: 0, y: 0 }), card({ id: "c", x: 0, y: 0 })],
      edges: [],
    };
    const result = dispatchFlowAction({
      graph,
      name: "setGroup",
      input: {
        id: "g",
        position: { x: -5, y: -5 },
        size: { width: 5000, height: 3000 },
        memberIds: ["a", "b", "other", "g", "gone", "a"],
      },
      caller: human,
    });
    expect(result.isOk).toBe(true);
    if (!result.isOk) {
      return;
    }
    expect(nodeIn(result.graph, "g")).toMatchObject({
      position: { x: -5, y: -5 },
      size: { width: 5000, height: 3000 },
      data: { label: "Group", memberIds: ["a", "b"] },
    });
    expect(nodeIn(result.graph, "other")?.data).toEqual({ label: "Group", memberIds: ["c"] });
    expect(result.patch.upsertNodes.map((node) => node.id).sort()).toEqual(["g", "other"]);
  });

  it("refuses to set a node that isn't a group", () => {
    const graph: FlowGraph = { nodes: [card({ id: "a", x: 0, y: 0 })], edges: [] };
    expect(dispatchFlowAction({ graph, name: "setGroup", input: { id: "a", memberIds: [] }, caller: human })).toMatchObject({
      isOk: false,
      code: "refused",
    });
  });

  it("takes deleted nodes out of their group and keeps members when a group is deleted", () => {
    const graph: FlowGraph = { nodes: [groupNode("g", ["a", "b"]), card({ id: "a", x: 0, y: 0 }), card({ id: "b", x: 0, y: 0 })], edges: [] };
    const removed = dispatchFlowAction({ graph, name: "removeNodes", input: { ids: ["a"] }, caller: human });
    expect(removed.isOk && nodeIn(removed.graph, "g")?.data).toEqual({ label: "Group", memberIds: ["b"] });
    const removedGroup = dispatchFlowAction({ graph, name: "removeNodes", input: { ids: ["g"] }, caller: human });
    expect(removedGroup.isOk && removedGroup.graph.nodes.map((node) => node.id)).toEqual(["a", "b"]);
    expect(removedGroup.isOk && removedGroup.patch.upsertNodes).toEqual([]);
  });

  it("accepts members as group data", () => {
    const graph: FlowGraph = { nodes: [groupNode("g"), card({ id: "a", x: 0, y: 0 })], edges: [] };
    const result = dispatchFlowAction({
      graph,
      name: "updateNodeData",
      input: { id: "g", data: { label: "Hero", memberIds: ["a", "gone"] } },
      caller: human,
    });
    expect(result.isOk && nodeIn(result.graph, "g")?.data).toEqual({ label: "Hero", memberIds: ["a"] });
  });
});
