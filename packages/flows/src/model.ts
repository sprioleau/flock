import { z } from "zod";

/*
  The Flows data model: what a node is, which ports it has and what may plug
  into what. Pure data with no Convex or React coupling, so the same rules
  hold in the browser canvas, in Convex mutations and in the agent's MCP
  tools. Nothing here knows how a graph is stored.
*/

/*
  The value types that travel along edges. An edge always carries exactly
  one of these, decided by the source port. A wire may carry several values
  of its type at once (a list); see FlowItem.
*/
export const FLOW_PORT_TYPES = ["text", "image", "brand"] as const;

export type FlowPortType = (typeof FLOW_PORT_TYPES)[number];

/*
  Text holds copy you type and is free. Prompt writes copy with a model.
  Image brings a picture in and is free. Generate image makes one with a
  model. Router gathers several like-typed wires into one list and never
  runs a model.
*/
export const FLOW_NODE_KINDS = ["text", "prompt", "image", "generate", "brand", "router"] as const;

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

export type FlowNodeGroup = "inputs" | "generate" | "arrange";

export type FlowNodeSpec = {
  kind: FlowNodeKind;
  label: string;
  group: FlowNodeGroup;
  description: string;
  inputs: FlowPortSpec[];
  outputs: FlowPortSpec[];
};

/*
  The Router's ports take the type of whatever is wired to it first; the
  spec's "text" type is only a placeholder. See getNodePorts.
*/
export const ROUTER_PORT_ID = "items";

export const FLOW_NODE_SPECS: Record<FlowNodeKind, FlowNodeSpec> = {
  text: {
    kind: "text",
    label: "Text",
    group: "inputs",
    description: "Copy you type: a brief, a product name or a line to reuse. Free.",
    inputs: [],
    outputs: [{ id: "text", type: "text", label: "Text", isMulti: true }],
  },
  prompt: {
    kind: "prompt",
    label: "Prompt",
    group: "generate",
    description: "Writes copy with a model from your instruction and anything wired in.",
    inputs: [
      { id: "text", type: "text", label: "Text", isMulti: true },
      { id: "brand", type: "brand", label: "Brand", isMulti: false },
    ],
    outputs: [{ id: "text", type: "text", label: "Text", isMulti: true }],
  },
  image: {
    kind: "image",
    label: "Image",
    group: "inputs",
    description: "Bring in an image from a link or your library. Free.",
    inputs: [],
    outputs: [{ id: "image", type: "image", label: "Image", isMulti: true }],
  },
  generate: {
    kind: "generate",
    label: "Generate image",
    group: "generate",
    description: "Makes an image from the wired prompt. Wired images become references.",
    inputs: [
      { id: "text", type: "text", label: "Prompt", isMulti: false },
      { id: "image", type: "image", label: "References", isMulti: true },
      { id: "brand", type: "brand", label: "Brand", isMulti: false },
    ],
    outputs: [{ id: "image", type: "image", label: "Image", isMulti: true }],
  },
  brand: {
    kind: "brand",
    label: "Brand",
    group: "inputs",
    description: "Your brand kit: logo, colors and voice.",
    inputs: [],
    outputs: [{ id: "brand", type: "brand", label: "Brand", isMulti: true }],
  },
  router: {
    kind: "router",
    label: "Router",
    group: "arrange",
    description: "Gathers several wires of one type into one list, in wire order. No model, no credits.",
    inputs: [{ id: ROUTER_PORT_ID, type: "text", label: "In", isMulti: true }],
    outputs: [{ id: ROUTER_PORT_ID, type: "text", label: "List", isMulti: true }],
  },
};

/*
  Limits that keep one press of Run affordable and readable.
*/
export const MAX_RUNS_PER_NODE = 16;
export const MAX_LIST_COUNT = 8;
export const MAX_VARIATIONS = 4;
export const MAX_VARIABLE_VALUES = 8;
export const MAX_ITEMS_PER_LIST = 64;

/*
  How a receiving node treats a list arriving on one wire:
  - each: one run per item (the default for lists from Prompt, Text with
    variables and Generate image)
  - together: every item in a single run (the default for a Router, whose
    whole point is gathering)
  A single input such as Generate image's Prompt always runs once per item.
*/
export const LIST_MODES = ["each", "together"] as const;

export type ListMode = (typeof LIST_MODES)[number];

