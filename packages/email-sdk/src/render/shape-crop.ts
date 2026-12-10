import type { ImageAspect, ImageBlock, ImageCrop, ImageFocalPoint, ImageShape } from "../schema/blocks";
import type { EmailDocument } from "../store/document";
import { resolveFocalPoint } from "./focal-crop";

/*
  Automatic crops for shaped images.

  A shape is only a border-radius, so it draws true only on an image of the
  right proportions: a circle on a portrait photo is an egg, and an arch on
  a landscape photo flattens into a lozenge (its two half-width corners get
  scaled down to fit the short edge). Email clients cannot crop, so the
  image itself has to arrive at the right proportions.

  The aspect each shape needs:
  - circle: 1:1, the only proportion that is round.
  - arch-top / arch-bottom: 4:5. The half-circle edge takes half the width
    in height, so anything at least that tall draws a true arch; a 4:5
    portrait leaves a body below the curve, like an arched window.
  - pill: none. Fully rounded ends draw a stadium at any proportion, so a
    pill never distorts.
  - leaf, leaf-mirrored, tab, drop, soft: none. Their corners are sized
    relative to the image (see ./image-shape), so they read at any
    proportion.

  A shape turned a quarter (shapeRotation 90 or 270) turns its proportion
  too: an arch on its side asks for the landscape 4:3, the nearest preset
  the image proxy cuts (a true 5:4 would need a free ratio, which the
  pipeline reserves for fill-row crops).

  Nothing is stored. A shaped image with no crop of its own gets its
  centred crop where it is shown: the renderer holds the proportion with
  CSS (the editor canvas and clients that support it), and
  applyShapeCrops points the src at a cropped copy for export and send.
  The block keeps its original src, so the crop tool still opens on the
  whole image and a crop the user saves always wins.

  An image with no shape can ask for a proportion of its own with `aspect`
  (a grid or mosaic tile, so tiles from photos of different proportions
  line up). It takes the same path: CSS on the canvas, a cropped copy on
  export. A shape that needs a proportion wins over it.

  An image in a multi-column row can also fill the row's height
  (`fillRow`): the editor measures the row and stores the ratio, which has
  no preset, so the proxy is given the ratio itself. It wins over
  `aspect` and over a crop the user saved (it is cut from the cropped
  picture), but not over a shape.

  Every one of these crops is placed around the image's focal point (see
  ./focal-crop), not simply centred.
*/

export type ShapeCropPreset = ImageAspect;

export interface ShapeCropAspect {
  /*
    Null for a fill-row crop, whose measured ratio matches no preset.
  */
  preset: ShapeCropPreset | null;
  /*
    Width over height.
  */
  ratio: number;
}

const ASPECT_RATIOS: Record<ImageAspect, number> = {
  "1:1": 1,
  "4:5": 4 / 5,
  "4:3": 4 / 3,
  "3:2": 3 / 2,
  "16:9": 16 / 9,
};

const SHAPE_CROP_ASPECTS: Record<ImageShape, ShapeCropAspect | null> = {
  circle: { preset: "1:1", ratio: 1 },
  "arch-top": { preset: "4:5", ratio: 4 / 5 },
  "arch-bottom": { preset: "4:5", ratio: 4 / 5 },
  pill: null,
  leaf: null,
  "leaf-mirrored": null,
  tab: null,
  drop: null,
  soft: null,
};

const QUARTER_TURNED_ASPECTS: Partial<Record<ImageAspect, ShapeCropAspect>> = {
  "4:5": { preset: "4:3", ratio: 4 / 3 },
};

/*
  The proportion a shape asks for, turned with the shape.
*/
function getShapeAspect(properties: ImageBlock["properties"]): ShapeCropAspect | null {
  const aspect = properties.shape === undefined ? null : SHAPE_CROP_ASPECTS[properties.shape];
  const isQuarterTurned = properties.shapeRotation === 90 || properties.shapeRotation === 270;
  if (aspect === null || !isQuarterTurned || aspect.preset === null) {
    return aspect;
  }
  return QUARTER_TURNED_ASPECTS[aspect.preset] ?? aspect;
}

