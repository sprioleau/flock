import type {
  ImageBlock,
  ImageShape,
  ImageShapeCorners,
  ImageShapeRotation,
} from "../schema/blocks";
import { getShapeCropAspect } from "./shape-crop";

/*
  The parameterised image shape: a radius for each corner of the <img>.

  WHY BORDER-RADIUS. Email clients cannot mask an image: clip-path, masks
  and SVG are stripped by Gmail and ignored by Outlook. What does survive is
  border-radius, one value per corner (`border-radius: a b c d`), in Gmail
  (web and apps), Apple Mail, iOS Mail, Outlook.com, new Outlook and Outlook
  for Mac. Word-engine Outlook on Windows ignores it and shows the plain
  rectangle, the same progressive enhancement the corner radius has always
  been. The elliptical `a / b` form is avoided on purpose: Yahoo and AOL
  drop the whole declaration when it has a slash. So every shape is four
  circular corner radii in px, and anything a corner radius cannot draw (a
  hexagon, a diamond) is not offered.

  THE MODEL. Each corner has a roundness from 0 (square) to 100 (fully
  round). 100 is a radius of half the image's shorter side when its
  proportion is fixed (a shape, aspect or fill-row crop), otherwise half its
  display width. Relative values keep a shape's look at any image size; the
  renderer turns them into px from the image's display width. Where two
  radii on one edge add up to more than the edge, every client (like every
  browser) scales all four down by the same factor, so an overshoot (100 on
  a landscape image whose proportion is not fixed) still draws a clean
  stadium end instead of overflowing.

  A preset names a set of corners; the arches' outer corners keep the
  image's own corner radius ("corner"). shapeRotation turns them clockwise.
  shapeCorners, when set, are the corners as shown and replace the preset.

  COMPATIBILITY. The four original shapes, unturned and not fine-tuned, keep
  the exact markup they always had (resolveImageCornerRadiusCss in
  ./styles): 50% for a circle, 9999px for a pill and a width-hinted arch.
*/

/*
  [top-left, top-right, bottom-right, bottom-left], the CSS order.
*/
export type CornerTuple<T> = readonly [T, T, T, T];

/*
  A preset corner: a roundness, or the image's own corner radius.
*/
export type ImageShapePresetCorner = number | "corner";

export const IMAGE_SHAPE_PRESET_CORNERS: Record<ImageShape, CornerTuple<ImageShapePresetCorner>> = {
  circle: [100, 100, 100, 100],
  pill: [100, 100, 100, 100],
  "arch-top": [100, 100, "corner", "corner"],
  "arch-bottom": ["corner", "corner", 100, 100],
  leaf: [80, 0, 80, 0],
  "leaf-mirrored": [0, 80, 0, 80],
  tab: [100, 0, 0, 0],
  drop: [0, 100, 100, 100],
  soft: [36, 36, 36, 36],
};

/*
  The shapes Flock first shipped, whose markup must never change.
*/
const ORIGINAL_SHAPES: ReadonlySet<ImageShape> = new Set(["circle", "pill", "arch-top", "arch-bottom"]);

/*
  Shapes that look the same every way round: turning them does nothing.
*/
const SYMMETRIC_SHAPES: ReadonlySet<ImageShape> = new Set(["circle", "pill", "soft"]);

export const NO_SHAPE_CORNERS: ImageShapeCorners = { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 };

export function cornersToTuple(corners: ImageShapeCorners): CornerTuple<number> {
  return [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft];
}

export function tupleToCorners([topLeft, topRight, bottomRight, bottomLeft]: CornerTuple<number>): ImageShapeCorners {
  return { topLeft, topRight, bottomRight, bottomLeft };
}

/*
  Turns corners clockwise: a quarter turn moves the top-left corner to the
  top-right, and so on round.
*/
export function rotateCorners<T>(corners: CornerTuple<T>, rotation: number): CornerTuple<T> {
  const quarterTurns = ((Math.round(rotation / 90) % 4) + 4) % 4;
  let turned = corners;
  for (let turn = 0; turn < quarterTurns; turn++) {
    turned = [turned[3], turned[0], turned[1], turned[2]];
  }
  return turned;
}

/*
  The schema holds the rotation to 0, 90, 180 or 270; this narrows a stored
  value to that, treating anything else as upright.
*/
export function toShapeRotation(rotation: number | undefined): ImageShapeRotation {
  return rotation === 90 || rotation === 180 || rotation === 270 ? rotation : 0;
}

export function nextShapeRotation(rotation: number | undefined): ImageShapeRotation {
  return toShapeRotation((toShapeRotation(rotation) + 90) % 360);
}

