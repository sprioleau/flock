import { describe, expect, it } from "vitest";
import {
  getNodeOutputItems,
  isRunnableNode,
  planRun,
  planRunAll,
  resolveNodeInputs,
  topologicalOrder,
  validateConnection,
} from "./graph";
import { normalizeLegacyFlowGraph } from "./legacy";
import type { FlowGraph, FlowNode } from "./model";
import { brandNode, edge, generateNode, imageNode, promptNode, routerNode, textNode } from "./test-helpers";

describe("validateConnection", () => {
  const graph: FlowGraph = {
    nodes: [textNode({ id: "a" }), promptNode({ id: "b" }), generateNode({ id: "img" }), imageNode({ id: "photo" }), brandNode],
    edges: [],
  };

  it("accepts a text output into a text input", () => {
    expect(
      validateConnection({ graph, connection: { source: "a", sourceHandle: "text", target: "b", targetHandle: "text" } }),
    ).toEqual({ isValid: true, portType: "text" });
  });

  it("refuses an image output into a brand input", () => {
    const verdict = validateConnection({
      graph,
      connection: { source: "photo", sourceHandle: "image", target: "b", targetHandle: "brand" },
    });
    expect(verdict).toMatchObject({ isValid: false, reason: "type_mismatch" });
  });

  it("refuses a second edge into a single input but allows it into a multi input", () => {
    const withBrand: FlowGraph = {
      nodes: [...graph.nodes, { ...brandNode, id: "brand2" }, textNode({ id: "c" })],
      edges: [edge({ source: "brand", target: "b", type: "brand" }), edge({ source: "a", target: "b" })],
    };
    expect(
      validateConnection({
        graph: withBrand,
        connection: { source: "brand2", sourceHandle: "brand", target: "b", targetHandle: "brand" },
      }),
    ).toMatchObject({ isValid: false, reason: "input_occupied" });
    expect(
      validateConnection({
        graph: withBrand,
        connection: { source: "c", sourceHandle: "text", target: "b", targetHandle: "text" },
      }),
    ).toMatchObject({ isValid: true });
  });

  it("refuses connections that would close a loop", () => {
    const chain: FlowGraph = {
      nodes: [promptNode({ id: "a" }), promptNode({ id: "b" }), promptNode({ id: "c" })],
      edges: [edge({ source: "a", target: "b" }), edge({ source: "b", target: "c" })],
    };
    expect(
      validateConnection({ graph: chain, connection: { source: "c", sourceHandle: "text", target: "a", targetHandle: "text" } }),
    ).toMatchObject({ isValid: false, reason: "cycle" });
  });

  it("refuses a node feeding itself", () => {
    expect(
      validateConnection({ graph, connection: { source: "b", sourceHandle: "text", target: "b", targetHandle: "text" } }),
    ).toMatchObject({ isValid: false, reason: "self_loop" });
  });
});

describe("Router", () => {
  it("takes the type of its first wire and then refuses other types", () => {
    const empty: FlowGraph = {
      nodes: [imageNode({ id: "photo", url: "u" }), textNode({ id: "copy" }), routerNode({ id: "r" })],
      edges: [],
    };
    expect(
      validateConnection({ graph: empty, connection: { source: "photo", sourceHandle: "image", target: "r", targetHandle: "items" } }),
    ).toEqual({ isValid: true, portType: "image" });

    const typed: FlowGraph = { ...empty, edges: [edge({ source: "photo", target: "r", type: "image", targetHandle: "items" })] };
    expect(
      validateConnection({ graph: typed, connection: { source: "copy", sourceHandle: "text", target: "r", targetHandle: "items" } }),
    ).toMatchObject({ isValid: false, reason: "type_mismatch" });
  });

  it("never gathers a brand", () => {
    const graph: FlowGraph = { nodes: [brandNode, routerNode({ id: "r" })], edges: [] };
    expect(
      validateConnection({ graph, connection: { source: "brand", sourceHandle: "brand", target: "r", targetHandle: "items" } }),
    ).toMatchObject({ isValid: false, reason: "type_mismatch" });
  });

  it("joins its wires' items in its saved order", () => {
    const router = routerNode({ id: "r", order: ["side-r"] });
    const graph: FlowGraph = {
      nodes: [imageNode({ id: "front", url: "front.png" }), imageNode({ id: "side", url: "side.png" }), router],
      edges: [
        edge({ source: "front", target: "r", type: "image", targetHandle: "items" }),
        edge({ source: "side", target: "r", type: "image", targetHandle: "items" }),
      ],
    };
    expect(getNodeOutputItems({ graph, node: router })?.map((item) => item.value)).toEqual(["side.png", "front.png"]);
  });
});

