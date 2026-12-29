import {
  LAYER_ALIGNMENTS,
  LAYER_SHADOWS,
  LAYER_SHAPES,
  MAX_ART_HEIGHT,
  MAX_ART_WIDTH,
  MAX_LAYER_TEXT_LENGTH,
  MAX_LAYERS,
  MIN_ART_SIDE,
  type LayeredArtPatch,
  type LayerPatch,
} from "@flock/email-sdk";
import { z } from "zod";
import { getLayersFrame, turnLayers } from "./geometry";

/*
  The saved form of layered art. Stored as JSON on the library asset it baked
  (assets.graphicRecipe, beside brand graphics), so the picture can be
  reopened with every word still a word.
*/

const hexSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const urlSchema = z.string().max(4096).regex(/^https?:\/\/\S+$/);

const baseShape = {
  id: z.string().min(1).max(40),
  name: z.string().max(80),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: z.number(),
  opacity: z.number().min(0).max(1),
  shadow: z.enum(LAYER_SHADOWS),
  isFlipped: z.boolean(),
  isHidden: z.boolean(),
  isLocked: z.boolean(),
  group: z.string().max(40).nullable(),
};

const outlineShape = { stroke: hexSchema, strokeWidth: z.number().min(0).max(40), isDashed: z.boolean(), radius: z.number().min(0) };

const shapeLayerSchema = z.object({
  ...baseShape,
  ...outlineShape,
  type: z.literal("shape"),
  shape: z.enum(LAYER_SHAPES),
  fill: z.union([hexSchema, z.literal("none")]),
});
const imageLayerSchema = z.object({
  ...baseShape,
  ...outlineShape,
  type: z.literal("image"),
  src: urlSchema,
  /*
    What the photo shows, kept from the image it came from.
  */
  alt: z.string().max(300).optional(),
  /*
    The outline the photo is cut to. A box is the photo itself.
  */
  shape: z.enum(LAYER_SHAPES),
});
const textLayerSchema = z.object({
  ...baseShape,
  type: z.literal("text"),
  text: z.string().max(MAX_LAYER_TEXT_LENGTH),
  font: z.object({ family: z.string().min(1).max(120), url: urlSchema.optional() }),
  weight: z.number().int().min(100).max(900),
  size: z.number().min(6).max(400),
  lineHeight: z.number().min(0.7).max(3),
  letterSpacing: z.number().min(-20).max(60),
  align: z.enum(LAYER_ALIGNMENTS),
  fill: hexSchema,
});

export const artLayerSchema = z.discriminatedUnion("type", [shapeLayerSchema, imageLayerSchema, textLayerSchema]);

export const layeredArtSchema = z.object({
  kind: z.literal("layers"),
  version: z.literal(1),
  width: z.number().int().min(MIN_ART_SIDE).max(MAX_ART_WIDTH),
  height: z.number().int().min(MIN_ART_SIDE).max(MAX_ART_HEIGHT),
  background: z.union([hexSchema, z.literal("transparent")]),
  /*
    Back to front.
  */
  layers: z.array(artLayerSchema).max(MAX_LAYERS),
});

export type LayeredArt = z.infer<typeof layeredArtSchema>;
export type ArtLayer = z.infer<typeof artLayerSchema>;
export type TextLayer = Extract<ArtLayer, { type: "text" }>;
export type ShapeLayer = Extract<ArtLayer, { type: "shape" }>;
export type ImageLayer = Extract<ArtLayer, { type: "image" }>;
export type LayerFont = TextLayer["font"];

/*
  Convex keeps recipes up to this many characters.
*/
export const MAX_LAYERED_ART_JSON_LENGTH = 24_000;

export function createLayeredArt(size: { width: number; height: number } = { width: 600, height: 400 }): LayeredArt {
  return { kind: "layers", version: 1, ...size, background: "transparent", layers: [] };
}

