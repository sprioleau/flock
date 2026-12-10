import { describe, expect, it } from "vitest";
import { applyFlowPatch, dispatchFlowAction } from "./actions";
import {
  getEdgeItems,
  getNodeOutputItems,
  getNodePorts,
  getRouterSlots,
  planRun,
  planRunAll,
  validateConnection,
} from "./graph";
import { migrateLegacyRouters, normalizeLegacyFlowGraph } from "./legacy";
import type { FlowGraph, FlowNode } from "./model";
import { estimateEdgeItemCount, estimateItemCount, estimatePlanCost, estimateWireCount, getWireMode, resolveNodeRuns } from "./runs";
import { brandNode, edge, generateNode, imageNode, outputNode, promptNode, routerNode, textNode } from "./test-helpers";

function connect(graph: FlowGraph, connection: { source: string; sourceHandle: string; target: string; targetHandle: string; id?: string }) {
  const result = dispatchFlowAction({ graph, name: "connect", input: connection, caller: { kind: "human" } });
  if (!result.isOk) {
    throw new Error(result.message);
  }
  return result.graph;
}

function portIds({ graph, nodeId, direction }: { graph: FlowGraph; nodeId: string; direction: "input" | "output" }): string[] {
  const node = graph.nodes.find((candidate) => candidate.id === nodeId) as FlowNode;
  return getNodePorts({ graph, node, direction }).map((port) => port.id);
}

describe("Router slots", () => {
  it("always offers one empty input and grows as wires are added", () => {
    let graph: FlowGraph = {
      nodes: [imageNode({ id: "photo", url: "photo.png" }), textNode({ id: "copy", text: "Hi" }), routerNode({ id: "r" })],
      edges: [],
    };
    expect(portIds({ graph: graph, nodeId: "r", direction: "input" })).toEqual(["in-1"]);
    expect(portIds({ graph: graph, nodeId: "r", direction: "output" })).toEqual([]);

    graph = connect(graph, { source: "photo", sourceHandle: "image", target: "r", targetHandle: "in-1" });
    expect(portIds({ graph: graph, nodeId: "r", direction: "input" })).toEqual(["in-1", "in-2"]);
    expect(portIds({ graph: graph, nodeId: "r", direction: "output" })).toEqual(["out-1"]);

    graph = connect(graph, { source: "copy", sourceHandle: "text", target: "r", targetHandle: "in-2" });
    expect(portIds({ graph: graph, nodeId: "r", direction: "input" })).toEqual(["in-1", "in-2", "in-3"]);
    expect(portIds({ graph: graph, nodeId: "r", direction: "output" })).toEqual(["out-1", "out-2"]);
    const router = graph.nodes[2] as FlowNode;
    expect(getNodePorts({ graph, node: router, direction: "output" }).map((port) => port.type)).toEqual(["image", "text"]);
  });

  it("puts a wire aimed at the old items port on the next free row", () => {
    const graph: FlowGraph = {
      nodes: [imageNode({ id: "a", url: "a" }), routerNode({ id: "r" })],
      edges: [edge({ source: "a", target: "r", type: "image", targetHandle: "in-1" })],
    };
    const after = connect(graph, { source: "a", sourceHandle: "image", target: "r", targetHandle: "items", id: "again" });
    expect(after.edges.find((candidate) => candidate.id === "again")?.targetHandle).toBe("in-2");
  });

  it("takes one wire per input", () => {
    const graph: FlowGraph = {
      nodes: [imageNode({ id: "a", url: "a" }), imageNode({ id: "b", url: "b" }), routerNode({ id: "r" })],
      edges: [edge({ source: "a", target: "r", type: "image", targetHandle: "in-1" })],
    };
    expect(
      validateConnection({ graph, connection: { source: "b", sourceHandle: "image", target: "r", targetHandle: "in-1" } }),
    ).toMatchObject({ isValid: false, reason: "input_occupied" });
  });

  it("accepts any type, a brand included", () => {
    const graph: FlowGraph = { nodes: [brandNode, routerNode({ id: "r" })], edges: [] };
    expect(
      validateConnection({ graph, connection: { source: "brand", sourceHandle: "brand", target: "r", targetHandle: "in-1" } }),
    ).toEqual({ isValid: true, portType: "brand" });
  });

  it("closes the gap when a wire is removed but keeps lower outputs wired", () => {
    const graph: FlowGraph = {
      nodes: [
        imageNode({ id: "a", url: "a.png" }),
        textNode({ id: "b", text: "Hello" }),
        routerNode({ id: "r" }),
        promptNode({ id: "p" }),
      ],
      edges: [
        edge({ id: "a-r", source: "a", target: "r", type: "image", targetHandle: "in-1" }),
        edge({ id: "b-r", source: "b", target: "r", targetHandle: "in-2" }),
        edge({ id: "r-p", source: "r", target: "p", sourceHandle: "out-2", targetHandle: "text" }),
      ],
    };
    const result = dispatchFlowAction({ graph, name: "disconnect", input: { ids: ["a-r"] }, caller: { kind: "human" } });
    expect(result.isOk).toBe(true);
    const after = result.isOk ? result.graph : graph;
    expect(portIds({ graph: after, nodeId: "r", direction: "input" })).toEqual(["in-2", "in-3"]);
    expect(portIds({ graph: after, nodeId: "r", direction: "output" })).toEqual(["out-2"]);
    expect(getEdgeItems({ graph: after, edge: after.edges.find((candidate) => candidate.id === "r-p") as never })).toEqual([
      { value: "Hello" },
    ]);
  });

  it("keeps an output whose input was unwired, waiting for a wire of the same type", () => {
    const graph: FlowGraph = {
      nodes: [imageNode({ id: "a", url: "a.png" }), textNode({ id: "t", text: "Hi" }), routerNode({ id: "r" }), generateNode({ id: "g" })],
      edges: [edge({ source: "r", target: "g", type: "image", sourceHandle: "out-1", targetHandle: "image" })],
    };
    const slots = getRouterSlots({ graph, nodeId: "r" });
    expect(slots.map((slot) => [slot.inputPortId, slot.type])).toEqual([
      ["in-1", "image"],
      ["in-2", null],
    ]);
    expect(
      validateConnection({ graph, connection: { source: "t", sourceHandle: "text", target: "r", targetHandle: "in-1" } }),
    ).toMatchObject({ isValid: false, reason: "type_mismatch" });
    expect(
      validateConnection({ graph, connection: { source: "a", sourceHandle: "image", target: "r", targetHandle: "in-1" } }),
    ).toEqual({ isValid: true, portType: "image" });
  });
});

