import type { AddSectionOperation, Operation } from "../operations/ops";
import { IMAGE_ASPECTS, type Block, type ImageAspect, type ImageBlock, type ImageFocalPoint } from "../schema/blocks";
import { assessImageFit, getHasSafeZoneSize, type ImageSafeZone, type RegionBox } from "../render/safe-zone";
import { getFocalCropRect, type FocalCropRect } from "../render/focal-crop";
import { getActiveImageCrop, getShapeCropAspect } from "../render/shape-crop";

/*
  PRODUCT SHOTS ARE CROPPED IN TO THE PRODUCT. A shop's product shot is
  often a small product in the middle of a plain studio backdrop: batch 04's
  Allbirds photos are 1024 px squares with the shoe across a band a third
  of the height. Shown whole, the hero was a square that was two thirds
  white, and the tiles under it were tall white cards with a shoe in the
  middle.

  When the host knows a photo's backdrop is plain (`plainBackdropSrcs`: on
  the MCP path, from the photo's fingerprint) and its safe zone knows where
  the product is, the photo is shown at the tightest aspect preset that
  keeps the whole product, with a small margin, cropped around the
  product's middle. It is the same aspect crop every template uses (CSS on
  the canvas, the image proxy on export), so the crop tool still opens on
  the whole picture.

  Left alone:
  - a photo with no plain backdrop, no safe zone or no product box, or with
    a face in it (a person is never a product shot);
  - a shaped photo (its shape fixes its proportion), a fill-row photo (its
    row does) and a photo with a crop the person saved;
  - a crop that would cut words, a face or a logo printed on the shot
    (assessImageFit), or that would save less than MIN_SAVING of the frame;
  - a section where any photo is left alone: tiles in one section share
    one proportion, so a row stays level.
*/

/*
  Space kept around the product on each side, as a fraction of the image.
*/
const PRODUCT_MARGIN = 0.04;

/*
  A crop must take away at least this share of the frame shown now.
*/
const MIN_SAVING = 0.25;

const ASPECT_RATIOS: Record<ImageAspect, number> = {
  "1:1": 1,
  "4:5": 4 / 5,
  "4:3": 4 / 3,
  "3:2": 3 / 2,
  "16:9": 16 / 9,
};

function getIsPhoto(block: Block): block is ImageBlock {
  return block.type === "image" && block.properties.divider === undefined && block.properties.role !== "logo";
}