/*
  Per wire settings a receiving node keeps, keyed by edge id. `off` lists
  the item positions switched off, so a list that grows later arrives
  switched on.
*/
const wireSettingsSchema = z.record(
  z.string().max(100),
  z.object({
    off: z.array(z.number().int().min(0).max(MAX_ITEMS_PER_LIST)).max(MAX_ITEMS_PER_LIST).optional(),
    mode: z.enum(LIST_MODES).optional(),
  }),
);

export type FlowWireSettings = z.infer<typeof wireSettingsSchema>;

/*
  Variables: `{setting}` in a Text or Prompt node, with values typed as
  chips. Keyed by name.
*/
const variablesSchema = z.record(
  z.string().max(40),
  z.array(z.string().max(200)).max(MAX_VARIABLE_VALUES),
);

export type FlowVariables = z.infer<typeof variablesSchema>;

/*
  Node payloads, one schema per kind. Kept small on purpose: anything a run
  produces lives in `output`, never in `data`, so editing a prompt and
  receiving a result can never overwrite each other.
*/
export const textNodeDataSchema = z.object({
  text: z.string().max(20_000),
  variables: variablesSchema.optional(),
});

export const promptNodeDataSchema = z.object({
  instruction: z.string().max(20_000),
  variables: variablesSchema.optional(),
  /*
    1 writes one piece of copy; more asks for a list of that many items.
  */
  listCount: z.number().int().min(1).max(MAX_LIST_COUNT).optional(),
  wires: wireSettingsSchema.optional(),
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

export const generateNodeDataSchema = z.object({
  /*
    Images made per prompt, each a separate model call.
  */
  variations: z.number().int().min(1).max(MAX_VARIATIONS).optional(),
  wires: wireSettingsSchema.optional(),
});

export const brandNodeDataSchema = z.object({});

export const routerNodeDataSchema = z.object({
  /*
    Edge ids top to bottom. Wires missing from it follow in the order they
    were made.
  */
  order: z.array(z.string().max(100)).max(200).optional(),
});

export type TextNodeData = z.infer<typeof textNodeDataSchema>;
export type PromptNodeData = z.infer<typeof promptNodeDataSchema>;
export type ImageNodeData = z.infer<typeof imageNodeDataSchema>;
export type GenerateNodeData = z.infer<typeof generateNodeDataSchema>;
export type BrandNodeData = z.infer<typeof brandNodeDataSchema>;
export type RouterNodeData = z.infer<typeof routerNodeDataSchema>;
export type ImageSource = z.infer<typeof imageSourceSchema>;

export type FlowNodeDataByKind = {
  text: TextNodeData;
  prompt: PromptNodeData;
  image: ImageNodeData;
  generate: GenerateNodeData;
  brand: BrandNodeData;
  router: RouterNodeData;
};

export const FLOW_NODE_DATA_SCHEMAS = {
  text: textNodeDataSchema,
  prompt: promptNodeDataSchema,
  image: imageNodeDataSchema,
  generate: generateNodeDataSchema,
  brand: brandNodeDataSchema,
  router: routerNodeDataSchema,
} as const;

export function createDefaultNodeData<Kind extends FlowNodeKind>(kind: Kind): FlowNodeDataByKind[Kind] {
  const defaults: FlowNodeDataByKind = {
    text: { text: "" },
    prompt: { instruction: "" },
    image: { source: { kind: "none" } },
    generate: {},
    brand: {},
    router: {},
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
  One value on a wire: copy for text, a stored asset URL for an image (never
  base64). `label` names what made it, such as the variable value or list
  item ("café", "café · Rooftop"), so a grid of results can say which is
  which.
*/
export type FlowItem = {
  value: string;
  label?: string;
};

/*
  What the last successful run produced. `items` is the list; `text` and
  `imageUrl` are the single result older flows stored and are still read.
*/
export type FlowNodeOutput = {
  items?: FlowItem[];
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
  Credits one model call costs, by node kind. A node that runs several
  times (a list, variables, variations) costs this once per run. Mock runs
  (no provider key, or the test header) cost nothing; see
  apps/web/src/lib/auth/credits.ts.
*/
export const FLOW_RUN_CREDIT_COST: Record<FlowNodeKind, number> = {
  text: 0,
  prompt: 1,
  image: 0,
  generate: 3,
  brand: 0,
  router: 0,
};
