import type { FlowEdge, FlowNode, FlowPortType, FlowVariables, FlowWireSettings } from "./model";

/*
  Small builders for graph tests. Not exported from the package.
*/

const origin = { x: 0, y: 0 };

export function textNode({ id, text = "", variables }: { id: string; text?: string; variables?: FlowVariables }): FlowNode {
  return { id, kind: "text", position: origin, data: { text, ...(variables === undefined ? {} : { variables }) } };
}

export function promptNode({
  id,
  instruction = "",
  output,
  variables,
  listCount,
  wires,
}: {
  id: string;
  instruction?: string;
  output?: string[];
  variables?: FlowVariables;
  listCount?: number;
  wires?: FlowWireSettings;
}): FlowNode {
  return {
    id,
    kind: "prompt",
    position: origin,
    data: {
      instruction,
      ...(variables === undefined ? {} : { variables }),
      ...(listCount === undefined ? {} : { listCount }),
      ...(wires === undefined ? {} : { wires }),
    },
    ...(output === undefined ? {} : { output: { items: output.map((value) => ({ value })) } }),
  };
}

export function imageNode({ id, url }: { id: string; url?: string }): FlowNode {
  return { id, kind: "image", position: origin, data: { source: url === undefined ? { kind: "none" } : { kind: "url", url } } };
}

export function generateNode({
  id,
  variations,
  wires,
  output,
}: {
  id: string;
  variations?: number;
  wires?: FlowWireSettings;
  output?: string[];
}): FlowNode {
  return {
    id,
    kind: "generate",
    position: origin,
    data: { ...(variations === undefined ? {} : { variations }), ...(wires === undefined ? {} : { wires }) },
    ...(output === undefined ? {} : { output: { items: output.map((value) => ({ value })) } }),
  };
}

export function routerNode({ id, order }: { id: string; order?: string[] }): FlowNode {
  return { id, kind: "router", position: origin, data: order === undefined ? {} : { order } };
}

export const brandNode: FlowNode = { id: "brand", kind: "brand", position: origin, data: {} };

export function edge({
  source,
  target,
  type = "text",
  sourceHandle,
  targetHandle,
  id,
}: {
  source: string;
  target: string;
  type?: FlowPortType;
  sourceHandle?: string;
  targetHandle?: string;
  id?: string;
}): FlowEdge {
  return {
    id: id ?? `${source}-${target}`,
    source,
    sourceHandle: sourceHandle ?? type,
    target,
    targetHandle: targetHandle ?? type,
    portType: type,
  };
}

export function resizeNode({ id, output, isBypassed }: { id: string; output?: string[]; isBypassed?: boolean }): FlowNode {
  return {
    id,
    kind: "resize",
    position: origin,
    data: { preset: "hero", focus: "center" },
    ...(isBypassed === undefined ? {} : { isBypassed }),
    ...(output === undefined ? {} : { output: { items: output.map((value) => ({ value })) } }),
  };
}

export function composeNode({ id }: { id: string }): FlowNode {
  return { id, kind: "compose", position: origin, data: {} };
}

export function outputNode({ id, name }: { id: string; name?: string }): FlowNode {
  return { id, kind: "output", position: origin, data: name === undefined ? {} : { name } };
}
