import { describe, expect, it } from "vitest";
import {
  isRunnableNode,
  planRun,
  planRunAll,
  resolveNodeInputs,
  topologicalOrder,
  validateConnection,
} from "./graph";
import type { FlowGraph, FlowNode } from "./model";

function textNode({ id, text = "", output }: { id: string; text?: string; output?: string }): FlowNode {
  return {
    id,
    kind: "text",
    position: { x: 0, y: 0 },
    data: { text },
    ...(output === undefined ? {} : { output: { text: output } }),
  };
}

function imageNode({ id, url }: { id: string; url?: string }): FlowNode {
  return {
    id,
    kind: "image",
    position: { x: 0, y: 0 },
    data: { source: url === undefined ? { kind: "none" } : { kind: "url", url } },
  };
}

const brandNode: FlowNode = { id: "brand", kind: "brand", position: { x: 0, y: 0 }, data: {} };

function textEdge({ source, target }: { source: string; target: string }) {
  return {
    id: `${source}-${target}`,
    source,
    sourceHandle: "text",
    target,
    targetHandle: "text",
    portType: "text" as const,
  };
}

describe("validateConnection", () => {
  const graph: FlowGraph = {
    nodes: [textNode({ id: "a" }), textNode({ id: "b" }), imageNode({ id: "img" }), brandNode],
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
      connection: { source: "img", sourceHandle: "image", target: "b", targetHandle: "brand" },
    });
    expect(verdict).toMatchObject({ isValid: false, reason: "type_mismatch" });
  });

  it("refuses a second edge into a single input but allows it into a multi input", () => {
    const withBrand: FlowGraph = {
      nodes: [...graph.nodes, { ...brandNode, id: "brand2" }],
      edges: [
        { id: "e1", source: "brand", sourceHandle: "brand", target: "b", targetHandle: "brand", portType: "brand" },
        textEdge({ source: "a", target: "b" }),
      ],
    };
    expect(
      validateConnection({
        graph: withBrand,
        connection: { source: "brand2", sourceHandle: "brand", target: "b", targetHandle: "brand" },
      }),
    ).toMatchObject({ isValid: false, reason: "input_occupied" });
    expect(
      validateConnection({
        graph: { ...withBrand, nodes: [...withBrand.nodes, textNode({ id: "c" })] },
        connection: { source: "c", sourceHandle: "text", target: "b", targetHandle: "text" },
      }),
    ).toMatchObject({ isValid: true });
  });

  it("refuses connections that would close a loop", () => {
    const chain: FlowGraph = {
      nodes: [textNode({ id: "a" }), textNode({ id: "b" }), textNode({ id: "c" })],
      edges: [textEdge({ source: "a", target: "b" }), textEdge({ source: "b", target: "c" })],
    };
    expect(
      validateConnection({ graph: chain, connection: { source: "c", sourceHandle: "text", target: "a", targetHandle: "text" } }),
    ).toMatchObject({ isValid: false, reason: "cycle" });
  });

  it("refuses a node feeding itself", () => {
    expect(
      validateConnection({ graph, connection: { source: "a", sourceHandle: "text", target: "a", targetHandle: "text" } }),
    ).toMatchObject({ isValid: false, reason: "self_loop" });
  });
});

describe("topologicalOrder", () => {
  it("puts every node after the nodes that feed it", () => {
    const graph: FlowGraph = {
      nodes: [textNode({ id: "c" }), textNode({ id: "b" }), textNode({ id: "a" })],
      edges: [textEdge({ source: "b", target: "c" }), textEdge({ source: "a", target: "b" })],
    };
    expect(topologicalOrder(graph)).toEqual(["a", "b", "c"]);
  });

  it("throws on a cycle instead of returning a partial order", () => {
    const graph: FlowGraph = {
      nodes: [textNode({ id: "a" }), textNode({ id: "b" })],
      edges: [textEdge({ source: "a", target: "b" }), textEdge({ source: "b", target: "a" })],
    };
    expect(() => topologicalOrder(graph)).toThrow(/cycle/);
  });
});

