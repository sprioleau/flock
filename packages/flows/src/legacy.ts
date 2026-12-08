import type { FlowGraph, FlowNode } from "./model";

/*
  Flows made before Text and Prompt split (and Image and Generate image)
  stored one kind that changed role with its wiring: a Text node with
  inputs generated copy, an Image node with inputs generated a picture.
  Read them as the node they behaved like, so old flows open and run
  unchanged. Ports keep their ids across the split, so every wire still
  fits. Writing the node back stores the new kind.
*/
export function normalizeLegacyFlowGraph(graph: FlowGraph): FlowGraph {
  const targetIds = new Set(graph.edges.map((edge) => edge.target));
  return {
    nodes: graph.nodes.map((node): FlowNode => {
      if (!targetIds.has(node.id)) {
        return node;
      }
      if (node.kind === "text") {
        return {
          id: node.id,
          kind: "prompt",
          position: node.position,
          data: { instruction: node.data.text },
          ...(node.size === undefined ? {} : { size: node.size }),
          ...(node.output === undefined ? {} : { output: node.output }),
        };
      }
      if (node.kind === "image") {
        return {
          id: node.id,
          kind: "generate",
          position: node.position,
          data: {},
          ...(node.size === undefined ? {} : { size: node.size }),
          ...(node.output === undefined ? {} : { output: node.output }),
        };
      }
      return node;
    }),
    edges: graph.edges,
  };
}
