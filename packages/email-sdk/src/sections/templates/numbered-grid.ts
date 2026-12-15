import { z } from "zod";
import {
  createSectionComposer,
  headingNode,
  imageSrcParamSchema,
  paragraphNode,
  resolveImageSrc,
  textDocOf,
  textRun,
  type LeafSpec,
} from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `numbered-grid` — two to four photos in a staggered row, each tagged with
  its number, then a legend that names each number: a gift guide, a menu or
  a lookbook where the pictures lead and the words follow. The 2026-12-15
  Email Love audit saw it twice; it is the one grid that lets a row of
  photos stay large because the copy moves below.

  Same `features` list as image-trio and image-rows (title, body, an
  optional alt), so either re-cuts as this one without losing a word. Every
  other tile drops by a fixed offset, so the row reads as a layout rather
  than a contact sheet; short numerals keep it side by side on phones.
*/

const modelFacingGridItemSchema = z
  .strictObject({
    title: z.string().min(1).describe("The item's name (a few words), shown in the legend."),
    body: z.string().min(1).describe("One short line after the name in the legend."),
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

/*
  How far every other tile drops, in px: enough to read as a stagger.
*/
const STAGGER_OFFSET = 32;
const TILE_GAP = 12;

export const numberedGridTemplate = defineSectionTemplate({
  id: "numbered-grid",
  name: "Numbered grid",
  category: "content",
  useWhen: "Staggered numbered photos with a legend.",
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
      three share one row. In every row the second tile drops.
    */
    const rowSize = params.features.length === 4 ? 2 : params.features.length;
    for (let start = 0; start < params.features.length; start += rowSize) {
      const row = params.features.slice(start, start + rowSize);
      if (start > 0) {
        composer.addLeaf({ kind: "spacer", height: TILE_GAP });
      }
      composer.addColumns(
        row.map((item, offset) => {
          const number = start + offset + 1;
          const leaves: LeafSpec[] = [];
          if (offset % 2 === 1) {
            leaves.push({ kind: "spacer", height: STAGGER_OFFSET });
          }
          leaves.push(
            {
              kind: "image",
              src: resolveImageSrc({ src: item.imageSrc, width: 480, height: 600 }),
              alt: item.imageAlt ?? item.title,
              aspect: "4:5",
              gutter: { paddingBottom: 8 },
            },
            {
              kind: "text",
              text: textDocOf([headingNode({ level: 3, content: String(number) })]),
              textAlign: "left",
            },
          );
          return {
            verticalAlign: "top" as const,
            paddingLeft: offset === 0 ? 0 : TILE_GAP / 2,
            paddingRight: offset === row.length - 1 ? 0 : TILE_GAP / 2,
            leaves,
          };
        }),
      );
    }
    composer.addLeaf({
      kind: "text",
      text: textDocOf(
        params.features.map((item, index) =>
          paragraphNode([textRun(`${index + 1}  ${item.title}`, [{ type: "bold" }]), textRun(`  ${item.body}`)]),
        ),
      ),
      textAlign: "left",
    });
    return composer.finish();
  },
});