describe("Router pass-through", () => {
  const graph: FlowGraph = {
    nodes: [
      imageNode({ id: "i1", url: "one.png" }),
      textNode({ id: "t1", text: "First" }),
      imageNode({ id: "i2", url: "two.png" }),
      promptNode({ id: "list", output: ["A", "B", "C"], listCount: 3 }),
      routerNode({ id: "r" }),
    ],
    edges: [
      edge({ id: "e1", source: "i1", target: "r", type: "image", targetHandle: "in-1" }),
      edge({ id: "e2", source: "t1", target: "r", targetHandle: "in-2" }),
      edge({ id: "e3", source: "i2", target: "r", type: "image", targetHandle: "in-3" }),
      edge({ id: "e4", source: "list", target: "r", targetHandle: "in-4" }),
    ],
  };

  it("sends each wire out on its own output in the same order and type", () => {
    const router = graph.nodes[4] as FlowNode;
    const outputs = getNodePorts({ graph, node: router, direction: "output" });
    expect(outputs.map((port) => [port.id, port.type])).toEqual([
      ["out-1", "image"],
      ["out-2", "text"],
      ["out-3", "image"],
      ["out-4", "text"],
    ]);
    const items = outputs.map((port) =>
      getEdgeItems({ graph, edge: { id: "x", source: "r", sourceHandle: port.id, target: "z", targetHandle: "text", portType: port.type } }),
    );
    expect(items).toEqual([[{ value: "one.png" }], [{ value: "First" }], [{ value: "two.png" }], [{ value: "A" }, { value: "B" }, { value: "C" }]]);
    expect(getNodeOutputItems({ graph, node: router })?.length).toBe(6);
  });

  it("types each output by its matching input", () => {
    const withTargets: FlowGraph = { ...graph, nodes: [...graph.nodes, generateNode({ id: "g" })] };
    expect(
      validateConnection({ graph: withTargets, connection: { source: "r", sourceHandle: "out-1", target: "g", targetHandle: "image" } }),
    ).toEqual({ isValid: true, portType: "image" });
    expect(
      validateConnection({ graph: withTargets, connection: { source: "r", sourceHandle: "out-2", target: "g", targetHandle: "text" } }),
    ).toEqual({ isValid: true, portType: "text" });
    expect(
      validateConnection({ graph: withTargets, connection: { source: "r", sourceHandle: "out-2", target: "g", targetHandle: "image" } }),
    ).toMatchObject({ isValid: false, reason: "type_mismatch" });
    expect(
      validateConnection({ graph: withTargets, connection: { source: "r", sourceHandle: "out-9", target: "g", targetHandle: "image" } }),
    ).toMatchObject({ isValid: false, reason: "unknown_port" });
  });

  it("keeps a list a list: counts and runs match a direct wire", () => {
    const direct: FlowGraph = {
      nodes: [promptNode({ id: "list", output: ["A", "B", "C"], listCount: 3 }), promptNode({ id: "p", instruction: "Shorten" })],
      edges: [edge({ id: "d", source: "list", target: "p" })],
    };
    const routed: FlowGraph = {
      nodes: [...graph.nodes, promptNode({ id: "p", instruction: "Shorten" })],
      edges: [...graph.edges, edge({ id: "d", source: "r", target: "p", sourceHandle: "out-4", targetHandle: "text" })],
    };
    const routedEdge = routed.edges.at(-1) as FlowGraph["edges"][number];
    expect(estimateEdgeItemCount({ graph: routed, edge: routedEdge })).toBe(3);
    expect(estimateWireCount({ graph: routed, edge: routedEdge })).toBe(3);
    expect(getWireMode({ graph: routed, node: routed.nodes.at(-1) as FlowNode, edge: routedEdge })).toBe("each");
    expect(resolveNodeRuns({ graph: routed, nodeId: "p" })).toEqual(resolveNodeRuns({ graph: direct, nodeId: "p" }));
    expect(estimatePlanCost({ graph: routed, plan: ["p"] })).toEqual(estimatePlanCost({ graph: direct, plan: ["p"] }));
    expect(estimateItemCount({ graph: routed, nodeId: "p" })).toBe(3);
  });

  it("passes through two Routers in a row", () => {
    const chained: FlowGraph = {
      nodes: [
        promptNode({ id: "list", output: ["A", "B"], listCount: 2 }),
        imageNode({ id: "pic", url: "pic.png" }),
        routerNode({ id: "r1" }),
        routerNode({ id: "r2" }),
        generateNode({ id: "g" }),
      ],
      edges: [
        edge({ id: "a", source: "pic", target: "r1", type: "image", targetHandle: "in-1" }),
        edge({ id: "b", source: "list", target: "r1", targetHandle: "in-2" }),
        edge({ id: "c", source: "r1", target: "r2", sourceHandle: "out-2", targetHandle: "in-1" }),
        edge({ id: "d", source: "r1", target: "r2", type: "image", sourceHandle: "out-1", targetHandle: "in-2" }),
        edge({ id: "e", source: "r2", target: "g", sourceHandle: "out-1", targetHandle: "text" }),
        edge({ id: "f", source: "r2", target: "g", type: "image", sourceHandle: "out-2", targetHandle: "image" }),
      ],
    };
    const r2 = chained.nodes[3] as FlowNode;
    expect(getNodePorts({ graph: chained, node: r2, direction: "output" }).map((port) => port.type)).toEqual(["text", "image"]);
    expect(estimateEdgeItemCount({ graph: chained, edge: chained.edges[4] as never })).toBe(2);
    expect(estimateItemCount({ graph: chained, nodeId: "g" })).toBe(2);
    const runs = resolveNodeRuns({ graph: chained, nodeId: "g" });
    expect(runs.isReady && runs.runs.map((run) => [run.texts, run.imageUrls])).toEqual([
      [["A"], ["pic.png"]],
      [["B"], ["pic.png"]],
    ]);
  });

  it("plans only the steps that feed the output in use", () => {
    const routed: FlowGraph = {
      nodes: [
        promptNode({ id: "used", instruction: "One" }),
        promptNode({ id: "unused", instruction: "Two" }),
        routerNode({ id: "r" }),
        promptNode({ id: "final", instruction: "Combine" }),
      ],
      edges: [
        edge({ source: "used", target: "r", targetHandle: "in-1" }),
        edge({ source: "unused", target: "r", targetHandle: "in-2" }),
        edge({ source: "r", target: "final", sourceHandle: "out-1", targetHandle: "text" }),
      ],
    };
    expect(planRun({ graph: routed, nodeId: "final" })).toEqual(["used", "final"]);
    expect(planRun({ graph: routed, nodeId: "r" })).toEqual(["used", "unused"]);
    expect(planRunAll(routed)).toEqual(["used", "unused", "final"]);
  });

  it("feeds an Output through a Router", () => {
    const withOutput: FlowGraph = {
      nodes: [...graph.nodes, outputNode({ id: "o" })],
      edges: [...graph.edges, edge({ source: "r", target: "o", type: "image", sourceHandle: "out-3", targetHandle: "items" })],
    };
    const output = withOutput.nodes.at(-1) as FlowNode;
    expect(getNodeOutputItems({ graph: withOutput, node: output })).toEqual([{ value: "two.png" }]);
    expect(estimateItemCount({ graph: withOutput, nodeId: "o" })).toBe(1);
  });
});

