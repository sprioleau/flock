import { z } from "zod";
import {
  createSectionComposer,
  headingNode,
  imageSrcParamSchema,
  resolveImageSrc,
  textDocOf,
  type ImageGutter,
  type LeafSpec,
} from "../build-helpers";
import type { ColumnSpec } from "../build-columns";
import type { RandomFn } from "../../schema/ids";
import { defineSectionTemplate } from "../types";

/*
  `image-mosaic` — an optional short heading, then one large image on the
  left (60%) beside a column of two stacked images on the right (40%).
  Built from a plain row + two columns + image leaves, so it needs no block
  type of its own and edits like any other column layout.

  Placeholder proportions keep the two sides roughly level: a square at 60%
  of the row is as tall as two 4:3 images stacked at 40% (0.6 × 1 = 2 × 0.4
  × 0.75), padding aside.
*/

/*
  A mosaic image is a LIST item, so the image-source override cannot be
  dropped with `.omit()`; the element schema is declared in both widths
  (the image-gallery pattern) and the list's constraints are shared.
*/
const modelFacingMosaicImageSchema = z
  .strictObject({
    alt: z.string().min(1).describe("Alt text describing this image (required for accessibility)."),
  })
  .describe("One mosaic image: its alt text.");

const mosaicImageSchema = modelFacingMosaicImageSchema.extend({
  src: imageSrcParamSchema,
});

const DEFAULT_MOSAIC_IMAGES = [
  { alt: "The new collection laid out on a table" },
  { alt: "Close-up of the fabric texture" },
  { alt: "The collection styled outdoors" },
];

const MOSAIC_IMAGES_DESCRIPTION =
  "Exactly 3 images: the first is the large one on the left, the second and third stack on the right, top to bottom.";

const MOSAIC_HEADING_DESCRIPTION =
  "Optional short heading above the mosaic (a few words, rendered as a level-2 heading). Omit for images only.";

const IMAGE_MOSAIC_PARAMS_DESCRIPTION = "Image-mosaic content: an optional heading and three images' alt texts.";

export const imageMosaicParamsSchema = z
  .strictObject({
    heading: z.string().min(1).optional().describe(MOSAIC_HEADING_DESCRIPTION),
    images: z.array(mosaicImageSchema).length(3).default(DEFAULT_MOSAIC_IMAGES).describe(MOSAIC_IMAGES_DESCRIPTION),
  })
  .describe(IMAGE_MOSAIC_PARAMS_DESCRIPTION);

const imageMosaicModelFacingParamsSchema = z
  .strictObject({
    heading: z.string().min(1).optional().describe(MOSAIC_HEADING_DESCRIPTION),
    images: z
      .array(modelFacingMosaicImageSchema)
      .length(3)
      .default(DEFAULT_MOSAIC_IMAGES)
      .describe(MOSAIC_IMAGES_DESCRIPTION),
  })
  .describe(IMAGE_MOSAIC_PARAMS_DESCRIPTION);

/*
  The gap between the three pictures, across and down, in px.
*/
const MOSAIC_GUTTER = 10;

/*
  The space under the mosaic: a spacer after the row, so the lead and the
  last tile both end flush on one line (a fill-row image drops the theme's
  space below, and a phone's stack gap must not add to it).
*/
const MOSAIC_CLOSING_SPACE = 24;

