import { z } from "zod";
import {
  createSectionComposer,
  headingNode,
  imageSrcParamSchema,
  paragraphNode,
  resolveImageSrc,
  textDocOf,
} from "../build-helpers";
import { defineSectionTemplate } from "../types";
import { ROW_BODY_MIN_CHARS } from "./image-rows";

/*
  `image-trio` — two to four short points side by side, each under its own
  photo (arch-topped when composition finds the pictures suit an arch, see
  actions/image-masks): the picture-led sibling of `feature-columns`. Its list
  is named `features` and each item keeps `title` and `body`, so a
  feature-columns section can be re-cut as this one without losing a word.

  The arches are drawn at a fixed display width so a row of three stays
  calm, and short captions keep the row side by side on phones.
*/

/*
  Display width of each arch: about a three-up column at 600px, less its gutter.
*/
const TRIO_IMAGE_WIDTH_PX = 160;

/*
  A column a third of the email wide holds about this much copy before it
  runs taller than its photo. The same line as image-rows' minimum, so copy
  on either side of it has exactly one home: shorter in columns, longer in
  rows (composition-rules fitTextToLayouts).
*/
export const TRIO_BODY_MAX_CHARS = ROW_BODY_MIN_CHARS;

const modelFacingTrioItemSchema = z
  .strictObject({
    title: z.string().min(1).describe("The item's short title (a few words)."),
    body: z.string().min(1).describe(`One short sentence (under ${TRIO_BODY_MAX_CHARS} chars).`),
    imageAlt: z
      .string()
      .min(1)
      .optional()
      .describe("Describes the item's photo. Omit to describe it by its title."),
  })
  .describe("One item: title, one line and its photo's alt text.");

const trioItemSchema = modelFacingTrioItemSchema.extend({ imageSrc: imageSrcParamSchema });

const DEFAULT_TRIO_ITEMS = [
  { title: "Picked ripe", body: "Harvested by hand at the peak of the season.", imageAlt: "Basket of fresh produce" },
  { title: "Roasted slow", body: "Small batches, roasted the same morning.", imageAlt: "Coffee roaster at work" },
  { title: "Shipped fast", body: "At your door within two days.", imageAlt: "Parcel on a doorstep" },
];

const ITEMS_DESCRIPTION = "2–4 items, one arch-topped photo and caption each, left to right.";
const HEADLINE_DESCRIPTION = "Optional heading above the row. Omit for the row only.";
const PARAMS_DESCRIPTION = "Photo-trio content: an optional heading and 2–4 captioned photos.";

export const imageTrioParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe(HEADLINE_DESCRIPTION),
    features: z.array(trioItemSchema).min(2).max(4).default(DEFAULT_TRIO_ITEMS).describe(ITEMS_DESCRIPTION),
  })
  .describe(PARAMS_DESCRIPTION);

const imageTrioModelFacingParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe(HEADLINE_DESCRIPTION),
    features: z
      .array(modelFacingTrioItemSchema)
      .min(2)
      .max(4)
      .default(DEFAULT_TRIO_ITEMS)
      .describe(ITEMS_DESCRIPTION),
  })
  .describe(PARAMS_DESCRIPTION);

export const imageTrioTemplate = defineSectionTemplate({
  id: "image-trio",
  name: "Arched photo row",
  category: "content",
  useWhen: "Show 2–4 short points side by side, each under its photo.",
  paramsSchema: imageTrioParamsSchema,
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "features", minimumCount: 2 }],
    imageCount: 2,
  },
  textLimits: [{ slot: "features[].body", maxChars: TRIO_BODY_MAX_CHARS }],
  modelFacingParamsSchema: imageTrioModelFacingParamsSchema,
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    if (params.headline !== undefined) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([headingNode({ level: 2, content: params.headline })]),
        textAlign: "center",
      });
    }
    composer.addColumns(
      params.features.map((item) => ({
        verticalAlign: "top" as const,
        leaves: [
          {
            kind: "image" as const,
            src: resolveImageSrc({ src: item.imageSrc, width: 400, height: 500 }),
            alt: item.imageAlt ?? item.title,
            width: TRIO_IMAGE_WIDTH_PX,
            align: "center" as const,
            shape: "arch-top" as const,
          },
          {
            kind: "text" as const,
            text: textDocOf([headingNode({ level: 3, content: item.title }), paragraphNode(item.body)]),
            textAlign: "center" as const,
          },
        ],
      })),
    );
    return composer.finish();
  },
});
