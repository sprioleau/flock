import {
  getAreShapeCornersEqual,
  getEffectiveShapeRotation,
  getImageShapeCorners,
  nextShapeRotation,
  rotateCorners,
  toShapeRotation,
  cornersToTuple,
  tupleToCorners,
  type ImageBlock,
  type ImageShape,
  type ImageShapeCorners,
  type ImageShapeRotation,
} from "@flock/email-sdk";

/*
  Pure edits behind the image panel's Shape controls (ImageShapeField).
  Each returns the patch to commit, always naming all three shape keys so a
  key set to undefined is cleared (see useCommitBlockProperties).
*/

export type ImageShapeChoice = ImageShape | "rectangle";

export interface ImageShapePatch {
  shape: ImageShape | undefined;
  shapeRotation: number | undefined;
  shapeCorners: ImageShapeCorners | undefined;
}

export interface ShapeSizing {
  /*
    The image's corner radius in px (the block's, or the theme's).
  */
  cornerRadius: number;
  /*
    The width the image shows at, so a px corner radius can be read as a
    roundness.
  */
  displayWidth: number;
}

type ShapeProperties = ImageBlock["properties"];

/*
  A preset starts fresh: its own corners, the right way up.
*/
export function presetShapePatch(choice: ImageShapeChoice): ImageShapePatch {
  return { shape: choice === "rectangle" ? undefined : choice, shapeRotation: undefined, shapeCorners: undefined };
}

/*
  Back to the shape's own corners, still turned the way it was: what Reset
  and pressing a custom shape's own preset do.
*/
export function resetShapePatch(properties: ShapeProperties): ImageShapePatch {
  return { shape: properties.shape, shapeRotation: properties.shapeRotation, shapeCorners: undefined };
}

/*
  Fine-tuned corners are stored as shown, so a quarter turn turns them too;
  the rotation itself still turns the proportion of a shape that has one.
*/
export function rotateShapePatch(properties: ShapeProperties): ImageShapePatch {
  const rotation = nextShapeRotation(properties.shapeRotation);
  return {
    shape: properties.shape,
    /*
      Without a shape there is no proportion to turn, so nothing is stored.
    */
    shapeRotation: rotation === 0 || properties.shape === undefined ? undefined : rotation,
    shapeCorners:
      properties.shapeCorners === undefined
        ? undefined
        : tupleToCorners(rotateCorners(cornersToTuple(properties.shapeCorners), 90)),
  };
}

/*
  Can a quarter turn change anything? Not on a rectangle or a shape that
  looks the same every way round, unless its corners are fine-tuned.
*/
export function getCanRotateShape(properties: ShapeProperties): boolean {
  if (properties.shapeCorners !== undefined) {
    const [topLeft, topRight, bottomRight, bottomLeft] = cornersToTuple(properties.shapeCorners);
    return !(topLeft === topRight && topRight === bottomRight && bottomRight === bottomLeft);
  }
  if (properties.shape === undefined) {
    return false;
  }
  return getEffectiveShapeRotation({ ...properties, shapeRotation: 90 }) !== 0;
}

/*
  The rotation shown beside the rotate button.
*/
export function getShapeRotation(properties: ShapeProperties): ImageShapeRotation {
  return toShapeRotation(properties.shapeRotation);
}

export function getShownShapeCorners(properties: ShapeProperties, sizing: ShapeSizing): ImageShapeCorners {
  return getImageShapeCorners({ properties, ...sizing });
}

/*
  One corner dragged to `value`. The shape turns "Custom" (its corners are
  stored), unless the corners land back exactly on the preset's own.
*/
export function cornerShapePatch({
  properties,
  corner,
  value,
  sizing,
}: {
  properties: ShapeProperties;
  corner: keyof ImageShapeCorners;
  value: number;
  sizing: ShapeSizing;
}): ImageShapePatch {
  const next: ImageShapeCorners = {
    ...getShownShapeCorners(properties, sizing),
    [corner]: Math.round(Math.min(Math.max(value, 0), 100)),
  };
  const presetCorners = getShownShapeCorners({ ...properties, shapeCorners: undefined }, sizing);
  return {
    shape: properties.shape,
    shapeRotation: properties.shapeRotation,
    shapeCorners: getAreShapeCornersEqual(next, presetCorners) ? undefined : next,
  };
}
