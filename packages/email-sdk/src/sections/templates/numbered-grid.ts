import { z } from "zod";
import {
  createSectionComposer,
  headingNode,
  imageSrcParamSchema,
  paragraphNode,
  resolveImageSrc,
  textDocOf,
  textRun,
} from "../build-helpers";
import type { ColumnSpec } from "../build-columns";
import { defineSectionTemplate } from "../types";

/*
  `numbered-grid` — two to four photos in a grid, each tagged with a large
  number over its name and a short line: a gift guide, a menu or a lookbook
  where the pictures lead and the words follow. The 2026-12-15
  Email Love audit saw it twice; it is the one grid that lets a row of
  photos stay large because the copy moves below.

  Same `features` list as image-trio and image-rows (title, body, an
  optional alt), so either re-cuts as this one without losing a word. Short
  captions keep it side by side on phones.
*/

const modelFacingGridItemSchema = z
  .strictObject({
    title: z.string().min(1).describe("The item's name (a few words), under its number."),
    body: z.string().min(1).describe("One short line under the name."),
    imageAlt: z
      .string()
      .min(1)
      .optional()
      .describe("Describes the item's photo. Omit to describe it by its name."),
  })
  .describe("One item: name, a short line and its photo's alt text.");

const gridItemSchema = modelFacingGridItemSchema.extend({ imageSrc: imageSrcParamSchema });

const DEFAULT_GRID_ITEMS = [
  { title: "Holiday Blend", body: "Sweet maple and spice, whole bean.", imageAlt: "A bag of Holiday Blend coffee" },
  { title: "Red cup tumbler", body: "Keeps it hot through the morning.", imageAlt: "A red holiday tumbler" },
  { title: "Cookie tin", body: "Sugar cookies for the table.", imageAlt: "A tin of sugar cookies" },
];

const ITEMS_DESCRIPTION = "2–4 items, left to right; they are numbered for you.";
const HEADLINE_DESCRIPTION = "Optional heading above the grid. Omit for the grid only.";
const PARAMS_DESCRIPTION = "Numbered-grid content: an optional heading and 2–4 items with photos.";

export const numberedGridParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe(HEADLINE_DESCRIPTION),
    features: z.array(gridItemSchema).min(2).max(4).default(DEFAULT_GRID_ITEMS).describe(ITEMS_DESCRIPTION),
  })
  .describe(PARAMS_DESCRIPTION);

const numberedGridModelFacingParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe(HEADLINE_DESCRIPTION),
    features: z
      .array(modelFacingGridItemSchema)
      .min(2)
      .max(4)
      .default(DEFAULT_GRID_ITEMS)
      .describe(ITEMS_DESCRIPTION),
  })
  .describe(PARAMS_DESCRIPTION);

const TILE_GAP = 12;
/*
  The number over each caption: display-sized, so it reads as a tag.
*/
const NUMERAL_FONT_SIZE = 28;

export const numberedGridTemplate = defineSectionTemplate({
  id: "numbered-grid",
  name: "Numbered grid",
  category: "content",
  useWhen: "Numbered photos with captions.",
  paramsSchema: numberedGridParamsSchema,
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "features", minimumCount: 2 }],
    imageCount: 2,
  },
  modelFacingParamsSchema: numberedGridModelFacingParamsSchema,
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    if (params.headline !== undefined) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([headingNode({ level: 2, content: params.headline })]),
        textAlign: "center",
      });
    }
    /*
      Four photos sit two by two, so each stays large on a phone; two or
      three share one row. Every column gives up the same share of the gaps,
      so the photos are one width and the numbers share a baseline; each caption
      sits under its own number.
    */
    const rowSize = params.features.length === 4 ? 2 : params.features.length;
    for (let start = 0; start < params.features.length; start += rowSize) {
      const row = params.features.slice(start, start + rowSize);
      if (start > 0) {
        composer.addLeaf({ kind: "spacer", height: TILE_GAP });
      }
      composer.addColumns(
        row.map((item, offset): ColumnSpec => ({
          verticalAlign: "top",
          /*
            The gap is shared so every column gives up the same width while
            the outer photos stay flush with the content edges.
          */
          paddingLeft: (TILE_GAP * offset) / row.length,
          paddingRight: (TILE_GAP * (row.length - 1 - offset)) / row.length,
          leaves: [
            {
              kind: "image",
              src: resolveImageSrc({ src: item.imageSrc, width: 480, height: 600 }),
              alt: item.imageAlt ?? item.title,
              aspect: "4:5",
              gutter: { paddingBottom: 8 },
            },
            {
              kind: "text",
              text: textDocOf([
                headingNode({
                  level: 3,
                  content: [
                    textRun(`${start + offset + 1}`, [{ type: "textStyle", attrs: { fontSize: `${NUMERAL_FONT_SIZE}px` } }]),
                  ],
                }),
                paragraphNode([textRun(item.title, [{ type: "bold" }])]),
                paragraphNode(item.body),
              ]),
              textAlign: "left",
            },
          ],
        })),
      );
    }
    return composer.finish();
  },
});