describe("topologicalOrder", () => {
  it("puts every node after the nodes that feed it", () => {
    const graph: FlowGraph = {
      nodes: [promptNode({ id: "c" }), promptNode({ id: "b" }), textNode({ id: "a" })],
      edges: [edge({ source: "b", target: "c" }), edge({ source: "a", target: "b" })],
    };
    expect(topologicalOrder(graph)).toEqual(["a", "b", "c"]);
  });

  it("throws on a cycle instead of returning a partial order", () => {
    const graph: FlowGraph = {
      nodes: [promptNode({ id: "a" }), promptNode({ id: "b" })],
      edges: [edge({ source: "a", target: "b" }), edge({ source: "b", target: "a" })],
    };
    expect(() => topologicalOrder(graph)).toThrow(/cycle/);
  });
});

describe("resolveNodeInputs", () => {
  it("reads a Text node's own copy and a Prompt node's last output", () => {
    const graph: FlowGraph = {
      nodes: [
        textNode({ id: "brief", text: "Winter sale" }),
        promptNode({ id: "draft", instruction: "Write a headline", output: ["Stay warm for less"] }),
        promptNode({ id: "final" }),
      ],
      edges: [
        edge({ source: "brief", target: "draft" }),
        edge({ source: "draft", target: "final" }),
        edge({ source: "brief", target: "final" }),
      ],
    };
    expect(resolveNodeInputs({ graph, nodeId: "final" })).toEqual({
      texts: ["Stay warm for less", "Winter sale"],
      imageUrls: [],
      hasBrand: false,
      missingNodeIds: [],
    });
  });

  it("reports wired nodes that have nothing to offer yet", () => {
    const graph: FlowGraph = {
      nodes: [textNode({ id: "brief", text: "Sale" }), promptNode({ id: "draft", instruction: "Headline" }), promptNode({ id: "final" })],
      edges: [edge({ source: "brief", target: "draft" }), edge({ source: "draft", target: "final" })],
    };
    expect(resolveNodeInputs({ graph, nodeId: "final" }).missingNodeIds).toEqual(["draft"]);
  });
});

describe("planRun", () => {
  const graph: FlowGraph = {
    nodes: [
      textNode({ id: "brief", text: "Sale" }),
      promptNode({ id: "stale", instruction: "Headline" }),
      promptNode({ id: "done", instruction: "Subject", output: ["Big savings"] }),
      promptNode({ id: "final", instruction: "Combine" }),
      promptNode({ id: "sideBranch", instruction: "Unrelated" }),
    ],
    edges: [
      edge({ source: "brief", target: "stale" }),
      edge({ source: "brief", target: "done" }),
      edge({ source: "stale", target: "final" }),
      edge({ source: "done", target: "final" }),
      edge({ source: "brief", target: "sideBranch" }),
    ],
  };

  it("runs the whole chain up to the chosen node and skips branches that don't feed it", () => {
    expect(planRun({ graph, nodeId: "final" })).toEqual(["stale", "done", "final"]);
  });

  it("can reuse upstream results that already exist", () => {
    expect(planRun({ graph, nodeId: "final", shouldReuseOutputs: true })).toEqual(["stale", "final"]);
  });

  it("runs what feeds a Router even though the Router itself never runs", () => {
    const routed: FlowGraph = {
      nodes: [promptNode({ id: "a", instruction: "One" }), promptNode({ id: "b", instruction: "Two" }), routerNode({ id: "r" })],
      edges: [edge({ source: "a", target: "r", targetHandle: "items" }), edge({ source: "b", target: "r", targetHandle: "items" })],
    };
    expect(planRun({ graph: routed, nodeId: "r" })).toEqual(["a", "b"]);
  });
});

