import { z } from "zod";
import { createSectionComposer, headingNode, paragraphNode, textDocOf, textRun } from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `deadline-cards` — two to four dates side by side, each over a short
  label: the shipping cut-offs that December emails put above or
  just under the hero (2 of 55 in the 2026-12-15 Email Love audit, more in
  the Dec 9 set). Compact on purpose and on the ground, so it reads as a
  notice beside a banded hero and not as a second hero. The dates come
  first so they line up whatever the labels wrap to.

  Same `features` list of title and body as feature-list and steps: the
  title is the date and the body is what it is the last day for.
*/

const deadlineItemSchema = z
  .strictObject({
    title: z.string().min(1).describe('The date, short ("Dec 18").'),
    body: z.string().min(1).describe('What it is the last day for, a few words ("Standard shipping").'),
  })
  .describe("One deadline: a date and what it is for.");

export const deadlineCardsParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe("Optional heading above the dates. Omit for the dates only."),
    features: z
      .array(deadlineItemSchema)
      .min(2)
      .max(4)
      .default([
        { title: "Dec 18", body: "Standard shipping" },
        { title: "Dec 21", body: "Express shipping" },
        { title: "Dec 24", body: "In-store pickup" },
      ])
      .describe("2–4 dates, left to right, earliest first."),
  })
  .describe("Deadline content: an optional heading and 2–4 dates.");

/*
  Small enough that a date like "Dec 18" stays on one line in a third of a
  phone's width.
*/
const DATE_FONT_SIZE = 28;
/*
  The label under each date: small and bold, in one text block with its
  date so the two sit close, and short enough to stay on one line at
  desktop width. On a phone it wraps under its own date.
*/
const LABEL_FONT_SIZE = 13;

export const deadlineCardsTemplate = defineSectionTemplate({
  id: "deadline-cards",
  name: "Deadline cards",
  category: "content",
  useWhen: "2–4 cut-off dates, such as shipping deadlines.",
  paramsSchema: deadlineCardsParamsSchema,
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "features", minimumCount: 2 }],
    imageCount: 0,
  },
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
            kind: "text" as const,
            text: textDocOf([
              headingNode({
                level: 2,
                content: [textRun(item.title, [{ type: "textStyle", attrs: { fontSize: `${DATE_FONT_SIZE}px` } }])],
              }),
              paragraphNode([
                textRun(item.body, [{ type: "bold" }, { type: "textStyle", attrs: { fontSize: `${LABEL_FONT_SIZE}px` } }]),
              ]),
            ]),
            textAlign: "center" as const,
          },
        ],
      })),
    );
    return composer.finish();
  },
});
