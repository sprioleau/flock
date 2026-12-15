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

/*
  `circle-list` — a menu of two to five items down the page, each a round
  photo beside its name and a line of copy: flavours, ingredients, the people
  behind a product, the stops on a route. Circles turned up in 14 of the 55
  emails in the 2026-12-15 Email Love audit, and Flock could cut a circle but
  had no section that used one.

  Same `features` list of `title` and `body` as feature-list and image-rows,
  so either re-cuts as this one without losing a word. The photos keep to
  the left so the names line up like a menu; the rows stay side by side on
  phones, since a small circle beside short copy reads at any width.
*/

const modelFacingCircleItemSchema = z
  .strictObject({
    title: z.string().min(1).describe("The item's name (a few words)."),
    body: z.string().min(1).describe("One sentence beside the round photo."),
    imageAlt: z
      .string()
      .min(1)
      .optional()
      .describe("Describes the item's photo. Omit to describe it by its name."),
  })
  .describe("One item: name, one sentence and its photo's alt text.");

const circleItemSchema = modelFacingCircleItemSchema.extend({ imageSrc: imageSrcParamSchema });

const DEFAULT_CIRCLE_ITEMS = [
  { title: "Peppermint mocha", body: "Espresso, steamed milk and a cool peppermint finish.", imageAlt: "Peppermint mocha in a red cup" },
  { title: "Chestnut praline", body: "Caramelized chestnuts and spiced praline on a latte.", imageAlt: "Chestnut praline latte" },
  { title: "Sugar cookie", body: "Buttery sugar cookie notes with oat milk.", imageAlt: "Sugar cookie latte with sprinkles" },
];

const ITEMS_DESCRIPTION = "2–5 items, top to bottom, each with a round photo on the left.";
const HEADLINE_DESCRIPTION = "Optional heading above the list. Omit for the list only.";
const PARAMS_DESCRIPTION = "Circle-list content: an optional heading and 2–5 items with round photos.";

export const circleListParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe(HEADLINE_DESCRIPTION),
    features: z.array(circleItemSchema).min(2).max(5).default(DEFAULT_CIRCLE_ITEMS).describe(ITEMS_DESCRIPTION),
  })
  .describe(PARAMS_DESCRIPTION);

const circleListModelFacingParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe(HEADLINE_DESCRIPTION),
    features: z
      .array(modelFacingCircleItemSchema)
      .min(2)
      .max(5)
      .default(DEFAULT_CIRCLE_ITEMS)
      .describe(ITEMS_DESCRIPTION),
  })
  .describe(PARAMS_DESCRIPTION);

/*
  The photo column's share of the row: about 150px of the 552px content
  width, large enough to read the photo and small enough to stay a list.
*/
const CIRCLE_COLUMN_PERCENT = 28;

export const circleListTemplate = defineSectionTemplate({
  id: "circle-list",
  name: "Circle list",
  category: "content",
  useWhen: "2–5 items with round photos.",
  paramsSchema: circleListParamsSchema,
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "features", minimumCount: 2 }],
    imageCount: 2,
  },
  modelFacingParamsSchema: circleListModelFacingParamsSchema,
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    if (params.headline !== undefined) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([headingNode({ level: 2, content: params.headline })]),
        textAlign: "center",
      });
    }
    params.features.forEach((item, index) => {
      if (index > 0) {
        composer.addLeaf({ kind: "spacer", height: 12 });
      }
      composer.addColumns([
        {
          widthPercent: CIRCLE_COLUMN_PERCENT,
          verticalAlign: "middle",
          leaves: [
            {
              kind: "image",
              src: resolveImageSrc({ src: item.imageSrc, width: 400, height: 400 }),
              alt: item.imageAlt ?? item.title,
              shape: "circle",
            },
          ],
        },
        {
          widthPercent: 100 - CIRCLE_COLUMN_PERCENT,
          verticalAlign: "middle",
          leaves: [
            {
              kind: "text",
              text: textDocOf([headingNode({ level: 3, content: item.title }), paragraphNode(item.body)]),
              textAlign: "left",
            },
          ],
        },
      ]);
    });
    return composer.finish();
  },
});