/*
  The rotation that actually changes how the shape looks: none for a
  symmetric shape, and none once corners are fine-tuned (those are stored
  as shown, so the rotation only turns the proportion).
*/
export function getEffectiveShapeRotation(properties: ImageBlock["properties"]): ImageShapeRotation {
  const { shape, shapeRotation, shapeCorners } = properties;
  if (shape === undefined || shapeCorners !== undefined || SYMMETRIC_SHAPES.has(shape)) {
    return 0;
  }
  return toShapeRotation(shapeRotation);
}

/*
  Is this one of the original one-click cuts, unturned and not fine-tuned
  (or no shape at all)? Those keep their original markup byte for byte.
*/
export function getIsOriginalShapeCut(properties: ImageBlock["properties"]): boolean {
  const { shape, shapeCorners } = properties;
  return (
    shapeCorners === undefined &&
    (shape === undefined || ORIGINAL_SHAPES.has(shape)) &&
    getEffectiveShapeRotation(properties) === 0
  );
}

/*
  The corners as shown, or null for no shape (a plain rectangle with the
  corner radius).
*/
export function getImageShapeCornerSpec(
  properties: ImageBlock["properties"],
): CornerTuple<ImageShapePresetCorner> | null {
  if (properties.shapeCorners !== undefined) {
    return cornersToTuple(properties.shapeCorners);
  }
  if (properties.shape === undefined) {
    return null;
  }
  return rotateCorners(IMAGE_SHAPE_PRESET_CORNERS[properties.shape], getEffectiveShapeRotation(properties));
}

/*
  The length a roundness of 100 is half of: the shorter side when the
  image's proportion is fixed, otherwise the display width.
*/
export function getShapeReferenceLength({
  properties,
  displayWidth,
}: {
  properties: ImageBlock["properties"];
  displayWidth: number;
}): number {
  const ratio = getShapeCropAspect(properties)?.ratio;
  return ratio !== undefined && ratio > 1 ? displayWidth / ratio : displayWidth;
}

function roundnessToPx({ roundness, referenceLength }: { roundness: number; referenceLength: number }): number {
  return Math.round((Math.min(Math.max(roundness, 0), 100) / 100) * (referenceLength / 2));
}

/*
  The four radii in px for a shape that is not an original cut.
*/
export function resolveImageShapeRadiiPx({
  properties,
  cornerRadius,
  displayWidth,
}: {
  properties: ImageBlock["properties"];
  cornerRadius: number;
  displayWidth: number;
}): CornerTuple<number> | null {
  const spec = getImageShapeCornerSpec(properties);
  if (spec === null) {
    return null;
  }
  const referenceLength = getShapeReferenceLength({ properties, displayWidth });
  return spec.map((corner) =>
    corner === "corner" ? Math.max(0, cornerRadius) : roundnessToPx({ roundness: corner, referenceLength }),
  ) as unknown as CornerTuple<number>;
}

export function formatCornerRadiiCss(radii: CornerTuple<number>): string | undefined {
  if (radii.every((radius) => radius === 0)) {
    return undefined;
  }
  if (radii.every((radius) => radius === radii[0])) {
    return `${radii[0]}px`;
  }
  return radii.map((radius) => `${radius}px`).join(" ");
}

/*
  Each corner's roundness as shown, 0 to 100: what the editor's sliders
  start from. A corner that keeps the image's corner radius (no shape, or
  an arch's outer corners) is converted at the given display width.
*/
export function getImageShapeCorners({
  properties,
  cornerRadius,
  displayWidth,
}: {
  properties: ImageBlock["properties"];
  cornerRadius: number;
  displayWidth: number;
}): ImageShapeCorners {
  const spec = getImageShapeCornerSpec(properties) ?? (["corner", "corner", "corner", "corner"] as const);
  const half = getShapeReferenceLength({ properties, displayWidth }) / 2;
  const cornerRoundness = half > 0 ? Math.min(100, Math.round((Math.max(0, cornerRadius) / half) * 100)) : 0;
  return tupleToCorners(
    spec.map((corner) => (corner === "corner" ? cornerRoundness : corner)) as unknown as CornerTuple<number>,
  );
}

/*
  Is a preset (with its rotation) exactly what these corners already are?
  Lets the editor show a preset again when the sliders land back on it.
*/
export function getAreShapeCornersEqual(a: ImageShapeCorners, b: ImageShapeCorners): boolean {
  return (
    a.topLeft === b.topLeft &&
    a.topRight === b.topRight &&
    a.bottomRight === b.bottomRight &&
    a.bottomLeft === b.bottomLeft
  );
}
