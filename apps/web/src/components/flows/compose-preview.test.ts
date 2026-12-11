import { describe, expect, it, vi } from "vitest";
import type { FlowGraph } from "@flock/flows";
import { getComposeSources } from "./ComposePreview";

vi.mock("next/font/google", () => {
  const font = () => ({ style: { fontFamily: "test" }, className: "test" });
  return { Inter: font, Lora: font, Playfair_Display: font };
});

describe("getComposeSources", () => {
  it("separates the picture, the wired logo and the headline", () => {
    const graph: FlowGraph = {
      nodes: [
        { id: "photo", kind: "image", position: { x: 0, y: 0 }, data: { source: { kind: "url", url: "https://example.com/photo.png" } } },
        { id: "mark", kind: "image", position: { x: 0, y: 0 }, data: { source: { kind: "url", url: "https://example.com/logo.png" } } },
        { id: "copy", kind: "text", position: { x: 0, y: 0 }, data: { text: "Winter sale" } },
        { id: "brand", kind: "brand", position: { x: 0, y: 0 }, data: {} },
        { id: "compose", kind: "compose", position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [
        { id: "a", source: "photo", sourceHandle: "image", target: "compose", targetHandle: "image", portType: "image" },
        { id: "b", source: "mark", sourceHandle: "image", target: "compose", targetHandle: "logo", portType: "image" },
        { id: "c", source: "copy", sourceHandle: "text", target: "compose", targetHandle: "text", portType: "text" },
        { id: "d", source: "brand", sourceHandle: "brand", target: "compose", targetHandle: "brand", portType: "brand" },
      ],
    } as FlowGraph;
    expect(getComposeSources({ graph, nodeId: "compose" })).toEqual({
      imageUrl: "https://example.com/photo.png",
      wiredLogoUrl: "https://example.com/logo.png",
      hasBrand: true,
      text: "Winter sale",
    });
  });
});
