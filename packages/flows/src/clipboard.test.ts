import { describe, expect, it } from "vitest";
import { dispatchFlowAction } from "./actions";
import { copyFlowNodes, parseFlowClipboard, prepareFlowPaste } from "./clipboard";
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
});
