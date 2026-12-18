import type { AddSectionOperation, Operation } from "../operations/ops";
import type { Block, ImageAspect, ImageBlock } from "../schema/blocks";
import { assessImageFit, type ImageSafeZone } from "../render/safe-zone";

/*
  THE LEAD PHOTO KEEPS A HERO PROPORTION. A lead photo is shown at full
  width and its own proportion, so a banner-shaped source (a site's
  1920 by 492 header strip) turns the hero into a thin letterbox. When the
  host knows a lead photo is wider than MAX_LEAD_IMAGE_ASPECT, it is shown
  at LEAD_IMAGE_ASPECT instead: a crop around the focal point, held with CSS
  on the canvas and cut by the image proxy on export, like every other
  aspect crop (render/shape-crop). The block keeps its original src, so the
  crop tool still opens on the whole picture.

  Only the email's first photo is touched, and only when it fills the
  width on its own: a photo in a column already follows its row (fill-row),
  and a photo with a shape, an aspect or a saved crop already has its
  proportion. A photo whose proportion is unknown is left whole.

  BAKED-IN TEXT. When the photo's safe zone is known (render/safe-zone),
  the banner crop must keep its text, faces and logos: the crop slides to
  keep them when it can, and when no 16:9 window keeps them the photo is
  left whole. A strip with a headline across it stays a strip rather than
  losing the ends of its words.
*/

/*
  Width over height past which a lead photo reads as a strip: a height
  under 0.4 of its width.
*/
export const MAX_LEAD_IMAGE_ASPECT = 2.5;

/*
  The proportion a strip is cropped to: the widest preset the image proxy
  cuts, so as much of a wide picture as possible stays in view.
*/
export const LEAD_IMAGE_ASPECT: ImageAspect = "16:9";

function getIsPhoto(block: Block): block is ImageBlock {
  return (
    block.type === "image" &&
    block.properties.divider === undefined &&
    block.properties.role !== "logo" &&
    !/\blogo$/i.test((block.properties.alt ?? "").trim())
  );
}

function getHasOwnProportion(image: ImageBlock): boolean {
  const { shape, aspect, fillRow, crop } = image.properties;
  return shape !== undefined || aspect !== undefined || fillRow !== undefined || crop !== undefined;
}

export function keepLeadImageProportion({
  ops,
  imageAspects,
  safeZones,
}: {
  ops: readonly Operation[];
  /*
    Known source proportions (width over height) by image src.
  */
  imageAspects: ReadonlyMap<string, number>;
  /*
    Known safe zones by image src.
  */
  safeZones?: ReadonlyMap<string, ImageSafeZone>;
}): Operation[] {
  const leadIndex = ops.findIndex(
    (op) => op.name === "addSection" && (op.children ?? []).some((block) => getIsPhoto(block)),
  );
  if (leadIndex === -1) {
    return [...ops];
  }
  const lead = ops[leadIndex] as AddSectionOperation;
  const topLevelIds = new Set<string>(lead.section.childrenIds as string[]);
  const photo = (lead.children ?? []).find(getIsPhoto);
  const sourceAspect = photo === undefined ? undefined : imageAspects.get(photo.properties.src);
  if (
    photo === undefined ||
    !topLevelIds.has(photo.id) ||
    getHasOwnProportion(photo) ||
    sourceAspect === undefined ||
    sourceAspect <= MAX_LEAD_IMAGE_ASPECT
  ) {
    return [...ops];
  }
  let properties: ImageBlock["properties"] = { ...photo.properties, aspect: LEAD_IMAGE_ASPECT };
  const safeZone = safeZones?.get(photo.properties.src);
  if (safeZone !== undefined) {
    const fit = assessImageFit({ properties, safeZone });
    if (fit.fit === "clips") {
      return [...ops];
    }
    if (fit.fit === "shift") {
      properties = { ...properties, focalPoint: fit.focalPoint };
    } else if (photo.properties.focalPoint === undefined && safeZone.focalPoint !== undefined) {
      properties = { ...properties, focalPoint: safeZone.focalPoint };
    }
  }
  const cropped: AddSectionOperation = {
    ...lead,
    children: (lead.children ?? []).map((block) =>
      block.id === photo.id ? ({ ...photo, properties } as Block) : block,
    ),
  };
  return ops.map((op, index) => (index === leadIndex ? cropped : op));
}
