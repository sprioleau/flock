import { describe, expect, it } from "vitest";
import { dispatchFlowAction } from "./actions";
import { getNodeOutputItems } from "./graph";
import type { FlowGraph } from "./model";
import { describeRunCost, estimateItemCount, estimatePlanCost, resolveNodeRuns } from "./runs";
import { composeNode, edge, generateNode, imageNode, promptNode, routerNode, textNode } from "./test-helpers";

describe("variables", () => {
  it("makes one version of a Text node per value, labelled with the value", () => {
    const graph: FlowGraph = {
      nodes: [textNode({ id: "t", text: "A latte on a {setting} table", variables: { setting: ["café", "beach", "snow"] } })],
      edges: [],
    };
    expect(getNodeOutputItems({ graph, node: graph.nodes[0] })).toEqual([
      { value: "A latte on a café table", label: "café" },
      { value: "A latte on a beach table", label: "beach" },
      { value: "A latte on a snow table", label: "snow" },
    ]);
  });

  it("runs a Prompt once per value with the value filled into its instruction", () => {
    const graph: FlowGraph = {
      nodes: [promptNode({ id: "p", instruction: "A subject line for {season}", variables: { season: ["spring", "fall"] } })],
      edges: [],
    };
    const result = resolveNodeRuns({ graph, nodeId: "p" });
    expect(result.isReady && result.runs.map((run) => [run.instruction, run.labels])).toEqual([
      ["A subject line for spring", ["spring"]],
      ["A subject line for fall", ["fall"]],
    ]);
  });
});

describe("lists", () => {
  const scenes = promptNode({ id: "scenes", instruction: "Write 5 scene ideas", listCount: 5, output: ["Rooftop", "Library", "Market", "Train", "Garden"] });

  it("runs Generate image once per item on its Prompt input", () => {
    const graph: FlowGraph = { nodes: [scenes, generateNode({ id: "img" })], edges: [edge({ source: "scenes", target: "img" })] };
    const result = resolveNodeRuns({ graph, nodeId: "img" });
    expect(result.isReady && result.runs.map((run) => run.texts)).toEqual([["Rooftop"], ["Library"], ["Market"], ["Train"], ["Garden"]]);
    expect(estimateItemCount({ graph, nodeId: "img" })).toBe(5);
  });

  it("names each run by the start of the copy that made it", () => {
    const graph: FlowGraph = {
      nodes: [promptNode({ id: "ideas", instruction: "Ideas", listCount: 2, output: ["A rooftop garden at golden hour with friends", "Library"] }), generateNode({ id: "img" })],
      edges: [edge({ source: "ideas", target: "img" })],
    };
    const result = resolveNodeRuns({ graph, nodeId: "img" });
    expect(result.isReady && result.runs.map((run) => run.labels)).toEqual([["A rooftop garden at golden…"], ["Library"]]);
  });

  it("skips items switched off on the receiving node", () => {
    const graph: FlowGraph = {
      nodes: [scenes, generateNode({ id: "img", wires: { "scenes-img": { off: [1, 3] } } })],
      edges: [edge({ source: "scenes", target: "img" })],
    };
    const result = resolveNodeRuns({ graph, nodeId: "img" });
    expect(result.isReady && result.runs.map((run) => run.texts[0])).toEqual(["Rooftop", "Market", "Garden"]);
    expect(estimateItemCount({ graph, nodeId: "img" })).toBe(3);
  });

  it("refuses to run with every item switched off", () => {
    const graph: FlowGraph = {
      nodes: [scenes, generateNode({ id: "img", wires: { "scenes-img": { off: [0, 1, 2, 3, 4] } } })],
      edges: [edge({ source: "scenes", target: "img" })],
    };
    expect(resolveNodeRuns({ graph, nodeId: "img" })).toMatchObject({ isReady: false, reason: "nothing_selected" });
  });

  it("hands images passed through a Router to one run as references", () => {
    const graph: FlowGraph = {
      nodes: [
        imageNode({ id: "front", url: "front.png" }),
        imageNode({ id: "side", url: "side.png" }),
        routerNode({ id: "r" }),
        textNode({ id: "brief", text: "The same chair in a sunny room" }),
        generateNode({ id: "img" }),
      ],
      edges: [
        edge({ source: "front", target: "r", type: "image", targetHandle: "in-1" }),
        edge({ source: "side", target: "r", type: "image", targetHandle: "in-2" }),
        edge({ id: "r-img-1", source: "r", target: "img", type: "image", sourceHandle: "out-1" }),
        edge({ id: "r-img-2", source: "r", target: "img", type: "image", sourceHandle: "out-2" }),
        edge({ source: "brief", target: "img" }),
      ],
    };
    const result = resolveNodeRuns({ graph, nodeId: "img" });
    expect(result.isReady && result.runs).toEqual([
      {
        texts: ["The same chair in a sunny room"],
        imageUrls: ["front.png", "side.png"],
        hasBrand: false,
        instruction: "",
        labels: [],
      },
    ]);
  });
});

