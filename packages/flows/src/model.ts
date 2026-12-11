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
  model. Resize and crop and Compose edit an image without a model, for
  free. Router tidies wiring: whatever comes in on a row goes straight back
  out on the same row. Output names a finished result. Note and Group are for the reader: no ports, never run.
*/
export const FLOW_NODE_KINDS = [
  "text",
  "prompt",
  "image",
  "generate",
  "brand",
  "router",
  "resize",
  "compose",
  "output",
  "note",
  "group",
] as const;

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

export type FlowNodeGroup = "inputs" | "generate" | "edit" | "finish" | "helpers";

export type FlowNodeSpec = {
  kind: FlowNodeKind;
  label: string;
  group: FlowNodeGroup;
  description: string;
  inputs: FlowPortSpec[];
  outputs: FlowPortSpec[];
};

/*
  Output's one input takes the type of whatever is wired to it; the spec's
  "text" type is only a placeholder. See getNodePorts.
*/
export const OUTPUT_PORT_ID = "items";

/*
  Compose's own Logo input. An image wired here is the logo; without one
  the wired Brand's logo is used.
*/
export const COMPOSE_LOGO_PORT_ID = "logo";

export const ADAPTIVE_PORT_KINDS: readonly FlowNodeKind[] = ["output"];

/*
  Router ports are made per row. Row n has the input "in-n" and, once
  something is wired into it, the output "out-n". A row keeps its number
  for life, so taking a wire out of an upper row never moves the wires
  leaving the rows below it; the card simply closes the gap. The next free
  row is always one past the highest row in use. See getRouterSlots.
*/
export const ROUTER_INPUT_PREFIX = "in-";
export const ROUTER_OUTPUT_PREFIX = "out-";

/*
  The single port every Router had before rows: many wires in, one list
  out. Only read when migrating old flows; see migrateLegacyRouters.
*/
export const LEGACY_ROUTER_PORT_ID = "items";

/*
  Nodes that make something when Run reaches them. Only Prompt and
  Generate image call a model and cost credits; the edits are free.
*/
export const RUNNABLE_NODE_KINDS = ["prompt", "generate", "resize", "compose"] as const;

export type RunnableNodeKind = (typeof RUNNABLE_NODE_KINDS)[number];

