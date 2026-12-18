import { z } from "zod";
import { createSectionComposer, headingNode, paragraphNode, textDocOf, textRun } from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `steps` — how something works, in two to four numbered steps on the
  theme's tinted "band" surface: each a large numeral beside a short title
  and a sentence. The numerals give a text-led email a visual beat without a
  photo (how-to cards and numbered callouts in the 2026-12-15 Email Love
  audit did the same job).

  Same `features` list of `title` and `body` as feature-list, so a feature
  list whose points happen in order re-cuts as this one without losing a
  word.
*/

const stepItemSchema = z
  .strictObject({
    title: z.string().min(1).describe("The step's short title (a few words)."),
    body: z.string().min(1).describe("One sentence on what happens in this step."),
  })
  .describe("One step: title and one sentence.");

const DEFAULT_STEPS = [
  { title: "Pick your roast", body: "Choose a bag, a size and how often it should arrive." },
  { title: "We roast on Tuesday", body: "Every order is roasted to order and shipped the same week." },
  { title: "Brew and adjust", body: "Skip, swap or pause from your account whenever you like." },
];

export const stepsParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe("Optional heading above the steps. Omit for the steps only."),
    features: z
      .array(stepItemSchema)
      .min(2)
      .max(4)
      .default(DEFAULT_STEPS)
      .describe("2–4 steps in the order they happen; they are numbered for you."),
  })
  .describe("Steps content: an optional heading and 2–4 steps in order.");

/*
  The numeral's size: display scale, so it reads as a beat, not a list marker.
*/
const STEP_NUMERAL_FONT_SIZE = 44;
/*
  Room for a two-character numeral at display size; the gutter between the
  numeral and its copy is set here, not left to the theme's wider gap, so
  each title sits close to its number.
*/
const NUMERAL_COLUMN_PERCENT = 12;

export const stepsTemplate = defineSectionTemplate({
  id: "steps",
  name: "Numbered steps",
  category: "content",
  useWhen: "Explain 2–4 numbered steps.",
  paramsSchema: stepsParamsSchema,
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "features", minimumCount: 2 }],
    imageCount: 0,
  },
  previewParams: { headline: "How it works" },
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    if (params.headline !== undefined) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([headingNode({ level: 2, content: params.headline })]),
        textAlign: "left",
      });
    }
    params.features.forEach((step, index) => {
      if (index > 0) {
        composer.addLeaf({ kind: "spacer", height: 8 });
      }
      composer.addColumns([
        {
          widthPercent: NUMERAL_COLUMN_PERCENT,
          verticalAlign: "top",
          paddingRight: 0,
          leaves: [
            {
              kind: "text",
              /*
                A heading run, so the numeral takes the theme's headline
                color and weight instead of body ink.
              */
              text: textDocOf([
                headingNode({
                  level: 3,
                  content: [
                    textRun(String(index + 1), [
                      { type: "textStyle", attrs: { fontSize: `${STEP_NUMERAL_FONT_SIZE}px` } },
                    ]),
                  ],
                }),
              ]),
              lineHeight: 1,
              textAlign: "left",
            },
          ],
        },
        {
          widthPercent: 100 - NUMERAL_COLUMN_PERCENT,
          verticalAlign: "top",
          paddingLeft: 8,
          leaves: [
            {
              kind: "text",
              text: textDocOf([headingNode({ level: 3, content: step.title }), paragraphNode(step.body)]),
              textAlign: "left",
            },
          ],
        },
      ]);
    });
    return composer.finish();
  },
});
