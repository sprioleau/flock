import { describe, expect, it } from "vitest";
import {
  findDropTargetGroup,
  findGroupOfNode,
  fitGroupFrame,
  getGroupMemberIds,
  growGroupFrame,
  planGroupChangesAfterDrag,
  planGroupForNewNodes,
} from "./groups";
import { FLOW_GROUP_LABEL_SPACE, FLOW_GROUP_PADDING, type FlowGraph, type FlowNode } from "./model";
import type { FlowBox } from "./placement";
import { edge } from "./test-helpers";

function card({ id, x, y }: { id: string; x: number; y: number }): FlowNode {
  return { id, kind: "text", position: { x, y }, size: { width: 100, height: 100 }, data: { text: "" } };
}

function group({
  id,
  x,
  y,
  width,
  height,
  memberIds,
}: {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  memberIds?: string[];
}): FlowNode {
  return {
    id,
    kind: "group",
    position: { x, y },
    size: { width, height },
    data: { label: "Group", ...(memberIds === undefined ? {} : { memberIds }) },
  };
}

/*
  Boxes for every node from its stored position and size, with some nodes
  moved to where a drag left them.
*/
function boxesOf(graph: FlowGraph, moved: Record<string, { x: number; y: number }> = {}): Record<string, FlowBox> {
  return Object.fromEntries(
    graph.nodes.map((node) => [
      node.id,
      { ...(moved[node.id] ?? node.position), width: node.size?.width ?? 280, height: node.size?.height ?? 240 },
    ]),
  );
}

describe("group members", () => {
  it("reads explicit members and leaves out missing nodes and groups", () => {
    const graph: FlowGraph = {
      nodes: [
        group({ id: "g", x: 0, y: 0, width: 400, height: 400, memberIds: ["a", "gone", "h"] }),
        group({ id: "h", x: 2000, y: 0, width: 400, height: 400 }),
        card({ id: "a", x: 900, y: 900 }),
        card({ id: "b", x: 50, y: 50 }),
      ],
      edges: [],
    };
    expect(getGroupMemberIds({ graph, groupId: "g", boxes: boxesOf(graph) })).toEqual(["a"]);
  });

  it("treats nodes wholly inside an old group's frame as its members", () => {
    const graph: FlowGraph = {
      nodes: [
        group({ id: "g", x: 0, y: 0, width: 400, height: 400 }),
        card({ id: "inside", x: 50, y: 50 }),
        card({ id: "partly", x: 350, y: 50 }),
        card({ id: "outside", x: 900, y: 50 }),
      ],
      edges: [],
    };
    expect(getGroupMemberIds({ graph, groupId: "g", boxes: boxesOf(graph) })).toEqual(["inside"]);
  });

  it("estimates a node's box when nothing measured it", () => {
    const graph: FlowGraph = {
      nodes: [
        group({ id: "g", x: 0, y: 0, width: 400, height: 400 }),
        { id: "small", kind: "text", position: { x: 50, y: 50 }, data: { text: "" } },
        { id: "big", kind: "text", position: { x: 200, y: 50 }, data: { text: "" } },
      ],
      edges: [],
    };
    expect(getGroupMemberIds({ graph, groupId: "g", boxes: {} })).toEqual(["small"]);
  });

  it("puts a node in one group only: explicit members first, then the smallest old frame", () => {
    const graph: FlowGraph = {
      nodes: [
        group({ id: "outer", x: 0, y: 0, width: 1000, height: 1000 }),
        group({ id: "inner", x: 0, y: 0, width: 400, height: 400 }),
        group({ id: "listed", x: 3000, y: 0, width: 400, height: 400, memberIds: ["claimed"] }),
        card({ id: "a", x: 50, y: 50 }),
        card({ id: "b", x: 600, y: 600 }),
        card({ id: "claimed", x: 60, y: 60 }),
      ],
      edges: [],
    };
    const boxes = boxesOf(graph);
    expect(findGroupOfNode({ graph, nodeId: "a", boxes })?.id).toBe("inner");
    expect(findGroupOfNode({ graph, nodeId: "b", boxes })?.id).toBe("outer");
    expect(findGroupOfNode({ graph, nodeId: "claimed", boxes })?.id).toBe("listed");
    expect(getGroupMemberIds({ graph, groupId: "inner", boxes })).toEqual(["a"]);
    expect(findGroupOfNode({ graph, nodeId: "inner", boxes })).toBeUndefined();
  });
});

