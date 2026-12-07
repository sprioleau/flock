import { z } from "zod";

/*
  The Flows data model: what a node is, which ports it has and what may plug
  into what. Pure data with no Convex or React coupling, so the same rules
  hold in the browser canvas, in Convex mutations and in the agent's MCP
  tools. Nothing here knows how a graph is stored.
*/

/*
  The value types that travel along edges. An edge always carries exactly
  one of these, decided by the source port.
*/
export const FLOW_PORT_TYPES = ["text", "image", "brand"] as const;

export type FlowPortType = (typeof FLOW_PORT_TYPES)[number];

export const FLOW_NODE_KINDS = ["text", "image", "brand"] as const;

export type FlowNodeKind = (typeof FLOW_NODE_KINDS)[number];

export const flowNodeKindSchema = z.enum(FLOW_NODE_KINDS);

export type FlowPortSpec = {
  /*
    Stable handle id. Doubles as the React Flow handle id and the edge's
    sourceHandle / targetHandle, so it must never be renamed once shipped.
  */
  id: string;
  type: FlowPortType;
  label: string;
  /*
    True when several edges may land on this input (two reference images,
    three copy snippets). Single inputs refuse a second edge instead of
    silently replacing the first.
  */
  isMulti: boolean;
};

export type FlowNodeSpec = {
  kind: FlowNodeKind;
  label: string;
  description: string;
  inputs: FlowPortSpec[];
  outputs: FlowPortSpec[];
};

export const FLOW_NODE_SPECS: Record<FlowNodeKind, FlowNodeSpec> = {
  text: {
    kind: "text",
    label: "Text",
    description: "Write copy, or wire inputs in and generate copy in the brand voice.",
    inputs: [
      { id: "text", type: "text", label: "Text", isMulti: true },
      { id: "brand", type: "brand", label: "Brand", isMulti: false },
    ],
    outputs: [{ id: "text", type: "text", label: "Text", isMulti: true }],
  },
  image: {
    kind: "image",
    label: "Image",
    description: "Bring in an image from a link or your library, or wire a prompt in to generate one.",
    inputs: [
      { id: "image", type: "image", label: "Image", isMulti: true },
      { id: "text", type: "text", label: "Prompt", isMulti: false },
      { id: "brand", type: "brand", label: "Brand", isMulti: false },
    ],
    outputs: [{ id: "image", type: "image", label: "Image", isMulti: true }],
  },
  brand: {
    kind: "brand",
    label: "Brand",
    description: "Your brand kit: logo, colors and voice.",
    inputs: [],
    outputs: [{ id: "brand", type: "brand", label: "Brand", isMulti: true }],
  },
};

/*
  Node payloads, one schema per kind. Kept small on purpose: anything a run
  produces lives in `output`, never in `data`, so editing a prompt and
  receiving a result can never overwrite each other.
*/
export const textNodeDataSchema = z.object({
  text: z.string().max(20_000),
});

export const imageSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("url"), url: z.string().max(4_000) }),
  z.object({
    kind: z.literal("asset"),
    assetId: z.string(),
    url: z.string().max(4_000),
    name: z.string().max(400).optional(),
  }),
]);

export const imageNodeDataSchema = z.object({
  source: imageSourceSchema,
});

export const brandNodeDataSchema = z.object({});

export type TextNodeData = z.infer<typeof textNodeDataSchema>;
export type ImageNodeData = z.infer<typeof imageNodeDataSchema>;
export type BrandNodeData = z.infer<typeof brandNodeDataSchema>;
export type ImageSource = z.infer<typeof imageSourceSchema>;

export type FlowNodeDataByKind = {
  text: TextNodeData;
  image: ImageNodeData;
  brand: BrandNodeData;
};

export const FLOW_NODE_DATA_SCHEMAS = {
  text: textNodeDataSchema,
  image: imageNodeDataSchema,
  brand: brandNodeDataSchema,
} as const;

export function createDefaultNodeData<Kind extends FlowNodeKind>(kind: Kind): FlowNodeDataByKind[Kind] {
  const defaults: FlowNodeDataByKind = {
    text: { text: "" },
    image: { source: { kind: "none" } },
    brand: {},
  };
  return defaults[kind];
}

export const flowPositionSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

export const flowSizeSchema = z.object({
  width: z.number().finite().min(120).max(1_200),
  height: z.number().finite().min(80).max(1_600),
});

export type FlowPosition = z.infer<typeof flowPositionSchema>;
export type FlowSize = z.infer<typeof flowSizeSchema>;

/*
  What the last successful run produced. Text nodes fill `text`, image nodes
  fill `imageUrl` (a stored asset URL, never base64).
*/
export type FlowNodeOutput = {
  text?: string;
  imageUrl?: string;
};

export type FlowNode = {
  [Kind in FlowNodeKind]: {
    id: string;
    kind: Kind;
    position: FlowPosition;
    size?: FlowSize;
    data: FlowNodeDataByKind[Kind];
    output?: FlowNodeOutput;
  };
}[FlowNodeKind];

export type FlowEdge = {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  /*
    Denormalized from the source port so the canvas can color an edge
    without looking its source node up.
  */
  portType: FlowPortType;
};

export type FlowGraph = {
  nodes: FlowNode[];
  edges: FlowEdge[];
};

/*
  Credits one ▶ costs, by node kind. Mock runs (no provider key, or the
  test header) cost nothing; see apps/web/src/lib/auth/credits.ts.
*/
export const FLOW_RUN_CREDIT_COST: Record<FlowNodeKind, number> = {
  text: 1,
  image: 3,
  brand: 0,
};