/*
  The crop record that still applies to an image, or null. A record whose
  cropped file is no longer the block's image is stale (something swapped
  the image) and is ignored.
*/
export function getActiveImageCrop(properties: { src: string; crop?: ImageCrop }): ImageCrop | null {
  const { crop } = properties;
  return crop !== undefined && crop.croppedSrc === properties.src ? crop : null;
}

/*
  The aspect an image should be cropped to, or null when it needs none: a
  crop the user already made (unless the image fills its row), or no shape
  that needs a proportion, no fill and no aspect of its own. A shape's
  proportion wins over fill row, which wins over the image's aspect.
*/
export function getShapeCropAspect(properties: ImageBlock["properties"]): ShapeCropAspect | null {
  const shapeAspect = getShapeAspect(properties);
  const hasSavedCrop = getActiveImageCrop(properties) !== null;
  if (shapeAspect !== null) {
    return hasSavedCrop ? null : shapeAspect;
  }
  /*
    Fill row wins over a crop the user saved: the row decides the
    proportion, and the fill is cut from the cropped picture (src already
    points at it). Before, a saved crop silently switched fill row off while
    the panel still showed it on, so the photo sat at the crop's own
    proportion with a band of white under it.
  */
  const fillRatio = properties.fillRow?.ratio;
  if (fillRatio !== undefined) {
    return { preset: null, ratio: fillRatio };
  }
  if (hasSavedCrop) {
    return null;
  }
  return properties.aspect === undefined ? null : { preset: properties.aspect, ratio: ASPECT_RATIOS[properties.aspect] };
}

/*
  Does the image's shape hold a proportion of its own (circle, arch), so
  fill row cannot apply to it? The panel says so instead of showing a fill
  that is not happening.
*/
export function getDoesShapeOverrideFillRow(properties: ImageBlock["properties"]): boolean {
  return properties.shape !== undefined && SHAPE_CROP_ASPECTS[properties.shape] !== null;
}

/*
  Is the image cropped to its row's measured height? Only when no shape
  overrides it and the row has a ratio (measured, or estimated on export).
*/
export function getIsFillingRow(properties: ImageBlock["properties"]): boolean {
  const aspect = getShapeCropAspect(properties);
  return aspect !== null && aspect.preset === null;
}

/*
  Returns the URL of `src` cropped to `ratio` (width over height; `preset`
  names it when it is one) around `focalPoint`, or null when it cannot
  (the caller decides which sources it can crop and signs the URL).
  `displayWidth` is the block's width, when it has one, so the copy can be
  sized for it.
*/
export type ShapeCropSrcResolver = (args: {
  src: string;
  preset: ShapeCropPreset | null;
  ratio: number;
  focalPoint: ImageFocalPoint;
  displayWidth: number | undefined;
}) => string | null;

/*
  A copy of the document in which every shaped image that needs a crop
  shows its centred crop. Blocks without one are shared, not copied.
*/
export function applyShapeCrops(document: EmailDocument, resolveSrc: ShapeCropSrcResolver): EmailDocument {
  const next: EmailDocument = { ...document };
  for (const block of Object.values(document)) {
    if (block.type !== "image") {
      continue;
    }
    const aspect = getShapeCropAspect(block.properties);
    if (aspect === null) {
      continue;
    }
    const croppedSrc = resolveSrc({
      src: block.properties.src,
      preset: aspect.preset,
      ratio: aspect.ratio,
      focalPoint: resolveFocalPoint(block.properties),
      displayWidth: block.properties.width,
    });
    if (croppedSrc !== null && croppedSrc !== block.properties.src) {
      next[block.id] = { ...block, properties: { ...block.properties, src: croppedSrc } };
    }
  }
  return next;
}