describe("group frames", () => {
  it("fits members with padding and room for the label", () => {
    const frame = fitGroupFrame({
      memberBoxes: [
        { x: 0, y: 0, width: 100, height: 50 },
        { x: 200, y: 100, width: 50.4, height: 50 },
      ],
    });
    expect(frame).toEqual({
      position: { x: -FLOW_GROUP_PADDING, y: -FLOW_GROUP_PADDING - FLOW_GROUP_LABEL_SPACE },
      size: { width: 251 + 2 * FLOW_GROUP_PADDING, height: 150 + 2 * FLOW_GROUP_PADDING + FLOW_GROUP_LABEL_SPACE },
    });
  });

  it("is never smaller than a node may be", () => {
    expect(fitGroupFrame({ memberBoxes: [{ x: 0, y: 0, width: 10, height: 0 }] }).size.width).toBe(120);
  });

  it("grows to fit and never shrinks", () => {
    const frame = { position: { x: 0, y: 0 }, size: { width: 1000, height: 1000 } };
    expect(growGroupFrame({ frame, memberBoxes: [{ x: 100, y: 100, width: 100, height: 100 }] })).toEqual(frame);
    expect(growGroupFrame({ frame, memberBoxes: [{ x: 950, y: 100, width: 100, height: 100 }] })).toEqual({
      position: { x: 0, y: 0 },
      size: { width: 1090, height: 1000 },
    });
  });
});

describe("dropping onto a group", () => {
  const graph: FlowGraph = {
    nodes: [
      group({ id: "big", x: 0, y: 0, width: 2000, height: 2000 }),
      group({ id: "small", x: 100, y: 100, width: 600, height: 600 }),
      card({ id: "a", x: 3000, y: 3000 }),
      card({ id: "b", x: 3200, y: 3000 }),
    ],
    edges: [],
  };

  it("picks the smallest group under the middle of the dragged nodes", () => {
    const boxes = boxesOf(graph, { a: { x: 200, y: 200 }, b: { x: 400, y: 200 } });
    expect(findDropTargetGroup({ graph, draggedIds: ["a", "b"], boxes })?.id).toBe("small");
    const lower = boxesOf(graph, { a: { x: 1200, y: 1200 }, b: { x: 1400, y: 1200 } });
    expect(findDropTargetGroup({ graph, draggedIds: ["a", "b"], boxes: lower })?.id).toBe("big");
  });

  it("finds nothing on empty canvas and never drops a group into a group", () => {
    expect(findDropTargetGroup({ graph, draggedIds: ["a"], boxes: boxesOf(graph) })).toBeUndefined();
    const boxes = boxesOf(graph, { small: { x: 500, y: 500 } });
    expect(findDropTargetGroup({ graph, draggedIds: ["small"], boxes })).toBeUndefined();
  });
});

