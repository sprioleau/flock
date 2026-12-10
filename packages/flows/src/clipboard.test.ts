import { describe, expect, it } from "vitest";
import { dispatchFlowAction } from "./actions";
import { copyFlowNodes, parseFlowClipboard, prepareFlowPaste } from "./clipboard";
import type { FlowGraph } from "./model";
import { createStarterFlowGraph } from "./starter";

function counter() {
  let next = 0;
  return () => {
    next += 1;
    return `new-${next}`;
  };
}

describe("copy and paste", () => {
  it("copies chosen nodes and only the wires between them", () => {
    const graph = createStarterFlowGraph();
    const clipboard = copyFlowNodes({ graph, nodeIds: ["brief", "headline"] });
    expect(clipboard?.nodes.map((node) => node.id)).toEqual(["brief", "headline"]);
    expect(clipboard?.edges.every((edge) => ["brief", "headline"].includes(edge.source))).toBe(true);
    expect(clipboard?.edges.some((edge) => edge.source === "brand")).toBe(false);
  });

  it("round-trips through text and refuses anything else", () => {
    const clipboard = copyFlowNodes({ graph: createStarterFlowGraph(), nodeIds: ["brief"] });
    expect(parseFlowClipboard(JSON.stringify(clipboard))).toEqual(clipboard);
    expect(parseFlowClipboard("hello")).toBeNull();
    expect(parseFlowClipboard(JSON.stringify({ nodes: [], edges: [] }))).toBeNull();
  });

  it("pastes with fresh ids, keeps the set's shape and rewires inside it", () => {
    const graph = createStarterFlowGraph();
    const clipboard = copyFlowNodes({ graph, nodeIds: ["brief", "headline"] });
    if (clipboard === null) {
      throw new Error("expected a clipboard");
    }
    const paste = prepareFlowPaste({ clipboard, at: { x: 1000, y: 1000 }, makeId: counter() });
    const result = dispatchFlowAction({ graph, name: "pasteNodes", input: paste, caller: { kind: "human" } });
    expect(result.isOk).toBe(true);
    if (!result.isOk) {
      return;
    }
    const brief = graph.nodes.find((node) => node.id === "brief");
    const headline = graph.nodes.find((node) => node.id === "headline");
    const newBrief = result.graph.nodes.find((node) => node.id === paste.idMap.get("brief"));
    const newHeadline = result.graph.nodes.find((node) => node.id === paste.idMap.get("headline"));
    expect(newBrief?.data).toEqual(brief?.data);
    expect(newHeadline?.output).toBeUndefined();
    expect((newHeadline?.position.x ?? 0) - (newBrief?.position.x ?? 0)).toBe(
      (headline?.position.x ?? 0) - (brief?.position.x ?? 0),
    );
    expect(Math.min(newBrief?.position.x ?? 0, newHeadline?.position.x ?? 0)).toBe(1000);
    expect(
      result.graph.edges.some((edge) => edge.source === newBrief?.id && edge.target === newHeadline?.id),
    ).toBe(true);
    expect(result.graph.nodes).toHaveLength(graph.nodes.length + 2);
  });

  it("refuses a paste whose id is already taken", () => {
    const graph = createStarterFlowGraph();
    const result = dispatchFlowAction({
      graph,
      name: "pasteNodes",
      input: { nodes: [{ id: "brief", kind: "text", position: { x: 0, y: 0 }, data: { text: "" } }] },
      caller: { kind: "human" },
    });
    expect(result.isOk).toBe(false);
  });
  it("copies a group's members along with it", () => {
    const graph: FlowGraph = {
      nodes: [
        { id: "g", kind: "group", position: { x: 0, y: 0 }, size: { width: 600, height: 400 }, data: { label: "Copy", memberIds: ["a"] } },
        { id: "a", kind: "text", position: { x: 900, y: 900 }, data: { text: "A" } },
        { id: "b", kind: "text", position: { x: 50, y: 50 }, data: { text: "B" } },
      ],
      edges: [],
    };
    const clipboard = copyFlowNodes({ graph, nodeIds: ["g"] });
    expect(clipboard?.nodes.map((node) => node.id)).toEqual(["g", "a"]);
  });

  it("copies an old group's members by its frame and writes them down", () => {
    const graph: FlowGraph = {
      nodes: [
        { id: "g", kind: "group", position: { x: 0, y: 0 }, size: { width: 600, height: 400 }, data: { label: "Copy" } },
        { id: "a", kind: "text", position: { x: 50, y: 50 }, size: { width: 200, height: 200 }, data: { text: "A" } },
        { id: "far", kind: "text", position: { x: 2000, y: 50 }, data: { text: "Far" } },
      ],
      edges: [],
    };
    const clipboard = copyFlowNodes({ graph, nodeIds: ["g"] });
    expect(clipboard?.nodes.map((node) => node.id)).toEqual(["g", "a"]);
    expect(clipboard?.nodes[0]?.data).toEqual({ label: "Copy", memberIds: ["a"] });
  });

  it("points a pasted group at the pasted copies of its members", () => {
    const graph: FlowGraph = {
      nodes: [
        { id: "g", kind: "group", position: { x: 0, y: 0 }, size: { width: 600, height: 400 }, data: { label: "Copy", memberIds: ["a", "b"] } },
        { id: "a", kind: "text", position: { x: 50, y: 50 }, data: { text: "A" } },
        { id: "b", kind: "text", position: { x: 300, y: 50 }, data: { text: "B" } },
      ],
      edges: [],
    };
    const clipboard = copyFlowNodes({ graph, nodeIds: ["g", "a", "b"] });
    if (clipboard === null) {
      throw new Error("expected a clipboard");
    }
    const withoutB = { ...clipboard, nodes: clipboard.nodes.filter((node) => node.id !== "b") };
    const paste = prepareFlowPaste({ clipboard: withoutB, at: { x: 2000, y: 0 }, makeId: counter() });
    const newGroupId = paste.idMap.get("g");
    expect(paste.nodes.find((node) => node.id === newGroupId)?.data).toEqual({
      label: "Copy",
      memberIds: [paste.idMap.get("a")],
    });
    const result = dispatchFlowAction({ graph, name: "pasteNodes", input: paste, caller: { kind: "human" } });
    expect(result.isOk && result.graph.nodes.find((node) => node.id === newGroupId)?.data).toEqual({
      label: "Copy",
      memberIds: [paste.idMap.get("a")],
    });
    expect(result.isOk && result.graph.nodes.find((node) => node.id === "g")?.data).toEqual({
      label: "Copy",
      memberIds: ["a", "b"],
    });
  });

  it("keeps a pasted group from claiming nodes that weren't pasted", () => {
    const graph: FlowGraph = { nodes: [{ id: "a", kind: "text", position: { x: 0, y: 0 }, data: { text: "A" } }], edges: [] };
    const result = dispatchFlowAction({
      graph,
      name: "pasteNodes",
      input: { nodes: [{ id: "g2", kind: "group", position: { x: 0, y: 0 }, data: { label: "G", memberIds: ["a"] } }] },
      caller: { kind: "human" },
    });
    expect(result.isOk && result.graph.nodes.find((node) => node.id === "g2")?.data).toEqual({ label: "G", memberIds: [] });
  });
});
