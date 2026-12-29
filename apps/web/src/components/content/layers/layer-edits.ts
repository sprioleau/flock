import type { LayerShape } from "@flock/email-sdk";
import type { GraphicFontFace } from "@/lib/graphics/font-face";
import { getLayersFrame, turnLayers, type LayersFrame } from "@/lib/graphics/layers/geometry";
import { keepTopEdge, type ArtLayer, type LayeredArt, type LayerFont, type ShapeLayer, type TextLayer } from "@/lib/graphics/layers/recipe";
import { isOpenShape, LAYER_SHAPE_LABELS } from "@/lib/graphics/layers/shapes";
import { getFontKey, measureTextHeight, type LayerFonts } from "@/lib/graphics/layers/text";

/*
  What the layer editor's buttons do to the list of layers.
*/

/*
  Every text layer at the height its words need. Heights follow from the
  words and the font, so they are worked out here instead of saved by hand.
*/
export function fitText({ art, fonts }: { art: LayeredArt; fonts: LayerFonts }): LayeredArt {
  let hasChanged = false;
  const layers = art.layers.map((layer) => {
    const face: GraphicFontFace | undefined = layer.type === "text" ? fonts.get(getFontKey(layer)) : undefined;
    if (layer.type !== "text" || face === undefined) {
      return layer;
    }
    const height = measureTextHeight({ layer, face });
    if (height === layer.height) {
      return layer;
    }
    hasChanged = true;
    return keepTopEdge({ before: layer, after: { ...layer, height } });
  });
  return hasChanged ? { ...art, layers } : art;
}

export function updateLayers({ art, ids, update }: { art: LayeredArt; ids: readonly string[]; update: (layer: ArtLayer) => ArtLayer }): LayeredArt {
  return { ...art, layers: art.layers.map((layer) => (ids.includes(layer.id) ? update(layer) : layer)) };
}

export function replaceLayers({ art, layers }: { art: LayeredArt; layers: readonly ArtLayer[] }): LayeredArt {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  return { ...art, layers: art.layers.map((layer) => byId.get(layer.id) ?? layer) };
}

/*
  A layer with everything it moves with.
*/
export function getGroupIds({ art, id }: { art: LayeredArt; id: string }): string[] {
  const group = art.layers.find((layer) => layer.id === id)?.group ?? null;
  return group === null ? [id] : art.layers.filter((layer) => layer.group === group && !layer.isLocked).map((layer) => layer.id);
}

function createId({ art, stem }: { art: LayeredArt; stem: string }): string {
  const taken = new Set(art.layers.flatMap((layer) => [layer.id, layer.group]));
  let count = 1;
  while (taken.has(`${stem}-${count}`)) {
    count += 1;
  }
  return `${stem}-${count}`;
}

const BASE = { rotation: 0, opacity: 1, shadow: "none", isFlipped: false, isHidden: false, isLocked: false, group: null } as const;

function center({ art, width, height }: { art: LayeredArt; width: number; height: number }) {
  return { x: Math.round((art.width - width) / 2), y: Math.round((art.height - height) / 2), width, height };
}

const SHAPE_SIZES: Record<LayerShape, { width: number; height: number }> = {
  box: { width: 180, height: 80 },
  ellipse: { width: 120, height: 120 },
  heart: { width: 80, height: 74 },
  star: { width: 100, height: 100 },
  burst: { width: 130, height: 130 },
  arch: { width: 0, height: 40 },
  dip: { width: 0, height: 40 },
  wave: { width: 0, height: 40 },
  tape: { width: 110, height: 34 },
  arrow: { width: 100, height: 80 },
  line: { width: 180, height: 16 },
};

export function createShapeLayer({ art, shape, fill }: { art: LayeredArt; shape: LayerShape; fill: string }): ShapeLayer {
  const size = SHAPE_SIZES[shape];
  /*
    An edge shape spans the picture and sits on the edge it is for.
  */
  const isEdge = size.width === 0;
  const scale = isEdge ? 1 : Math.min(1, (art.width * 0.8) / size.width, (art.height * 0.8) / size.height);
  const width = isEdge ? art.width : Math.round(size.width * scale);
  const height = Math.min(art.height, Math.round(size.height * scale));
  const box = center({ art, width, height });
  return {
    ...BASE,
    ...box,
    ...(isEdge ? { x: 0, y: shape === "dip" ? 0 : art.height - height } : {}),
    id: createId({ art, stem: shape }),
    name: LAYER_SHAPE_LABELS[shape],
    type: "shape",
    shape,
    fill,
    stroke: "#ffffff",
    strokeWidth: isOpenShape(shape) ? 4 : 0,
    isDashed: false,
    radius: shape === "box" ? 10 : 0,
  };
}

export function createTextLayer({ art, font, fill }: { art: LayeredArt; font: LayerFont; fill: string }): TextLayer {
  const size = Math.max(14, Math.min(32, Math.round(art.height / 4)));
  return {
    ...BASE,
    ...center({ art, width: Math.min(240, Math.round(art.width * 0.8)), height: Math.ceil(size * 1.2) }),
    id: createId({ art, stem: "text" }),
    name: "Text",
    type: "text",
    text: "Your words",
    font,
    weight: 700,
    size,
    lineHeight: 1.2,
    letterSpacing: 0,
    align: "center",
    fill,
  };
}

