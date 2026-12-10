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
import type { ImageAspect } from "../../schema/blocks";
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

const IMAGE_MOSAIC_PARAMS_DESCRIPTION =
  "Image-mosaic content: an optional heading and three images' alt texts.";

export const imageMosaicParamsSchema = z
  .strictObject({
    heading: z.string().min(1).optional().describe(MOSAIC_HEADING_DESCRIPTION),
    images: z
      .array(mosaicImageSchema)
      .length(3)
      .default(DEFAULT_MOSAIC_IMAGES)
      .describe(MOSAIC_IMAGES_DESCRIPTION),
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
  The gap between the lead and the stacked tiles, in px.
*/
const MOSAIC_GUTTER = 8;

export const imageMosaicTemplate = defineSectionTemplate({
  id: "image-mosaic",
  name: "Image mosaic",
  category: "content",
  useWhen:
    "Feature exactly three images as an editorial mosaic, one large hero shot on the left beside two smaller stacked shots on the right, for a collection, a launch or an event recap where one image leads.",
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
  build: ({ params, random }) => {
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
      Fixed crops and fixed gutters make the two sides meet, whatever the
      source photos' proportions and whatever spacing the theme gives images.
      The 60% lead is square; the 40% column holds two 4:3 tiles inset by a
      gutter G from the lead and split by 1.5 × G. Its height is then
      2 × 3/4 × (0.4W − G) + 1.5G = 0.6W, the lead's. Only the space below
      the whole mosaic is left to the theme, and both sides end on it.
    */
    function imageLeaf({
      image,
      height,
      aspect,
      gutter,
    }: {
      image: z.output<typeof mosaicImageSchema>;
      height: number;
      aspect: ImageAspect;
      gutter: ImageGutter;
    }): LeafSpec {
      return {
        kind: "image",
        src: resolveImageSrc({ src: image.src, width: 600, height }),
        alt: image.alt,
        aspect,
        gutter,
      };
    }
    composer.addColumns([
      {
        widthPercent: 60,
        verticalAlign: "top",
        leaves: [
          imageLeaf({
            image: leadImage!,
            height: 600,
            aspect: "1:1",
            gutter: { paddingLeft: 0, paddingRight: 0 },
          }),
        ],
      },
      {
        widthPercent: 40,
        verticalAlign: "top",
        leaves: [
          imageLeaf({
            image: topImage!,
            height: 450,
            aspect: "4:3",
            gutter: { paddingLeft: MOSAIC_GUTTER, paddingRight: 0, paddingBottom: MOSAIC_GUTTER * 1.5 },
          }),
          imageLeaf({
            image: bottomImage!,
            height: 450,
            aspect: "4:3",
            gutter: { paddingLeft: MOSAIC_GUTTER, paddingRight: 0, paddingTop: 0 },
          }),
        ],
      },
    ]);
    return composer.finish();
  },
});
