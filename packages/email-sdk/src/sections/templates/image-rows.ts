import { z } from "zod";
import {
  createSectionComposer,
  headingNode,
  imageSrcParamSchema,
  paragraphNode,
  resolveImageSrc,
  textDocOf,
} from "../build-helpers";
import type { ColumnSpec } from "../build-columns";
import { defineSectionTemplate } from "../types";

/*
  `image-rows` — two to four stories down the page, each a photo beside its
  title and a few sentences. The photo-led sibling of `feature-list`: same
  `features` list of `title` and `body`, so a feature list re-cuts as this
  one without losing a word.

  Owner, calibration round 2: a leaf on every row was "strange and
  overused", and photos swapping sides made the eye zigzag. Every photo now
  sits on the left with gently rounded corners; a mask is composition's call
  (actions/image-masks), made only when the picture suits it. A row needs
  enough copy to stand beside a photo: under ROW_BODY_MIN_CHARS the copy
  leaves half the row empty, and composition sets the items as columns
  (image-trio) instead. On phones each row stacks, photo first.
*/

export const ROW_BODY_MIN_CHARS = 140;

const modelFacingRowItemSchema = z
  .strictObject({
    title: z.string().min(1).describe("The row's short title (a few words)."),
    body: z.string().min(1).describe(`A few sentences (${ROW_BODY_MIN_CHARS}+ chars) beside the photo.`),
    imageAlt: z
      .string()
      .min(1)
      .optional()
      .describe("Describes the row's photo. Omit to describe it by its title."),
  })
  .describe("One row: title, a sentence or two and its photo's alt text.");

const rowItemSchema = modelFacingRowItemSchema.extend({ imageSrc: imageSrcParamSchema });

const DEFAULT_ROW_ITEMS = [
  {
    title: "Grown close to home",
    body: "Every bean comes from three family farms we visit each season.",
    imageAlt: "Farmer holding coffee cherries",
  },
  {
    title: "Roasted to order",
    body: "We roast on Tuesdays and ship the same week, so it reaches you at its best.",
    imageAlt: "Freshly roasted beans cooling",
  },
];

const ITEMS_DESCRIPTION = "2–4 rows, top to bottom.";
const HEADLINE_DESCRIPTION = "Optional heading above the rows. Omit for the rows only.";
const PARAMS_DESCRIPTION = "Photo-rows content: an optional heading and 2–4 rows of photo and copy.";

export const imageRowsParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe(HEADLINE_DESCRIPTION),
    features: z.array(rowItemSchema).min(2).max(4).default(DEFAULT_ROW_ITEMS).describe(ITEMS_DESCRIPTION),
  })
  .describe(PARAMS_DESCRIPTION);

const imageRowsModelFacingParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe(HEADLINE_DESCRIPTION),
    features: z
      .array(modelFacingRowItemSchema)
      .min(2)
      .max(4)
      .default(DEFAULT_ROW_ITEMS)
      .describe(ITEMS_DESCRIPTION),
  })
  .describe(PARAMS_DESCRIPTION);

export const imageRowsTemplate = defineSectionTemplate({
  id: "image-rows",
  name: "Alternating photo rows",
  category: "content",
  useWhen: "Tell 2–4 stories down the page, each a photo beside a few sentences.",
  paramsSchema: imageRowsParamsSchema,
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "features", minimumCount: 2 }],
    imageCount: 2,
  },
  textLimits: [{ slot: "features[].body", minChars: ROW_BODY_MIN_CHARS }],
  modelFacingParamsSchema: imageRowsModelFacingParamsSchema,
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    if (params.headline !== undefined) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([headingNode({ level: 2, content: params.headline })]),
        textAlign: "left",
      });
    }
    params.features.forEach((item, index) => {
      const photo: ColumnSpec = {
        widthPercent: 45,
        verticalAlign: "middle",
        leaves: [
          {
            kind: "image",
            src: resolveImageSrc({ src: item.imageSrc, width: 800, height: 600 }),
            alt: item.imageAlt ?? item.title,
            aspect: "4:3",
            shape: "soft",
          },
        ],
      };
      const copy: ColumnSpec = {
        widthPercent: 55,
        verticalAlign: "middle",
        leaves: [
          {
            kind: "text",
            text: textDocOf([headingNode({ level: 3, content: item.title }), paragraphNode(item.body)]),
            textAlign: "left",
          },
        ],
      };
      if (index > 0) {
        composer.addLeaf({ kind: "spacer", height: 16 });
      }
      composer.addColumns([photo, copy]);
    });
    return composer.finish();
  },
});