export function createImageLayer({ art, src, natural }: { art: LayeredArt; src: string; natural: { width: number; height: number } }): ArtLayer {
  const scale = Math.min(1, (art.width * 0.6) / natural.width, (art.height * 0.8) / natural.height);
  return {
    ...BASE,
    ...center({ art, width: Math.round(natural.width * scale), height: Math.round(natural.height * scale) }),
    id: createId({ art, stem: "photo" }),
    name: "Photo",
    type: "image",
    src,
    shape: "box",
    stroke: "#ffffff",
    strokeWidth: 0,
    isDashed: false,
    radius: 0,
  };
}

/*
  A picture to start from: the photo that is already in the email with room
  to add things on top, or a tilted sign.
*/
export function createStarterArt({
  photo,
  font,
  color,
  onColor,
}: {
  photo: { src: string; width: number; height: number; alt?: string } | null;
  font: LayerFont;
  color: string;
  onColor: string;
}): LayeredArt {
  if (photo !== null) {
    const width = Math.max(16, Math.min(600, Math.round(photo.width)));
    const art: LayeredArt = { kind: "layers", version: 1, width, height: Math.min(2400, Math.max(16, Math.round((width * photo.height) / photo.width))), background: "transparent", layers: [] };
    const layer = createImageLayer({ art, src: photo.src, natural: photo });
    return { ...art, layers: [{ ...layer, x: 0, y: 0, width: art.width, height: art.height, name: "Photo", isLocked: true, ...(photo.alt ? { alt: photo.alt.slice(0, 300) } : {}) }] };
  }
  const art: LayeredArt = { kind: "layers", version: 1, width: 560, height: 170, background: "transparent", layers: [] };
  const sign: ArtLayer = { ...createShapeLayer({ art, shape: "box", fill: color }), id: "sign", name: "Sign", group: "sign-group", x: 40, y: 30, width: 480, height: 110, radius: 16 };
  const words: ArtLayer = { ...createTextLayer({ art, font, fill: onColor }), id: "sign-text", name: "Sign text", group: "sign-group", text: "Your offer", size: 56, x: 40, y: 51, width: 480, height: 68 };
  const layers = [sign, words];
  return { ...art, layers: turnLayers({ layers, frame: getLayersFrame(layers)!, degrees: -3 }) };
}

export function duplicateLayers({ art, ids }: { art: LayeredArt; ids: readonly string[] }): { art: LayeredArt; ids: string[] } {
  let next = art;
  const groups = new Map<string, string>();
  const made: string[] = [];
  for (const layer of art.layers.filter(({ id }) => ids.includes(id))) {
    const id = createId({ art: next, stem: layer.id.replace(/-\d+$/, "") });
    if (layer.group !== null && !groups.has(layer.group)) {
      groups.set(layer.group, createId({ art: next, stem: "group" }));
    }
    next = { ...next, layers: [...next.layers, { ...layer, id, group: layer.group === null ? null : groups.get(layer.group)!, x: layer.x + 14, y: layer.y + 14, isLocked: false }] };
    made.push(id);
  }
  return { art: next, ids: made };
}

export function groupLayers({ art, ids }: { art: LayeredArt; ids: readonly string[] }): LayeredArt {
  const group = createId({ art, stem: "group" });
  return updateLayers({ art, ids, update: (layer) => ({ ...layer, group }) });
}

/*
  One step toward the front (1) or the back (-1), keeping the picked layers
  in order.
*/
export function moveLayers({ art, ids, by }: { art: LayeredArt; ids: readonly string[]; by: 1 | -1 }): LayeredArt {
  const layers = [...art.layers];
  const picked = layers.filter(({ id }) => ids.includes(id));
  for (const layer of by === 1 ? picked.reverse() : picked) {
    const from = layers.indexOf(layer);
    const neighbor = layers[from + by];
    if (neighbor === undefined || ids.includes(neighbor.id)) {
      continue;
    }
    layers.splice(from, 1);
    layers.splice(from + by, 0, layer);
  }
  return { ...art, layers };
}

export function canMoveLayers({ art, ids, by }: { art: LayeredArt; ids: readonly string[]; by: 1 | -1 }): boolean {
  return moveLayers({ art, ids, by }).layers.some((layer, index) => layer.id !== art.layers[index]!.id);
}

/*
  Lines the selection up with the picture's middle.
*/
export function centerLayers({ art, ids, axis }: { art: LayeredArt; ids: readonly string[]; axis: "x" | "y" }): LayeredArt {
  const frame: LayersFrame | null = getLayersFrame(art.layers.filter(({ id }) => ids.includes(id)));
  if (frame === null) {
    return art;
  }
  const by = axis === "x" ? art.width / 2 - frame.centerX : art.height / 2 - frame.centerY;
  return updateLayers({ art, ids, update: (layer) => ({ ...layer, [axis]: layer[axis] + by }) });
}
