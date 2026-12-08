import type { FlowGraph } from "./model";

/*
  The graph a new flow opens with: a brief and the brand feeding a copy
  node, plus an empty image source. Enough to press ▶ straight away and see
  what a flow does. The first entry of the future flow gallery.
*/
export function createStarterFlowGraph(): FlowGraph {
  return {
    nodes: [
      {
        id: "brief",
        kind: "text",
        position: { x: 0, y: 0 },
        data: { text: "Winter sale: 20% off every jacket through Sunday." },
      },
      { id: "brand", kind: "brand", position: { x: 0, y: 320 }, data: {} },
      {
        id: "headline",
        kind: "prompt",
        position: { x: 400, y: 60 },
        data: { instruction: "Write a short email headline and one line of supporting copy." },
      },
      { id: "product", kind: "image", position: { x: 820, y: 60 }, data: { source: { kind: "none" } } },
    ],
    edges: [
      { id: "brief-headline", source: "brief", sourceHandle: "text", target: "headline", targetHandle: "text", portType: "text" },
      { id: "brand-headline", source: "brand", sourceHandle: "brand", target: "headline", targetHandle: "brand", portType: "brand" },
    ],
  };
}