/*
  One build for both sides: the lead sits left (image-mosaic) or right
  (image-mosaic-flip), so two mosaics in one email answer each other
  instead of repeating.
*/
function buildMosaic({
  params,
  random,
  isMirrored,
}: {
  params: z.output<typeof imageMosaicParamsSchema>;
  random: RandomFn | undefined;
  isMirrored: boolean;
}) {
  const composer = createSectionComposer(random);
  if (params.heading !== undefined) {
    composer.addLeaf({
      kind: "text",
      text: textDocOf([headingNode({ level: 2, content: params.heading })]),
      textAlign: "center",
    });
  }
  const [leadImage, topImage, bottomImage] = params.images;
  /*
      One gap G between all three pictures, across and down. The two stacked
      tiles are fixed 4:3 crops, so their column's height is known at any
      width; the lead fills the row (fillRow), so it is cut to exactly that
      height and the two sides end level whatever the email's width or the
      source photos' proportions. The lead's column carries the gap as its
      right padding (a phone's stacking row drops it), and the tiles carry
      no side padding of their own, so the gap across is G and not G plus
      the row's default gutter. Both sides end on the theme's own space
      below the mosaic.
    */
  function tileLeaf({ image, gutter }: { image: z.output<typeof mosaicImageSchema>; gutter: ImageGutter }): LeafSpec {
    return {
      kind: "image",
      src: resolveImageSrc({ src: image.src, width: 600, height: 450 }),
      alt: image.alt,
      aspect: "4:3",
      gutter,
    };
  }
  const leadColumn: ColumnSpec = {
    widthPercent: 60,
    verticalAlign: "top",
    paddingLeft: isMirrored ? MOSAIC_GUTTER : 0,
    paddingRight: isMirrored ? 0 : MOSAIC_GUTTER,
    leaves: [
      {
        kind: "image",
        src: resolveImageSrc({ src: leadImage!.src, width: 600, height: 600 }),
        alt: leadImage!.alt,
        isFillingRow: true,
      },
    ],
  };
  const stackColumn: ColumnSpec = {
    widthPercent: 40,
    verticalAlign: "top",
    paddingLeft: 0,
    paddingRight: 0,
    leaves: [
      tileLeaf({ image: topImage!, gutter: { paddingBottom: MOSAIC_GUTTER } }),
      tileLeaf({
        image: bottomImage!,
        gutter: { paddingTop: 0, paddingBottom: 0 },
      }),
    ],
  };
  composer.addColumns(isMirrored ? [stackColumn, leadColumn] : [leadColumn, stackColumn]);
  composer.addLeaf({ kind: "spacer", height: MOSAIC_CLOSING_SPACE });
  return composer.finish();
}

export const imageMosaicTemplate = defineSectionTemplate({
  id: "image-mosaic",
  name: "Image mosaic",
  category: "content",
  useWhen: "Feature exactly three images as a mosaic, one large shot beside two smaller stacked ones.",
  paramsSchema: imageMosaicParamsSchema,
  /*
    The three alt texts are the copy the caller must write; the heading is
    optional furniture, so it is not required.
  */
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "images", minimumCount: 3 }],
    imageCount: 3,
  },
  /*
    The heading has no default (an invented heading would read as the
    sender's words); the gallery shows it so the thumbnail is representative.
  */
  previewParams: { heading: "Fresh from the studio" },
  /*
    images[].src is for programmatic callers only (rehosted image URLs from
    the content-ingestion pipeline) — never for the model.
  */
  modelFacingParamsSchema: imageMosaicModelFacingParamsSchema,
  build: ({ params, random }) => buildMosaic({ params, random, isMirrored: false }),
});

/*
  `image-mosaic-flip` — the same mosaic with the large picture on the right.
  The Email Love audit's image-led emails (Moss, Nathan James, Waterstones)
  repeat one module with its sides flipped as a rhythm; a second mosaic in
  an email takes this side.
*/
export const imageMosaicFlipTemplate = defineSectionTemplate({
  id: "image-mosaic-flip",
  name: "Image mosaic, flipped",
  category: "content",
  useWhen: "The mosaic with its large shot on the right.",
  paramsSchema: imageMosaicParamsSchema,
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "images", minimumCount: 3 }],
    imageCount: 3,
  },
  previewParams: { heading: "Fresh from the studio" },
  modelFacingParamsSchema: imageMosaicModelFacingParamsSchema,
  build: ({ params, random }) => buildMosaic({ params, random, isMirrored: true }),
});
