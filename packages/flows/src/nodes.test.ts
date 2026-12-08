import { describe, expect, it } from "vitest";
import { dispatchFlowAction } from "./actions";
import { getNodeOutputItems, getNodePorts, planRunAll, validateConnection } from "./graph";
import type { FlowGraph } from "./model";
import { layoutFlowGraph } from "./layout";
import { estimatePlanCost, resolveNodeRuns } from "./runs";
import {
  brandNode,
  composeNode,
  edge,
  generateNode,
  imageNode,
  outputNode,
  promptNode,
  resizeNode,
  routerNode,
  textNode,
} from "./test-helpers";

describe("Resize and crop", () => {
  it("runs once per image on a list and costs nothing", () => {
    const graph: FlowGraph = {
      nodes: [
        imageNode({ id: "a", url: "a.png" }),
        imageNode({ id: "b", url: "b.png" }),
        imageNode({ id: "c", url: "c.png" }),
        routerNode({ id: "list" }),
        resizeNode({ id: "r" }),
      ],
      edges: [
        edge({ source: "a", target: "list", type: "image", sourceHandle: "image", targetHandle: "items" }),
        edge({ source: "b", target: "list", type: "image", sourceHandle: "image", targetHandle: "items" }),
        edge({ source: "c", target: "list", type: "image", sourceHandle: "image", targetHandle: "items" }),
        edge({ source: "list", target: "r", type: "image", sourceHandle: "items", targetHandle: "image" }),
      ],
    };
    const plan = resolveNodeRuns({ graph, nodeId: "r" });
    expect(plan.isReady && plan.runs.map((run) => run.imageUrls)).toEqual([["a.png"], ["b.png"], ["c.png"]]);
    expect(estimatePlanCost({ graph, plan: ["r"] })).toMatchObject({ totalRuns: 3, totalCredits: 0 });
  });

  it("has nothing to run until an image is wired in", () => {
    const graph: FlowGraph = { nodes: [resizeNode({ id: "r" })], edges: [] };
    expect(dispatchFlowAction({ graph, name: "runNode", input: { nodeId: "r" }, caller: { kind: "human" } })).toMatchObject({
      isOk: false,
    });
  });
});

describe("Compose", () => {
  it("pairs every image with every line of copy", () => {
    const graph: FlowGraph = {
      nodes: [
        generateNode({ id: "g", output: ["a.png", "b.png"] }),
        promptNode({ id: "p", output: ["Fresh roast", "Cold brew"] }),
        brandNode,
        composeNode({ id: "c" }),
      ],
      edges: [
        edge({ source: "g", target: "c", type: "image" }),
        edge({ source: "p", target: "c", type: "text" }),
        edge({ source: "brand", target: "c", type: "brand" }),
      ],
    };
    const plan = resolveNodeRuns({ graph, nodeId: "c" });
    expect(plan.isReady && plan.runs.map((run) => [run.imageUrls[0], run.texts[0], run.hasBrand])).toEqual([
      ["a.png", "Fresh roast", true],
      ["a.png", "Cold brew", true],
      ["b.png", "Fresh roast", true],
      ["b.png", "Cold brew", true],
    ]);
  });
});

describe("bypass", () => {
  const graph: FlowGraph = {
    nodes: [
      imageNode({ id: "i", url: "photo.png" }),
      resizeNode({ id: "r", output: ["old-crop.png"], isBypassed: true }),
      composeNode({ id: "c" }),
    ],
    edges: [
      edge({ source: "i", target: "r", type: "image" }),
      edge({ source: "r", target: "c", type: "image" }),
    ],
  };

  it("passes its input straight through instead of its last result", () => {
    const resize = graph.nodes[1];
    expect(resize && getNodeOutputItems({ graph, node: resize })).toEqual([{ value: "photo.png" }]);
  });

  it("is left out of Run all and costs nothing", () => {
    expect(planRunAll(graph)).toEqual(["c"]);
    expect(estimatePlanCost({ graph, plan: ["r"] }).totalRuns).toBe(0);
  });

  it("is refused for nodes that never run", () => {
    const sources: FlowGraph = { nodes: [textNode({ id: "t", text: "Hi" })], edges: [] };
    expect(
      dispatchFlowAction({ graph: sources, name: "setBypass", input: { id: "t", isBypassed: true }, caller: { kind: "human" } }),
    ).toMatchObject({ isOk: false });
  });

  it("turns back on, leaving no flag behind", () => {
    const result = dispatchFlowAction({ graph, name: "setBypass", input: { id: "r", isBypassed: false }, caller: { kind: "human" } });
    expect(result.isOk && result.patch.upsertNodes[0]).not.toHaveProperty("isBypassed");
  });
});

describe("rename", () => {
  const graph: FlowGraph = { nodes: [promptNode({ id: "p", instruction: "Write a subject line" })], edges: [] };

  it("keeps a trimmed name", () => {
    const result = dispatchFlowAction({ graph, name: "renameNode", input: { id: "p", title: "  Subject line  " }, caller: { kind: "human" } });
    expect(result.isOk && result.patch.upsertNodes[0]?.title).toBe("Subject line");
  });

  it("goes back to the kind's name when cleared", () => {
    const named: FlowGraph = { nodes: [{ ...(graph.nodes[0] as FlowGraph["nodes"][number]), title: "Subject" }], edges: [] };
    const result = dispatchFlowAction({ graph: named, name: "renameNode", input: { id: "p", title: " " }, caller: { kind: "human" } });
    expect(result.isOk && result.patch.upsertNodes[0]).not.toHaveProperty("title");
  });
});

describe("Output", () => {
  it("takes the type of what's wired into it", () => {
    const graph: FlowGraph = {
      nodes: [generateNode({ id: "g", output: ["a.png"] }), outputNode({ id: "o", name: "Hero" })],
      edges: [edge({ source: "g", target: "o", type: "image", targetHandle: "items" })],
    };
    const output = graph.nodes[1];
    expect(output && getNodePorts({ graph, node: output, direction: "input" })[0]?.type).toBe("image");
    expect(output && getNodeOutputItems({ graph, node: output })).toEqual([{ value: "a.png" }]);
  });

  it("refuses a brand", () => {
    const graph: FlowGraph = { nodes: [brandNode, outputNode({ id: "o" })], edges: [] };
    expect(
      validateConnection({ graph, connection: { source: "brand", sourceHandle: "brand", target: "o", targetHandle: "items" } }),
    ).toMatchObject({ isValid: false });
  });
});

describe("Clean up", () => {
  it("leaves Notes and Groups where they are", () => {
    const graph: FlowGraph = {
      nodes: [
        textNode({ id: "t", text: "Hi" }),
        { id: "n", kind: "note", position: { x: 900, y: 900 }, data: { text: "Read me" } },
        { id: "g", kind: "group", position: { x: -400, y: -400 }, data: { label: "Copy" } },
      ],
      edges: [],
    };
    const positions = layoutFlowGraph({ graph });
    expect(Object.keys(positions)).toEqual(["t"]);
  });
});