export function parseLayeredArt(json: string | null | undefined): LayeredArt | null {
  if (json === null || json === undefined) {
    return null;
  }
  try {
    const parsed = layeredArtSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const BASE_DEFAULTS = {
  x: 0,
  y: 0,
  rotation: 0,
  opacity: 1,
  shadow: "none",
  isFlipped: false,
  isHidden: false,
  isLocked: false,
  group: null,
} as const;
const OUTLINE_DEFAULTS = { stroke: "#ffffff", strokeWidth: 0, isDashed: false, radius: 0 } as const;

/*
  A photo's natural size and a text's height are only known once the file is
  read, so a new layer says which of its sides still need measuring.
*/
export type MeasureLayer = (layer: ArtLayer, missing: { width: boolean; height: boolean }) => { width: number; height: number };

export type ApplyLayeredArtPatchResult = { isOk: true; art: LayeredArt } | { isOk: false; message: string };

function toName(id: string): string {
  const words = id.replace(/-+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function describeLayers(art: LayeredArt): string {
  return art.layers.map((layer) => (layer.type === "text" ? `${layer.id} ("${layer.text.replace(/\s+/g, " ").slice(0, 40)}")` : `${layer.id} (${layer.type})`)).join(", ");
}

function createLayer({ patch, font, art }: { patch: LayerPatch; font: LayerFont; art: LayeredArt }): { isOk: true; layer: ArtLayer } | { isOk: false; message: string } {
  if (patch.type === undefined) {
    const known = art.layers.length === 0 ? "The picture has no layers yet." : `Its layers are ${describeLayers(art)}.`;
    return { isOk: false, message: `There is no layer "${patch.id}" to change, and a new one needs a type. ${known}` };
  }
  const base = { ...BASE_DEFAULTS, id: patch.id, name: toName(patch.id), width: 100, height: 100 };
  if (patch.type === "text") {
    if (patch.text === undefined) {
      return { isOk: false, message: `The text layer "${patch.id}" needs its words. Pass text.` };
    }
    return {
      isOk: true,
      layer: { ...base, type: "text", text: patch.text, font, weight: 700, size: 24, lineHeight: 1.2, letterSpacing: 0, align: "center", fill: "#1f1f1f", width: Math.min(300, art.width) },
    };
  }
  if (patch.type === "image") {
    if (patch.src === undefined) {
      return { isOk: false, message: `The image layer "${patch.id}" needs src, an image URL from the library or the document.` };
    }
    return { isOk: true, layer: { ...base, ...OUTLINE_DEFAULTS, type: "image", src: patch.src, shape: "box" } };
  }
  return { isOk: true, layer: { ...base, ...OUTLINE_DEFAULTS, type: "shape", shape: "box", fill: "#1f1f1f" } };
}

const SHARED_KEYS = ["x", "y", "width", "height", "rotation", "opacity", "shadow", "isFlipped", "group"] as const;
const OUTLINE_KEYS = ["shape", "stroke", "strokeWidth", "isDashed", "radius"] as const;
const KEYS_BY_TYPE: Record<ArtLayer["type"], readonly (keyof LayerPatch)[]> = {
  shape: [...SHARED_KEYS, ...OUTLINE_KEYS, "fill"],
  image: [...SHARED_KEYS, ...OUTLINE_KEYS, "src"],
  text: [...SHARED_KEYS, "text", "weight", "size", "lineHeight", "letterSpacing", "align", "fill"],
};

/*
  Sets the fields that mean something for this type and leaves the rest out,
  so a stray radius on a text layer is not an error.
*/
function mergeLayer({ layer, patch }: { layer: ArtLayer; patch: LayerPatch }): ArtLayer {
  const changes: Record<string, unknown> = Object.fromEntries(KEYS_BY_TYPE[layer.type].flatMap((key) => (patch[key] === undefined ? [] : [[key, patch[key]]])));
  if (layer.type === "text" && changes.fill === "none") {
    delete changes.fill;
  }
  if (layer.type === "text" && patch.font !== undefined && patch.font !== layer.font.family) {
    changes.font = { family: patch.font };
  }
  return { ...layer, ...changes } as ArtLayer;
}

export function applyLayeredArtPatch({
  art,
  patch,
  font,
  measure,
}: {
  art: LayeredArt;
  patch: LayeredArtPatch;
  font: LayerFont;
  measure: MeasureLayer;
}): ApplyLayeredArtPatchResult {
  const removed = new Set(patch.removeLayerIds ?? []);
  const unknown = [...removed].find((id) => !art.layers.some((layer) => layer.id === id));
  if (unknown !== undefined) {
    return { isOk: false, message: `There is no layer "${unknown}" to remove. The layers are ${describeLayers(art)}.` };
  }
  const next: LayeredArt = {
    ...art,
    width: patch.width ?? art.width,
    height: patch.height ?? art.height,
    background: patch.background ?? art.background,
    layers: art.layers.filter((layer) => !removed.has(layer.id)),
  };
  for (const layerPatch of patch.layers ?? []) {
    const index = next.layers.findIndex((layer) => layer.id === layerPatch.id);
    const existing = next.layers[index];
    if (existing !== undefined && layerPatch.type !== undefined && layerPatch.type !== existing.type) {
      return { isOk: false, message: `The layer "${existing.id}" is ${existing.type}, so it can't become ${layerPatch.type}. Remove it and add a new id.` };
    }
    let merged: ArtLayer;
    let missing: { width: boolean; height: boolean };
    if (existing === undefined) {
      const created = createLayer({ patch: layerPatch, font, art });
      if (!created.isOk) {
        return created;
      }
      merged = mergeLayer({ layer: created.layer, patch: layerPatch });
      missing = { width: layerPatch.width === undefined, height: layerPatch.height === undefined };
    } else {
      merged = mergeLayer({ layer: existing, patch: layerPatch });
      if (merged.type === "image" && layerPatch.src !== undefined) {
        merged = { ...merged, alt: undefined };
      }
      /*
        A photo made wider keeps its proportions. A swapped photo is read
        again for its own.
      */
      const isResized = layerPatch.width !== undefined || layerPatch.src !== undefined;
      missing = { width: false, height: merged.type === "image" && isResized && layerPatch.height === undefined };
    }
    const measured = { ...merged, ...measure(merged, missing) };
    if (existing === undefined) {
      next.layers.push(measured);
    } else {
      /*
        Text that grows a line grows down from its first line, also when it
        is tilted.
      */
      next.layers[index] = existing.type === "text" && layerPatch.y === undefined && layerPatch.x === undefined ? keepTopEdge({ before: existing, after: measured }) : measured;
    }
  }
  if (next.layers.length > MAX_LAYERS) {
    return { isOk: false, message: `A picture holds up to ${MAX_LAYERS} layers.` };
  }
  for (const { group, degrees } of patch.tilts ?? []) {
    const members = next.layers.filter((layer) => layer.group === group);
    const frame = getLayersFrame(members);
    if (frame === null) {
      return { isOk: false, message: `No layer has the group "${group}". Set group on the layers that tilt together.` };
    }
    const turned = new Map(turnLayers({ layers: members, frame, degrees }).map((layer) => [layer.id, layer]));
    next.layers = next.layers.map((layer) => turned.get(layer.id) ?? layer);
  }
  return { isOk: true, art: next };
}

/*
  Keeps the middle of a tilted layer's top edge in place while its height
  changes.
*/
export function keepTopEdge<Layer extends ArtLayer>({ before, after }: { before: ArtLayer; after: Layer }): Layer {
  const grown = after.height - before.height;
  if (grown === 0 || after.rotation === 0) {
    return after;
  }
  const angle = (after.rotation * Math.PI) / 180;
  return { ...after, x: after.x - (Math.sin(angle) * grown) / 2, y: after.y + (Math.cos(angle) * grown) / 2 - grown / 2 };
}

/*
  What the alt text must carry: what each photo shows, then the words from top
  to bottom.
*/
export function describeLayeredArt(art: LayeredArt): string {
  const photos = art.layers.flatMap((layer) => (layer.type === "image" && !layer.isHidden && layer.opacity > 0 && layer.alt?.trim() ? [layer.alt.trim()] : []));
  const words = art.layers
    .filter((layer): layer is TextLayer => layer.type === "text" && !layer.isHidden && layer.opacity > 0)
    .map((layer) => ({ words: layer.text.replace(/\s+/g, " ").trim(), middle: layer.y + layer.height / 2, left: layer.x, half: layer.size / 2 }))
    .filter(({ words }) => words !== "")
    .sort((a, b) => (Math.abs(a.middle - b.middle) < Math.min(a.half, b.half) ? a.left - b.left : a.middle - b.middle))
    .map(({ words }) => words)
    .join(" ");
  return [...photos, words].filter((part) => part !== "").join(", ");
}

export function nameLayeredArt(art: LayeredArt): string {
  const words = describeLayeredArt(art);
  if (words === "") {
    return "Layered picture";
  }
  return words.length > 60 ? `${words.slice(0, 57).trimEnd()}...` : words;
}
