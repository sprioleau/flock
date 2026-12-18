import type { Operation } from "../operations/ops";
import type { Block, ImageBlock } from "../schema/blocks";
import type { EmailDocument } from "../store/document";
import { assessImageFit, type ImageSafeZone, type KeepRegionKind } from "../render/safe-zone";
import { getImageShapeCornerSpec } from "../render/image-shape";
import { getShapeCropAspect } from "../render/shape-crop";

/*
  THE CROP GUARD. Before a mask or crop is shown, its image's safe zone
  (render/safe-zone) is checked:

  1. It keeps every text, face and logo box: unchanged, except that an
     image with no focal point of its own takes the analysed one.
  2. It keeps them once the crop slides: the focal point moves there.
  3. Nothing keeps them and the image has a shape: the shape goes and the
     image is shown whole with rounded corners (FALLBACK_CORNER_RADIUS),
     then checked again in case a tile proportion still crops it.
  4. Otherwise it is left as it is and reported as clipping: a grid tile
     keeps its proportion so the grid still lines up. The lead photo's
     16:9 banner crop refuses instead (actions/lead-image-proportion).

  Only property values that already exist are written (focalPoint, shape,
  borderRadius), so a guarded block renders in any client and saves
  through any backend.
*/

export const FALLBACK_CORNER_RADIUS = 16;

export type ImageGuardOutcome = "unchanged" | "shifted" | "rounded" | "clips";

export interface GuardedImage {
  properties: ImageBlock["properties"];
  outcome: ImageGuardOutcome;
  /*
    What still gets cut, for "clips".
  */
  region?: KeepRegionKind;
}

function getHasMaskOrCrop(properties: ImageBlock["properties"]): boolean {
  return getShapeCropAspect(properties) !== null || getImageShapeCornerSpec(properties) !== null;
}

function withoutShape(properties: ImageBlock["properties"]): ImageBlock["properties"] {
  const { shape: _shape, shapeRotation: _rotation, shapeCorners: _corners, ...rest } = properties;
  return { ...rest, borderRadius: Math.max(properties.borderRadius ?? 0, FALLBACK_CORNER_RADIUS) };
}

function settle(properties: ImageBlock["properties"], safeZone: ImageSafeZone): GuardedImage {
  const fit = assessImageFit({ properties, safeZone });
  if (fit.fit === "shift") {
    return { properties: { ...properties, focalPoint: fit.focalPoint }, outcome: "shifted" };
  }
  if (fit.fit === "ok") {
    if (properties.focalPoint === undefined && safeZone.focalPoint !== undefined && getShapeCropAspect(properties) !== null) {
      return { properties: { ...properties, focalPoint: safeZone.focalPoint }, outcome: "shifted" };
    }
    return { properties, outcome: "unchanged" };
  }
  return { properties, outcome: "clips", region: fit.region };
}

export function guardImageCrop({
  properties,
  safeZone,
}: {
  properties: ImageBlock["properties"];
  safeZone: ImageSafeZone | undefined;
}): GuardedImage {
  if (safeZone === undefined || !getHasMaskOrCrop(properties)) {
    return { properties, outcome: "unchanged" };
  }
  const first = settle(properties, safeZone);
  if (first.outcome !== "clips" || (properties.shape === undefined && properties.shapeCorners === undefined)) {
    return first;
  }
  const rounded = settle(withoutShape(properties), safeZone);
  return rounded.outcome === "clips" ? rounded : { ...rounded, outcome: "rounded" };
}

function guardBlock(block: Block, lookup: (src: string) => ImageSafeZone | undefined): Block {
  if (block.type !== "image" || block.properties.divider !== undefined || block.properties.role === "logo") {
    return block;
  }
  const guarded = guardImageCrop({ properties: block.properties, safeZone: lookup(block.properties.src) });
  return guarded.outcome === "unchanged" ? block : { ...block, properties: guarded.properties };
}

/*
  The guard over every image an addSection op brings in.
*/
export function guardOperationImageCrops({
  ops,
  safeZones,
}: {
  ops: readonly Operation[];
  safeZones: ReadonlyMap<string, ImageSafeZone>;
}): Operation[] {
  if (safeZones.size === 0) return [...ops];
  function lookup(src: string): ImageSafeZone | undefined {
    return safeZones.get(src);
  }
  return ops.map((op) => {
    if (op.name !== "addSection" || op.children === undefined) return op;
    const children = op.children.map((block) => guardBlock(block, lookup));
    return children.every((block, index) => block === op.children?.[index]) ? op : { ...op, children };
  });
}

/*
  The guard over every image in a document. Blocks it leaves alone are
  shared, not copied.
*/
export function guardDocumentImageCrops({
  document,
  safeZones,
}: {
  document: EmailDocument;
  safeZones: ReadonlyMap<string, ImageSafeZone>;
}): EmailDocument {
  const next: EmailDocument = { ...document };
  function lookup(src: string): ImageSafeZone | undefined {
    return safeZones.get(src);
  }
  for (const block of Object.values(document)) {
    const guarded = guardBlock(block, lookup);
    if (guarded !== block) next[block.id] = guarded as EmailDocument[string];
  }
  return next;
}
