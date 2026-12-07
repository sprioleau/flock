import { layoutFlowGraph } from "./layout";
import type { FlowEdge, FlowGraph, FlowNode, FlowPortType } from "./model";

/*
  The starter recipe gallery: whole flows a person can open with Try and
  run straight away, or change. Each one shows one thing flows do well.

  Recipes are written as nodes and wires only; positions come from the
  same Clean up layout an agent's flow gets, so they always read left to
  right. A note above each one says how to use it.
*/

export type FlowRecipe = {
  id: string;
  title: string;
  description: string;
  createGraph: () => FlowGraph;
};

type RecipeNode = Omit<FlowNode, "position"> & { position?: FlowNode["position"] };

function wire({
  source,
  target,
  type,
  sourceHandle,
  targetHandle,
}: {
  source: string;
  target: string;
  type: FlowPortType;
  sourceHandle?: string;
  targetHandle?: string;
}): FlowEdge {
  return {
    id: `${source}-${target}-${targetHandle ?? type}`,
    source,
    sourceHandle: sourceHandle ?? type,
    target,
    targetHandle: targetHandle ?? type,
    portType: type,
  };
}

/*
  Rough card sizes by kind, so the layout leaves room for image previews.
*/
const LAYOUT_SIZES: Partial<Record<FlowNode["kind"], { width: number; height: number }>> = {
  text: { width: 280, height: 220 },
  brand: { width: 280, height: 200 },
  image: { width: 280, height: 220 },
  prompt: { width: 280, height: 360 },
  generate: { width: 280, height: 320 },
  resize: { width: 280, height: 320 },
  compose: { width: 280, height: 400 },
  output: { width: 280, height: 260 },
  router: { width: 280, height: 200 },
};

function buildRecipeGraph({ nodes, edges, note }: { nodes: RecipeNode[]; edges: FlowEdge[]; note: string }): FlowGraph {
  const placed = nodes.map((node) => ({ ...node, position: node.position ?? { x: 0, y: 0 } }) as FlowNode);
  const sizes = Object.fromEntries(
    placed.map((node) => [node.id, LAYOUT_SIZES[node.kind] ?? { width: 280, height: 240 }]),
  );
  const positions = layoutFlowGraph({ graph: { nodes: placed, edges }, sizes });
  const laidOut = placed.map((node) => ({ ...node, position: positions[node.id] ?? node.position }));
  const top = Math.min(...laidOut.map((node) => node.position.y));
  const left = Math.min(...laidOut.map((node) => node.position.x));
  const noteNode: FlowNode = {
    id: "how-to",
    kind: "note",
    position: { x: left, y: top - 200 },
    data: { text: note },
  };
  return { nodes: [noteNode, ...laidOut], edges };
}

const campaignCopyKit: FlowRecipe = {
  id: "campaign-copy-kit",
  title: "Campaign copy kit",
  description: "One brief becomes subject lines, preview text and the email's headline and body, in your voice.",
  createGraph: () =>
    buildRecipeGraph({
      note: "Change the brief, then press Run flow. Each Prompt writes one part of the email; switch list items off on any wire to keep only the ones you like.",
      nodes: [
        { id: "brief", kind: "text", data: { text: "Winter sale: 20% off every jacket through Sunday." } },
        { id: "brand", kind: "brand", data: {} },
        {
          id: "subjects",
          kind: "prompt",
          title: "Subject lines",
          data: { instruction: "Write email subject lines under 45 characters. No emoji.", listCount: 5 },
        },
        {
          id: "previews",
          kind: "prompt",
          title: "Preview text",
          data: { instruction: "Write preview text under 90 characters that adds to the subject line.", listCount: 3 },
        },
        {
          id: "body",
          kind: "prompt",
          title: "Headline and body",
          data: { instruction: "Write a short headline, two sentences of body copy and a call to action." },
        },
        { id: "subjects-out", kind: "output", data: { name: "Subject lines" } },
        { id: "previews-out", kind: "output", data: { name: "Preview text" } },
        { id: "body-out", kind: "output", data: { name: "Email copy" } },
      ],
      edges: [
        wire({ source: "brief", target: "subjects", type: "text" }),
        wire({ source: "brand", target: "subjects", type: "brand" }),
        wire({ source: "brief", target: "previews", type: "text" }),
        wire({ source: "brand", target: "previews", type: "brand" }),
        wire({ source: "brief", target: "body", type: "text" }),
        wire({ source: "brand", target: "body", type: "brand" }),
        wire({ source: "subjects", target: "subjects-out", type: "text", targetHandle: "items" }),
        wire({ source: "previews", target: "previews-out", type: "text", targetHandle: "items" }),
        wire({ source: "body", target: "body-out", type: "text", targetHandle: "items" }),
      ],
    }),
};

const productInPoses: FlowRecipe = {
  id: "product-in-poses",
  title: "Product in poses",
  description: "Your product photo placed in several settings at once, ready for a product grid.",
  createGraph: () =>
    buildRecipeGraph({
      note: "Pick your product photo in the Image node. Each value of {setting} makes one picture; add or remove values on the Text node.",
      nodes: [
        { id: "product", kind: "image", title: "Your product", data: { source: { kind: "none" } } },
        {
          id: "scene",
          kind: "text",
          title: "Scene",
          data: {
            text: "The product from the reference photo on a {setting}, soft natural light, photographed for an online store.",
            variables: { setting: ["marble kitchen counter", "picnic blanket in the park", "snowy windowsill"] },
          },
        },
        { id: "brand", kind: "brand", data: {} },
        { id: "shots", kind: "generate", title: "Product shots", data: {} },
        { id: "square", kind: "resize", data: { preset: "square", focus: "center" } },
        { id: "shots-out", kind: "output", data: { name: "Product grid" } },
      ],
      edges: [
        wire({ source: "scene", target: "shots", type: "text" }),
        wire({ source: "product", target: "shots", type: "image" }),
        wire({ source: "brand", target: "shots", type: "brand" }),
        wire({ source: "shots", target: "square", type: "image" }),
        wire({ source: "square", target: "shots-out", type: "image", targetHandle: "items" }),
      ],
    }),
};