describe("resolveNodeInputs", () => {
  it("reads a source node's own text and a transformed node's last output", () => {
    const graph: FlowGraph = {
      nodes: [
        textNode({ id: "brief", text: "Winter sale" }),
        textNode({ id: "draft", text: "Write a headline", output: "Stay warm for less" }),
        textNode({ id: "final" }),
        imageNode({ id: "photo", url: "https://example.com/jacket.png" }),
      ],
      edges: [
        textEdge({ source: "brief", target: "draft" }),
        textEdge({ source: "draft", target: "final" }),
        textEdge({ source: "brief", target: "final" }),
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
      nodes: [textNode({ id: "brief", text: "Sale" }), textNode({ id: "draft", text: "Headline" }), textNode({ id: "final" })],
      edges: [textEdge({ source: "brief", target: "draft" }), textEdge({ source: "draft", target: "final" })],
    };
    expect(resolveNodeInputs({ graph, nodeId: "final" }).missingNodeIds).toEqual(["draft"]);
  });
});

describe("planRun", () => {
  const graph: FlowGraph = {
    nodes: [
      textNode({ id: "brief", text: "Sale" }),
      textNode({ id: "stale", text: "Headline" }),
      textNode({ id: "done", text: "Subject", output: "Big savings" }),
      textNode({ id: "final", text: "Combine" }),
      textNode({ id: "sideBranch", text: "Unrelated" }),
    ],
    edges: [
      textEdge({ source: "brief", target: "stale" }),
      textEdge({ source: "brief", target: "done" }),
      textEdge({ source: "stale", target: "final" }),
      textEdge({ source: "done", target: "final" }),
      textEdge({ source: "brief", target: "sideBranch" }),
    ],
  };

  it("runs the whole chain up to the chosen node and skips branches that don't feed it", () => {
    expect(planRun({ graph, nodeId: "final" })).toEqual(["stale", "done", "final"]);
  });

  it("can reuse upstream results that already exist", () => {
    expect(planRun({ graph, nodeId: "final", shouldReuseOutputs: true })).toEqual(["stale", "final"]);
  });
});

describe("planRunAll", () => {
  it("runs every runnable step that leads to an output, each once and upstream first", () => {
    const graph: FlowGraph = {
      nodes: [
        textNode({ id: "brief", text: "Sale" }),
        textNode({ id: "headline", text: "Headline" }),
        textNode({ id: "subject", text: "Subject" }),
        textNode({ id: "body", text: "Body" }),
      ],
      edges: [
        textEdge({ source: "brief", target: "headline" }),
        textEdge({ source: "headline", target: "subject" }),
        textEdge({ source: "headline", target: "body" }),
      ],
    };
    expect(planRunAll(graph)).toEqual(["headline", "subject", "body"]);
  });
});

describe("image generation", () => {
  const graph: FlowGraph = {
    nodes: [
      textNode({ id: "brief", text: "A red jacket on a snowy street" }),
      imageNode({ id: "product", url: "https://example.com/jacket.png" }),
      imageNode({ id: "hero" }),
      imageNode({ id: "referencesOnly" }),
    ],
    edges: [
      { id: "e1", source: "brief", sourceHandle: "text", target: "hero", targetHandle: "text", portType: "text" },
      { id: "e2", source: "product", sourceHandle: "image", target: "hero", targetHandle: "image", portType: "image" },
      {
        id: "e3",
        source: "product",
        sourceHandle: "image",
        target: "referencesOnly",
        targetHandle: "image",
        portType: "image",
      },
    ],
  };

  it("runs an image node once a prompt is wired in, but not one with only reference images", () => {
    expect(isRunnableNode({ graph, nodeId: "hero" })).toBe(true);
    expect(isRunnableNode({ graph, nodeId: "referencesOnly" })).toBe(false);
    expect(isRunnableNode({ graph, nodeId: "product" })).toBe(false);
  });

  it("hands the generator the prompt text and the reference image urls", () => {
    expect(resolveNodeInputs({ graph, nodeId: "hero" })).toMatchObject({
      texts: ["A red jacket on a snowy street"],
      imageUrls: ["https://example.com/jacket.png"],
    });
  });

  it("runs the copy step before the image that reads it", () => {
    const chained: FlowGraph = {
      nodes: [textNode({ id: "brief", text: "Sale" }), textNode({ id: "scene", text: "Describe a scene" }), imageNode({ id: "hero" })],
      edges: [
        textEdge({ source: "brief", target: "scene" }),
        { id: "e", source: "scene", sourceHandle: "text", target: "hero", targetHandle: "text", portType: "text" },
      ],
    };
    expect(planRun({ graph: chained, nodeId: "hero" })).toEqual(["scene", "hero"]);
  });
});
