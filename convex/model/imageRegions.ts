import { v, type Infer } from "convex/values";

/*
  Image safe zones (apps/web/src/lib/image-regions, packages/email-sdk
  render/safe-zone): what one analysis of an image found, stored on the
  asset row and on the brand kit's source images that share its address.

  Every field is ADDITIVE and OPTIONAL. An image without them was never
  analysed (or its analysis failed), and every crop decision then behaves
  exactly as it did before safe zones existed.

  Boxes are fractions (0 to 1) of the image, from its top left.
*/

export const IMAGE_ANALYSIS_VERSION = 1;

export const regionBoxValidator = v.object({
  x: v.number(),
  y: v.number(),
  width: v.number(),
  height: v.number(),
});

export const imageRegionsValidator = v.object({
  text: v.array(regionBoxValidator),
  faces: v.array(regionBoxValidator),
  logo: v.array(regionBoxValidator),
  subject: v.array(regionBoxValidator),
});

export const focalPointValidator = v.object({ x: v.number(), y: v.number() });

/*
  The optional fields, spread into the `assets` table, the asset row
  validator and the brand kit source image validator, so all three stay in
  step (a query whose `returns` lacked one would throw on an analysed row).
  `width` and `height` already exist on source images with the same
  meaning; the spread repeats them harmlessly.
*/
export const imageAnalysisFields = {
  regions: v.optional(imageRegionsValidator),
  focalPoint: v.optional(focalPointValidator),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  /*
    False for a flat color block, a gradient, a pattern or a placeholder:
    an image that is not a photograph of anything. Photo slots skip it when
    a real photo is available.
  */
  isPhoto: v.optional(v.boolean()),
  analysisVersion: v.optional(v.number()),
};

/*
  One analysis, as the web app hands it over.
*/
export const imageAnalysisValidator = v.object({
  regions: imageRegionsValidator,
  focalPoint: v.optional(focalPointValidator),
  width: v.number(),
  height: v.number(),
  isPhoto: v.optional(v.boolean()),
  analysisVersion: v.number(),
});

export type ImageAnalysis = Infer<typeof imageAnalysisValidator>;

const MAX_BOXES_PER_KIND = 8;

function clampFraction(value: number): number {
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 0;
}

/*
  Boxes held inside the image and capped per kind, so a caller cannot store
  an unbounded or nonsensical analysis.
*/
export function normalizeImageAnalysis(analysis: ImageAnalysis): ImageAnalysis {
  function normalizeBoxes(boxes: ImageAnalysis["regions"]["text"]): ImageAnalysis["regions"]["text"] {
    return boxes.slice(0, MAX_BOXES_PER_KIND).flatMap((box) => {
      const x = clampFraction(box.x);
      const y = clampFraction(box.y);
      const width = clampFraction(Math.min(box.width, 1 - x));
      const height = clampFraction(Math.min(box.height, 1 - y));
      return width > 0 && height > 0 ? [{ x, y, width, height }] : [];
    });
  }
  return {
    regions: {
      text: normalizeBoxes(analysis.regions.text),
      faces: normalizeBoxes(analysis.regions.faces),
      logo: normalizeBoxes(analysis.regions.logo),
      subject: normalizeBoxes(analysis.regions.subject),
    },
    ...(analysis.focalPoint === undefined
      ? {}
      : { focalPoint: { x: clampFraction(analysis.focalPoint.x), y: clampFraction(analysis.focalPoint.y) } }),
    width: Math.max(1, Math.round(analysis.width)),
    height: Math.max(1, Math.round(analysis.height)),
    ...(analysis.isPhoto === undefined ? {} : { isPhoto: analysis.isPhoto }),
    analysisVersion: analysis.analysisVersion,
  };
}