describe("migrateLegacyRouters", () => {
  const legacy: FlowGraph = {
    nodes: [
      imageNode({ id: "front", url: "front.png" }),
      imageNode({ id: "side", url: "side.png" }),
      imageNode({ id: "back", url: "back.png" }),
      routerNode({ id: "r", order: ["side-r", "front-r"] }),
      textNode({ id: "brief", text: "A chair in a sunny room" }),
      generateNode({ id: "g" }),
      { id: "resize", kind: "resize", position: { x: 0, y: 0 }, data: {} },
    ],
    edges: [
      edge({ source: "front", target: "r", type: "image", targetHandle: "items" }),
      edge({ source: "side", target: "r", type: "image", targetHandle: "items" }),
      edge({ source: "back", target: "r", type: "image", targetHandle: "items" }),
      edge({ source: "r", target: "g", type: "image", sourceHandle: "items" }),
      edge({ source: "r", target: "resize", type: "image", sourceHandle: "items" }),
      edge({ source: "brief", target: "g" }),
    ],
  };

  it("gives each old wire its own slot in the saved order", () => {
    const { graph } = migrateLegacyRouters(legacy);
    const slots = getRouterSlots({ graph, nodeId: "r" });
    expect(slots.map((slot) => [slot.inputPortId, slot.inputEdge?.source ?? null])).toEqual([
      ["in-1", "side"],
      ["in-2", "front"],
      ["in-3", "back"],
      ["in-4", null],
    ]);
    expect(graph.nodes.find((node) => node.id === "r")?.data).toEqual({});
  });

  it("fans an old list wire out to every slot when the target takes many, else keeps the first", () => {
    const { graph } = migrateLegacyRouters(legacy);
    const intoGenerate = graph.edges.filter((candidate) => candidate.target === "g" && candidate.source === "r");
    expect(intoGenerate.map((candidate) => [candidate.sourceHandle, candidate.targetHandle])).toEqual([
      ["out-1", "image"],
      ["out-2", "image"],
      ["out-3", "image"],
    ]);
    expect(intoGenerate[0]?.id).toBe("r-g");
    const intoResize = graph.edges.filter((candidate) => candidate.target === "resize");
    expect(intoResize.map((candidate) => candidate.sourceHandle)).toEqual(["out-1"]);
    const runs = resolveNodeRuns({ graph, nodeId: "g" });
    expect(runs.isReady && runs.runs).toEqual([
      { texts: ["A chair in a sunny room"], imageUrls: ["side.png", "front.png", "back.png"], hasBrand: false, instruction: "", labels: [] },
    ]);
  });

  it("returns a patch that stores the same graph", () => {
    const { graph, patch } = migrateLegacyRouters(legacy);
    const stored = applyFlowPatch({ graph: legacy, patch });
    expect(new Set(stored.edges.map((candidate) => JSON.stringify(candidate)))).toEqual(
      new Set(graph.edges.map((candidate) => JSON.stringify(candidate))),
    );
    expect(migrateLegacyRouters(graph).patch).toEqual({ upsertNodes: [], removeNodeIds: [], upsertEdges: [], removeEdgeIds: [] });
  });

  it("migrates two old Routers in a row", () => {
    const chained: FlowGraph = {
      nodes: [
        textNode({ id: "a", text: "A" }),
        textNode({ id: "b", text: "B" }),
        routerNode({ id: "r1" }),
        routerNode({ id: "r2" }),
        promptNode({ id: "p", instruction: "Join" }),
      ],
      edges: [
        edge({ source: "a", target: "r1", targetHandle: "items" }),
        edge({ source: "b", target: "r1", targetHandle: "items" }),
        edge({ source: "r1", target: "r2", sourceHandle: "items", targetHandle: "items" }),
        edge({ source: "r2", target: "p", sourceHandle: "items" }),
      ],
    };
    const graph = normalizeLegacyFlowGraph(chained);
    expect(getRouterSlots({ graph, nodeId: "r2" }).map((slot) => slot.inputEdge?.sourceHandle ?? null)).toEqual(["out-1", "out-2", null]);
    const runs = resolveNodeRuns({ graph, nodeId: "p" });
    expect(runs.isReady && runs.runs[0]?.texts).toEqual(["A", "B"]);
  });
});