describe("combinations and cost", () => {
  it("multiplies every list and variable and labels each run with what made it", () => {
    const pairGraph: FlowGraph = {
      nodes: [
        textNode({ id: "scene", text: "On a {setting} table", variables: { setting: ["café", "beach", "snow"] } }),
        promptNode({ id: "copy", instruction: "Caption for {product}", variables: { product: ["mug", "cup", "tin", "jar"] } }),
      ],
      edges: [edge({ source: "scene", target: "copy" })],
    };
    const result = resolveNodeRuns({ graph: pairGraph, nodeId: "copy" });
    expect(result.isReady && result.runs.length).toBe(12);
    expect(result.isReady && result.runs[5]).toMatchObject({
      texts: ["On a beach table"],
      instruction: "Caption for cup",
      labels: ["beach", "cup"],
    });
    expect(estimatePlanCost({ graph: pairGraph, plan: ["copy"] })).toMatchObject({
      totalRuns: 12,
      totalCredits: 12,
      lines: [{ factors: [3, 4], runs: 12 }],
    });
  });

  it("shows the multiplication before anything runs", () => {
    const estimate = estimatePlanCost({
      graph: {
        nodes: [
          textNode({ id: "scene", text: "On a {setting} table", variables: { setting: ["café", "beach", "snow"] } }),
          generateNode({ id: "pics", variations: 4, output: ["a", "b", "c", "d"] }),
          routerNode({ id: "r" }),
          generateNode({ id: "img" }),
        ],
        edges: [
          edge({ source: "pics", target: "r", type: "image", targetHandle: "in-1" }),
          edge({ source: "r", target: "img", type: "image", sourceHandle: "out-1" }),
          edge({ source: "scene", target: "img" }),
        ],
      },
      plan: ["img"],
    });
    expect(estimate).toMatchObject({ totalRuns: 12, totalCredits: 36, overLimitNodeIds: [] });
    expect(describeRunCost({ ...estimate, factors: estimate.lines[0]?.factors })).toBe("4 × 3 = 12 runs · 36 credits");
  });

  it("stops a node over 16 runs and says how many", () => {
    const tooMany: FlowGraph = {
      nodes: [
        textNode({ id: "scene", text: "On a {setting} {mood} table", variables: { setting: ["a", "b", "c"], mood: ["x", "y"] } }),
        generateNode({ id: "img", variations: 3 }),
      ],
      edges: [edge({ source: "scene", target: "img" })],
    };
    expect(resolveNodeRuns({ graph: tooMany, nodeId: "img" })).toMatchObject({ isReady: false, reason: "over_limit" });
    expect(estimatePlanCost({ graph: tooMany, plan: ["img"] })).toMatchObject({ totalRuns: 18, overLimitNodeIds: ["img"] });
    expect(
      dispatchFlowAction({ graph: tooMany, name: "runNode", input: { nodeId: "img" }, caller: { kind: "human" } }),
    ).toMatchObject({ isOk: false, code: "refused" });
  });
});

describe("compose logo input", () => {
  it("keeps the image wired into Logo apart from the picture it goes on", () => {
    const graph: FlowGraph = {
      nodes: [
        imageNode({ id: "photo", url: "https://example.com/photo.png" }),
        imageNode({ id: "mark", url: "https://example.com/logo.png" }),
        composeNode({ id: "compose" }),
      ],
      edges: [
        edge({ source: "photo", target: "compose", type: "image", targetHandle: "image" }),
        edge({ source: "mark", target: "compose", type: "image", targetHandle: "logo" }),
      ],
    };
    const result = resolveNodeRuns({ graph, nodeId: "compose" });
    expect(result.isReady && result.runs).toEqual([
      expect.objectContaining({
        imageUrls: ["https://example.com/photo.png"],
        logoUrls: ["https://example.com/logo.png"],
      }),
    ]);
  });
});