export function isRunnableKind(kind: FlowNodeKind): kind is RunnableNodeKind {
  return (RUNNABLE_NODE_KINDS as readonly FlowNodeKind[]).includes(kind);
}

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
    group: "helpers",
    description:
      "Tidies wiring: each wire in comes straight back out on its own row, in the same order. No model, no credits.",
    /*
      Placeholders only: a Router's real rows come from its wires. See
      getRouterSlots.
    */
    inputs: [{ id: `${ROUTER_INPUT_PREFIX}1`, type: "text", label: "Wire in", isMulti: false }],
    outputs: [],
  },
  resize: {
    kind: "resize",
    label: "Resize and crop",
    group: "edit",
    description: "Crops an image to an email size around the part that matters. Free.",
    inputs: [{ id: "image", type: "image", label: "Image", isMulti: false }],
    outputs: [{ id: "image", type: "image", label: "Image", isMulti: true }],
  },
  compose: {
    kind: "compose",
    label: "Compose",
    group: "edit",
    description: "Places a logo and a line of text on an image. No model, free.",
    inputs: [
      { id: "image", type: "image", label: "Image", isMulti: false },
      { id: COMPOSE_LOGO_PORT_ID, type: "image", label: "Logo", isMulti: false },
      { id: "brand", type: "brand", label: "Brand", isMulti: false },
      { id: "text", type: "text", label: "Headline", isMulti: false },
    ],
    outputs: [{ id: "image", type: "image", label: "Image", isMulti: true }],
  },
  output: {
    kind: "output",
    label: "Output",
    group: "finish",
    description: "Names a finished result so it's easy to find, copy or download.",
    inputs: [{ id: OUTPUT_PORT_ID, type: "text", label: "In", isMulti: false }],
    outputs: [],
  },
  note: {
    kind: "note",
    label: "Note",
    group: "helpers",
    description: "A sticky note for whoever reads this flow. Never runs.",
    inputs: [],
    outputs: [],
  },
  group: {
    kind: "group",
    label: "Group",
    group: "helpers",
    description: "A labelled box that holds nodes. They move with it.",
    inputs: [],
    outputs: [],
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
  - together: every item in a single run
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

/*
  Email sizes, wide first. Hero and banner fill a 600px email column at
  2x; square suits a two-up grid.
*/
export const RESIZE_PRESETS = {
  hero: { label: "Hero 1200 × 600", width: 1200, height: 600 },
  banner: { label: "Banner 1200 × 300", width: 1200, height: 300 },
  square: { label: "Square 1080 × 1080", width: 1080, height: 1080 },
  tall: { label: "Tall 1080 × 1350", width: 1080, height: 1350 },
} as const;

export type ResizePreset = keyof typeof RESIZE_PRESETS;

export const RESIZE_FOCUS = ["center", "top", "bottom", "left", "right"] as const;

export type ResizeFocus = (typeof RESIZE_FOCUS)[number];

export const resizeNodeDataSchema = z.object({
  preset: z.enum(Object.keys(RESIZE_PRESETS) as [ResizePreset, ...ResizePreset[]]).optional(),
  /*
    The part of the picture the crop keeps.
  */
  focus: z.enum(RESIZE_FOCUS).optional(),
  wires: wireSettingsSchema.optional(),
});

/*
  The nine places a logo or headline can sit, like the crop origin in the
  email editor's image panel.
*/
export const COMPOSE_ANCHORS = [
  "top-left",
  "top-center",
  "top-right",
  "middle-left",
  "center",
  "middle-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
] as const;
export type ComposeAnchor = (typeof COMPOSE_ANCHORS)[number];

export const LOGO_CORNERS = [...COMPOSE_ANCHORS, "none"] as const;
export const TEXT_POSITIONS = ["top", "center", "bottom"] as const;
export const TEXT_COLORS = ["white", "black", "brand"] as const;
export const TEXT_ALIGNS = ["left", "center", "right"] as const;
export const TEXT_FONTS = ["sans", "serif", "display"] as const;
export const TEXT_WEIGHTS = ["regular", "bold"] as const;
/*
  What sits between the picture and the headline: a gradient from the
  headline's side, an even tint over the whole picture, or nothing.
*/
export const COMPOSE_OVERLAYS = ["gradient", "tint", "none"] as const;
/*
  "auto" is dark behind light text and light behind dark text.
*/
export const COMPOSE_OVERLAY_COLORS = ["auto", "black", "white", "brand"] as const;

/*
  Logo size is a percent of the image's width; offsets are percents of the
  shorter side, measured in from the chosen corner.
*/
export const COMPOSE_LOGO_SIZE = { min: 5, max: 60, default: 20 } as const;
export const COMPOSE_LOGO_OFFSET = { min: 0, max: 45, default: 6 } as const;
/*
  Headline size is a percent of the image's width, its box a percent of
  the width inside the margins, and line height a multiple of the size.
*/
export const COMPOSE_TEXT_SIZE = { min: 2, max: 20, default: 5.5 } as const;
export const COMPOSE_TEXT_WIDTH = { min: 20, max: 100, default: 100 } as const;
export const COMPOSE_LINE_HEIGHT = { min: 0.8, max: 2, default: 1.2 } as const;
export const COMPOSE_OVERLAY_STRENGTH = { min: 0, max: 100, default: 60 } as const;

export const composeNodeDataSchema = z.object({
  logoCorner: z.enum(LOGO_CORNERS).optional(),
  logoSize: z.number().min(COMPOSE_LOGO_SIZE.min).max(COMPOSE_LOGO_SIZE.max).optional(),
  logoOffsetX: z.number().min(COMPOSE_LOGO_OFFSET.min).max(COMPOSE_LOGO_OFFSET.max).optional(),
  logoOffsetY: z.number().min(COMPOSE_LOGO_OFFSET.min).max(COMPOSE_LOGO_OFFSET.max).optional(),
  /*
    Older flows set only textPosition (top, center or bottom); textAnchor
    takes over once set.
  */
  textPosition: z.enum(TEXT_POSITIONS).optional(),
  textAnchor: z.enum(COMPOSE_ANCHORS).optional(),
  textAlign: z.enum(TEXT_ALIGNS).optional(),
  /*
    Percents of the shorter side, in from the anchor's edges, like the logo.
  */
  textOffsetX: z.number().min(COMPOSE_LOGO_OFFSET.min).max(COMPOSE_LOGO_OFFSET.max).optional(),
  textOffsetY: z.number().min(COMPOSE_LOGO_OFFSET.min).max(COMPOSE_LOGO_OFFSET.max).optional(),
  textSize: z.number().min(COMPOSE_TEXT_SIZE.min).max(COMPOSE_TEXT_SIZE.max).optional(),
  textWidth: z.number().min(COMPOSE_TEXT_WIDTH.min).max(COMPOSE_TEXT_WIDTH.max).optional(),
  lineHeight: z.number().min(COMPOSE_LINE_HEIGHT.min).max(COMPOSE_LINE_HEIGHT.max).optional(),
  textFont: z.enum(TEXT_FONTS).optional(),
  textWeight: z.enum(TEXT_WEIGHTS).optional(),
  textColor: z.enum(TEXT_COLORS).optional(),
  overlay: z.enum(COMPOSE_OVERLAYS).optional(),
  overlayColor: z.enum(COMPOSE_OVERLAY_COLORS).optional(),
  overlayStrength: z.number().min(COMPOSE_OVERLAY_STRENGTH.min).max(COMPOSE_OVERLAY_STRENGTH.max).optional(),
  wires: wireSettingsSchema.optional(),
});

export const outputNodeDataSchema = z.object({
  name: z.string().max(120).optional(),
});

export const noteNodeDataSchema = z.object({
  text: z.string().max(4_000),
});

/*
  A group holds the nodes listed in memberIds. A group saved before members
  were listed has no memberIds: it holds the nodes wholly inside its frame
  until its first change writes them down. A node sits in one group at most
  and groups never hold groups. See groups.ts.
*/
export const MAX_GROUP_MEMBERS = 500;

export const groupNodeDataSchema = z.object({
  label: z.string().max(120),
  memberIds: z.array(z.string().min(1).max(100)).max(MAX_GROUP_MEMBERS).optional(),
});

export const routerNodeDataSchema = z.object({
  /*
    Old Routers kept their wires' order here (edge ids top to bottom). Rows
    replaced it, so it is only read when migrating an old flow and new
    Routers never write it.
  */
  order: z.array(z.string().max(100)).max(200).optional(),
});

export type TextNodeData = z.infer<typeof textNodeDataSchema>;
export type PromptNodeData = z.infer<typeof promptNodeDataSchema>;
export type ImageNodeData = z.infer<typeof imageNodeDataSchema>;
export type GenerateNodeData = z.infer<typeof generateNodeDataSchema>;
export type BrandNodeData = z.infer<typeof brandNodeDataSchema>;
export type RouterNodeData = z.infer<typeof routerNodeDataSchema>;
export type ResizeNodeData = z.infer<typeof resizeNodeDataSchema>;
export type ComposeNodeData = z.infer<typeof composeNodeDataSchema>;
export type OutputNodeData = z.infer<typeof outputNodeDataSchema>;
export type NoteNodeData = z.infer<typeof noteNodeDataSchema>;
export type GroupNodeData = z.infer<typeof groupNodeDataSchema>;
export type ImageSource = z.infer<typeof imageSourceSchema>;

export type FlowNodeDataByKind = {
  text: TextNodeData;
  prompt: PromptNodeData;
  image: ImageNodeData;
  generate: GenerateNodeData;
  brand: BrandNodeData;
  router: RouterNodeData;
  resize: ResizeNodeData;
  compose: ComposeNodeData;
  output: OutputNodeData;
  note: NoteNodeData;
  group: GroupNodeData;
};

export const FLOW_NODE_DATA_SCHEMAS = {
  text: textNodeDataSchema,
  prompt: promptNodeDataSchema,
  image: imageNodeDataSchema,
  generate: generateNodeDataSchema,
  brand: brandNodeDataSchema,
  router: routerNodeDataSchema,
  resize: resizeNodeDataSchema,
  compose: composeNodeDataSchema,
  output: outputNodeDataSchema,
  note: noteNodeDataSchema,
  group: groupNodeDataSchema,
} as const;

export function createDefaultNodeData<Kind extends FlowNodeKind>(kind: Kind): FlowNodeDataByKind[Kind] {
  const defaults: FlowNodeDataByKind = {
    text: { text: "" },
    prompt: { instruction: "" },
    image: { source: { kind: "none" } },
    generate: {},
    brand: {},
    router: {},
    resize: { preset: "hero", focus: "center" },
    compose: { logoCorner: "top-left", textPosition: "bottom", textColor: "white" },
    output: {},
    note: { text: "" },
    group: { label: "Group" },
  };
  return defaults[kind];
}

export const flowPositionSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

/*
  The smallest and largest box a node may have. The maximum is generous so a
  group can wrap a large part of a flow.
*/
export const FLOW_NODE_MIN_SIZE = { width: 120, height: 80 } as const;
export const FLOW_NODE_MAX_SIZE = { width: 20_000, height: 20_000 } as const;

export const flowSizeSchema = z.object({
  width: z.number().finite().min(FLOW_NODE_MIN_SIZE.width).max(FLOW_NODE_MAX_SIZE.width),
  height: z.number().finite().min(FLOW_NODE_MIN_SIZE.height).max(FLOW_NODE_MAX_SIZE.height),
});

/*
  A node's box when nothing measured it: the canvas card's default width
  and a typical height (cards grow with their content).
*/
export const FLOW_NODE_ESTIMATED_SIZE = { width: 280, height: 240 } as const;

/*
  The room a group leaves around its members, plus extra room on top for
  its label.
*/
export const FLOW_GROUP_PADDING = 40;
export const FLOW_GROUP_LABEL_SPACE = 40;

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
    /*
      A name the person gave this node, shown instead of its kind.
    */
    title?: string;
    /*
      Skipped: the node passes what's wired into it straight through.
    */
    isBypassed?: boolean;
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
  resize: 0,
  compose: 0,
  output: 0,
  note: 0,
  group: 0,
};