describe("planGroupChangesAfterDrag", () => {
  const base: FlowGraph = {
    nodes: [
      group({ id: "g", x: 0, y: 0, width: 600, height: 400, memberIds: ["a", "b"] }),
      card({ id: "a", x: 50, y: 100 }),
      card({ id: "b", x: 300, y: 100 }),
      card({ id: "free", x: 2000, y: 2000 }),
    ],
    edges: [],
  };

  it("adds nodes dropped onto a group and grows it to fit", () => {
    const boxes = boxesOf(base, { free: { x: 500, y: 250 } });
    expect(planGroupChangesAfterDrag({ graph: base, draggedIds: ["free"], boxes })).toEqual([
      { id: "g", position: { x: 0, y: 0 }, size: { width: 640, height: 400 }, memberIds: ["a", "b", "free"] },
    ]);
  });

  it("grows the group when a member is dragged partly outside it", () => {
    const boxes = boxesOf(base, { b: { x: 550, y: 100 } });
    expect(planGroupChangesAfterDrag({ graph: base, draggedIds: ["b"], boxes })).toEqual([
      { id: "g", position: { x: 0, y: 0 }, size: { width: 690, height: 400 }, memberIds: ["a", "b"] },
    ]);
  });

  it("releases a member dragged wholly outside", () => {
    const boxes = boxesOf(base, { b: { x: 1500, y: 100 } });
    expect(planGroupChangesAfterDrag({ graph: base, draggedIds: ["b"], boxes })).toEqual([
      { id: "g", position: { x: 0, y: 0 }, size: { width: 600, height: 400 }, memberIds: ["a"] },
    ]);
  });

  it("keeps a member wired to a fellow member and grows the group to reach it", () => {
    const graph = { ...base, edges: [edge({ source: "a", target: "b" })] };
    const boxes = boxesOf(graph, { b: { x: 1500, y: 100 } });
    expect(planGroupChangesAfterDrag({ graph, draggedIds: ["b"], boxes })).toEqual([
      { id: "g", position: { x: 0, y: 0 }, size: { width: 1640, height: 400 }, memberIds: ["a", "b"] },
    ]);
  });

  it("releases wired members that leave together", () => {
    const graph = { ...base, edges: [edge({ source: "a", target: "b" })] };
    const boxes = boxesOf(graph, { a: { x: 1500, y: 100 }, b: { x: 1700, y: 100 } });
    expect(planGroupChangesAfterDrag({ graph, draggedIds: ["a", "b"], boxes })).toEqual([
      { id: "g", position: { x: 0, y: 0 }, size: { width: 600, height: 400 }, memberIds: [] },
    ]);
  });

  it("changes nothing when a member moves inside its group", () => {
    const boxes = boxesOf(base, { b: { x: 320, y: 150 } });
    expect(planGroupChangesAfterDrag({ graph: base, draggedIds: ["b"], boxes })).toEqual([]);
  });

  it("skips a dragged group and the members that move with it", () => {
    const boxes = boxesOf(base, { g: { x: 1000, y: 0 }, a: { x: 1050, y: 100 }, b: { x: 1300, y: 100 } });
    expect(planGroupChangesAfterDrag({ graph: base, draggedIds: ["g", "a", "b"], boxes })).toEqual([]);
  });

  it("moves a member dragged onto another group", () => {
    const graph: FlowGraph = {
      ...base,
      nodes: [...base.nodes, group({ id: "other", x: 1000, y: 0, width: 600, height: 400, memberIds: [] })],
    };
    const boxes = boxesOf(graph, { b: { x: 1100, y: 100 } });
    expect(planGroupChangesAfterDrag({ graph, draggedIds: ["b"], boxes })).toEqual([
      { id: "g", position: { x: 0, y: 0 }, size: { width: 600, height: 400 }, memberIds: ["a"] },
      { id: "other", position: { x: 1000, y: 0 }, size: { width: 600, height: 400 }, memberIds: ["b"] },
    ]);
  });

  it("writes members for an old group the first time it changes", () => {
    const graph: FlowGraph = {
      nodes: [
        group({ id: "g", x: 0, y: 0, width: 600, height: 400 }),
        card({ id: "a", x: 50, y: 100 }),
        card({ id: "b", x: 300, y: 100 }),
      ],
      edges: [],
    };
    const boxes = boxesOf(graph, { b: { x: 550, y: 100 } });
    expect(planGroupChangesAfterDrag({ graph, draggedIds: ["b"], boxes })).toEqual([
      { id: "g", position: { x: 0, y: 0 }, size: { width: 690, height: 400 }, memberIds: ["a", "b"] },
    ]);
    const released = boxesOf(graph, { b: { x: 1500, y: 100 } });
    expect(planGroupChangesAfterDrag({ graph, draggedIds: ["b"], boxes: released })).toEqual([
      { id: "g", position: { x: 0, y: 0 }, size: { width: 600, height: 400 }, memberIds: ["a"] },
    ]);
  });
});

describe("planGroupForNewNodes", () => {
  it("adds a node made inside a group", () => {
    const graph: FlowGraph = {
      nodes: [
        group({ id: "g", x: 0, y: 0, width: 600, height: 400, memberIds: ["a"] }),
        card({ id: "a", x: 50, y: 100 }),
        card({ id: "new", x: 450, y: 100 }),
      ],
      edges: [],
    };
    expect(planGroupForNewNodes({ graph, newIds: ["new"], boxes: boxesOf(graph) })).toEqual([
      { id: "g", position: { x: 0, y: 0 }, size: { width: 600, height: 400 }, memberIds: ["a", "new"] },
    ]);
  });

  it("grows the group when the new node pokes out", () => {
    const graph: FlowGraph = {
      nodes: [
        group({ id: "g", x: 0, y: 0, width: 600, height: 400, memberIds: ["a"] }),
        card({ id: "a", x: 50, y: 100 }),
        card({ id: "new", x: 520, y: 100 }),
      ],
      edges: [],
    };
    expect(planGroupForNewNodes({ graph, newIds: ["new"], boxes: boxesOf(graph) })).toEqual([
      { id: "g", position: { x: 0, y: 0 }, size: { width: 660, height: 400 }, memberIds: ["a", "new"] },
    ]);
  });

  it("leaves nodes made outside any group alone", () => {
    const graph: FlowGraph = {
      nodes: [group({ id: "g", x: 0, y: 0, width: 600, height: 400, memberIds: [] }), card({ id: "new", x: 900, y: 100 })],
      edges: [],
    };
    expect(planGroupForNewNodes({ graph, newIds: ["new"], boxes: boxesOf(graph) })).toEqual([]);
  });

  it("leaves a pasted group's own members with it", () => {
    const graph: FlowGraph = {
      nodes: [
        group({ id: "g", x: 0, y: 0, width: 2000, height: 2000, memberIds: [] }),
        group({ id: "pasted", x: 100, y: 100, width: 600, height: 400, memberIds: ["copy"] }),
        card({ id: "copy", x: 200, y: 200 }),
      ],
      edges: [],
    };
    expect(planGroupForNewNodes({ graph, newIds: ["pasted", "copy"], boxes: boxesOf(graph) })).toEqual([]);
  });
});