function unionOf(boxes: readonly RegionBox[]): RegionBox | null {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/*
  The window CSS shows before the image's size is known (object-position
  at the focal point's own percentages): a crop has to keep the product in
  both readings, as assessImageFit does for text.
*/
function getCssWindow(window: FocalCropRect, focalPoint: ImageFocalPoint): FocalCropRect {
  return {
    ...window,
    x: Math.min(Math.max(focalPoint.x, 0), 1) * (1 - window.width),
    y: Math.min(Math.max(focalPoint.y, 0), 1) * (1 - window.height),
  };
}

function getDoesWindowKeep(window: FocalCropRect, box: RegionBox): boolean {
  const epsilon = 1e-6;
  return (
    box.x - PRODUCT_MARGIN >= window.x - epsilon &&
    box.y - PRODUCT_MARGIN >= window.y - epsilon &&
    box.x + box.width + PRODUCT_MARGIN <= window.x + window.width + epsilon &&
    box.y + box.height + PRODUCT_MARGIN <= window.y + window.height + epsilon
  );
}

interface ProductShot {
  image: ImageBlock;
  safeZone: ImageSafeZone;
  product: RegionBox;
  focalPoint: ImageFocalPoint;
  imageRatio: number;
  shownArea: number;
}

function readProductShot({
  image,
  safeZones,
  plainBackdropSrcs,
}: {
  image: ImageBlock;
  safeZones: ReadonlyMap<string, ImageSafeZone>;
  plainBackdropSrcs: ReadonlySet<string>;
}): ProductShot | null {
  const { properties } = image;
  const safeZone = safeZones.get(properties.src);
  if (
    !plainBackdropSrcs.has(properties.src) ||
    safeZone === undefined ||
    !getHasSafeZoneSize(safeZone) ||
    safeZone.isPhoto === false ||
    safeZone.regions.faces.length > 0 ||
    properties.shape !== undefined ||
    properties.shapeCorners !== undefined ||
    properties.fillRow !== undefined ||
    getActiveImageCrop(properties) !== null
  ) {
    return null;
  }
  const product = unionOf(safeZone.regions.subject);
  if (product === null) return null;
  const imageRatio = safeZone.width / safeZone.height;
  const focalPoint = { x: product.x + product.width / 2, y: product.y + product.height / 2 };
  const shownRatio = getShapeCropAspect(properties)?.ratio ?? imageRatio;
  const shown = getFocalCropRect({ imageRatio, cropRatio: shownRatio, focalPoint: properties.focalPoint ?? focalPoint });
  return { image, safeZone, product, focalPoint, imageRatio, shownArea: shown.width * shown.height };
}

/*
  The window an aspect shows of one shot, or null when it would cut the
  product, its margin or anything printed on it, or save too little.
*/
function getAspectWindow({ shot, aspect }: { shot: ProductShot; aspect: ImageAspect }): FocalCropRect | null {
  const window = getFocalCropRect({ imageRatio: shot.imageRatio, cropRatio: ASPECT_RATIOS[aspect], focalPoint: shot.focalPoint });
  const isKept =
    getDoesWindowKeep(window, shot.product) && getDoesWindowKeep(getCssWindow(window, shot.focalPoint), shot.product);
  if (!isKept || window.width * window.height > shot.shownArea * (1 - MIN_SAVING)) return null;
  const fit = assessImageFit({
    properties: { ...shot.image.properties, aspect, focalPoint: shot.focalPoint },
    safeZone: shot.safeZone,
  });
  return fit.fit === "ok" ? window : null;
}

function cropSection(op: AddSectionOperation, read: (image: ImageBlock) => ProductShot | null): AddSectionOperation {
  const images = (op.children ?? []).filter(getIsPhoto);
  if (images.length === 0) return op;
  const shots = images.map(read);
  if (shots.some((shot) => shot === null)) return op;
  const productShots = shots as ProductShot[];
  if (new Set(images.map((image) => image.properties.aspect ?? "")).size > 1) return op;
  let best: { aspect: ImageAspect; largestArea: number } | null = null;
  for (const aspect of IMAGE_ASPECTS) {
    const windows = productShots.map((shot) => getAspectWindow({ shot, aspect }));
    if (windows.some((window) => window === null)) continue;
    const largestArea = Math.max(...(windows as FocalCropRect[]).map((window) => window.width * window.height));
    if (best === null || largestArea < best.largestArea) best = { aspect, largestArea };
  }
  if (best === null) return op;
  const { aspect } = best;
  const focalById = new Map(productShots.map((shot) => [shot.image.id, shot.focalPoint] as const));
  return {
    ...op,
    children: (op.children ?? []).map((block) => {
      const focalPoint = focalById.get(block.id);
      return focalPoint === undefined || block.type !== "image"
        ? block
        : ({ ...block, properties: { ...block.properties, aspect, focalPoint } } as Block);
    }),
  };
}

export function cropPlainBackdropsToSubject({
  ops,
  safeZones,
  plainBackdropSrcs,
}: {
  ops: readonly Operation[];
  safeZones: ReadonlyMap<string, ImageSafeZone>;
  /*
    Photos the host knows sit on a plain backdrop.
  */
  plainBackdropSrcs: ReadonlySet<string>;
}): Operation[] {
  if (plainBackdropSrcs.size === 0) return [...ops];
  const read = (image: ImageBlock): ProductShot | null => readProductShot({ image, safeZones, plainBackdropSrcs });
  return ops.map((op) => (op.name === "addSection" && op.children !== undefined ? cropSection(op, read) : op));
}