const consistentCharacter: FlowRecipe = {
  id: "consistent-character",
  title: "Consistent character",
  description: "One character or mascot, kept the same across a set of new scenes.",
  createGraph: () =>
    buildRecipeGraph({
      note: "Pick a clear picture of your character in the Image node. The Prompt writes the scenes; every image uses your picture as its reference.",
      nodes: [
        { id: "character", kind: "image", title: "Your character", data: { source: { kind: "none" } } },
        { id: "theme", kind: "text", title: "Theme", data: { text: "Getting ready for a cozy winter weekend." } },
        {
          id: "scenes",
          kind: "prompt",
          title: "Scenes",
          data: {
            instruction:
              "Write one-sentence image descriptions of the same character from the reference image in different moments of this theme. Describe the setting and pose, not the character's looks.",
            listCount: 4,
          },
        },
        { id: "pictures", kind: "generate", title: "Character scenes", data: {} },
        { id: "pictures-out", kind: "output", data: { name: "Character set" } },
      ],
      edges: [
        wire({ source: "theme", target: "scenes", type: "text" }),
        wire({ source: "scenes", target: "pictures", type: "text" }),
        wire({ source: "character", target: "pictures", type: "image" }),
        wire({ source: "pictures", target: "pictures-out", type: "image", targetHandle: "items" }),
      ],
    }),
};

const heroBanner: FlowRecipe = {
  id: "hero-banner",
  title: "Hero banner",
  description: "A headline and a matching picture, cropped to 1200 × 600 with your logo and the headline on it.",
  createGraph: () =>
    buildRecipeGraph({
      note: "Change the brief and press Run flow. Compose puts your brand's logo in a corner and the headline on the picture; change both on the Compose node.",
      nodes: [
        { id: "brief", kind: "text", data: { text: "Winter sale: 20% off every jacket through Sunday." } },
        { id: "brand", kind: "brand", data: {} },
        {
          id: "headline",
          kind: "prompt",
          title: "Headline",
          data: { instruction: "Write one email headline under 40 characters. Only the headline." },
        },
        {
          id: "picture-prompt",
          kind: "prompt",
          title: "Picture idea",
          data: {
            instruction:
              "Describe in one sentence a photo for this email's hero image. Leave empty space for a headline. No text in the photo.",
          },
        },
        { id: "picture", kind: "generate", title: "Hero picture", data: {} },
        { id: "crop", kind: "resize", data: { preset: "hero", focus: "center" } },
        { id: "banner", kind: "compose", data: { logoCorner: "top-left", textPosition: "bottom", textColor: "white" } },
        { id: "banner-out", kind: "output", data: { name: "Hero banner" } },
      ],
      edges: [
        wire({ source: "brief", target: "headline", type: "text" }),
        wire({ source: "brand", target: "headline", type: "brand" }),
        wire({ source: "brief", target: "picture-prompt", type: "text" }),
        wire({ source: "picture-prompt", target: "picture", type: "text" }),
        wire({ source: "brand", target: "picture", type: "brand" }),
        wire({ source: "picture", target: "crop", type: "image" }),
        wire({ source: "crop", target: "banner", type: "image" }),
        wire({ source: "headline", target: "banner", type: "text" }),
        wire({ source: "brand", target: "banner", type: "brand" }),
        wire({ source: "banner", target: "banner-out", type: "image", targetHandle: "items" }),
      ],
    }),
};

const cleanProductShot: FlowRecipe = {
  id: "clean-product-shot",
  title: "Clean product shot",
  description: "Your product on a plain studio background, cropped square for a product block.",
  createGraph: () =>
    buildRecipeGraph({
      note: "Pick your product photo in the Image node and press Run flow. Change the background in the Text node.",
      nodes: [
        { id: "product", kind: "image", title: "Your product", data: { source: { kind: "none" } } },
        {
          id: "studio",
          kind: "text",
          title: "Studio",
          data: {
            text: "The product from the reference photo alone on a plain light gray seamless background, soft studio light, centered, sharp focus.",
          },
        },
        { id: "shot", kind: "generate", title: "Studio shot", data: {} },
        { id: "square", kind: "resize", data: { preset: "square", focus: "center" } },
        { id: "shot-out", kind: "output", data: { name: "Product shot" } },
      ],
      edges: [
        wire({ source: "studio", target: "shot", type: "text" }),
        wire({ source: "product", target: "shot", type: "image" }),
        wire({ source: "shot", target: "square", type: "image" }),
        wire({ source: "square", target: "shot-out", type: "image", targetHandle: "items" }),
      ],
    }),
};

export const FLOW_RECIPES: FlowRecipe[] = [
  campaignCopyKit,
  productInPoses,
  consistentCharacter,
  heroBanner,
  cleanProductShot,
];

export function findFlowRecipe(recipeId: string): FlowRecipe | undefined {
  return FLOW_RECIPES.find((recipe) => recipe.id === recipeId);
}