describe("planRunAll", () => {
  it("runs every runnable step that leads to an output, each once and upstream first", () => {
    const graph: FlowGraph = {
      nodes: [
        textNode({ id: "brief", text: "Sale" }),
        promptNode({ id: "headline", instruction: "Headline" }),
        promptNode({ id: "subject", instruction: "Subject" }),
        promptNode({ id: "body", instruction: "Body" }),
      ],
      edges: [
        edge({ source: "brief", target: "headline" }),
        edge({ source: "headline", target: "subject" }),
        edge({ source: "headline", target: "body" }),
      ],
    };
    expect(planRunAll(graph)).toEqual(["headline", "subject", "body"]);
  });
});

describe("what runs", () => {
  it("runs a Prompt from its instruction alone but never a Text node", () => {
    const graph: FlowGraph = { nodes: [textNode({ id: "t", text: "Hi" }), promptNode({ id: "p", instruction: "Write 5 ideas" })], edges: [] };
    expect(isRunnableNode({ graph, nodeId: "p" })).toBe(true);
    expect(isRunnableNode({ graph, nodeId: "t" })).toBe(false);
  });

  it("runs Generate image once a prompt is wired in, but not with only reference images", () => {
    const graph: FlowGraph = {
      nodes: [
        textNode({ id: "brief", text: "A red jacket on a snowy street" }),
        imageNode({ id: "product", url: "https://example.com/jacket.png" }),
        generateNode({ id: "hero" }),
        generateNode({ id: "referencesOnly" }),
      ],
      edges: [
        edge({ source: "brief", target: "hero" }),
        edge({ source: "product", target: "hero", type: "image" }),
        edge({ source: "product", target: "referencesOnly", type: "image" }),
      ],
    };
    expect(isRunnableNode({ graph, nodeId: "hero" })).toBe(true);
    expect(isRunnableNode({ graph, nodeId: "referencesOnly" })).toBe(false);
    expect(isRunnableNode({ graph, nodeId: "product" })).toBe(false);
  });
});

describe("normalizeLegacyFlowGraph", () => {
  it("reads an old generating Text or Image node as Prompt or Generate image and keeps its result", () => {
    const oldCopy = { id: "headline", kind: "text", position: { x: 0, y: 0 }, data: { text: "Write a headline" }, output: { text: "Stay warm" } } as FlowNode;
    const oldImage = { id: "hero", kind: "image", position: { x: 0, y: 0 }, data: { source: { kind: "none" } }, output: { imageUrl: "hero.png" } } as FlowNode;
    const graph = normalizeLegacyFlowGraph({
      nodes: [textNode({ id: "brief", text: "Sale" }), oldCopy, oldImage],
      edges: [edge({ source: "brief", target: "headline" }), edge({ source: "headline", target: "hero" })],
    });
    expect(graph.nodes.map((node) => node.kind)).toEqual(["text", "prompt", "generate"]);
    expect(graph.nodes[1]).toMatchObject({ data: { instruction: "Write a headline" } });
    expect(getNodeOutputItems({ graph, node: graph.nodes[1] as FlowNode })).toEqual([{ value: "Stay warm" }]);
    expect(getNodeOutputItems({ graph, node: graph.nodes[2] as FlowNode })).toEqual([{ value: "hero.png" }]);
  });
});
