import { z } from "zod";
import { createSectionComposer, headingNode, paragraphNode, textDocOf, textRun } from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `link-index` — a ruled list of three to six destinations, each a full-width
  row with its label on the left and an arrow on the right, hairline rules
  between: a category index, a "where to next" list or a quiet navigation
  block before the footer. In the 2026-12-15 Email Love audit, image-light
  emails (Artipoppe, 1stDibs, Kosas, HeyGen) used rows like these as both
  structure and buttons, which is what keeps a text-led email from ending
  after one paragraph.

  A rule sits above every row but not below the last one: the next section
  (often the footer, which opens on its own rule) closes the list, and two
  rules stacked at the seam would cancel each other out.
*/

const linkItemSchema = z
  .strictObject({
    label: z.string().min(1).describe("The row's label: where it goes, two to five words (\"Shop holiday gifts\")."),
    href: z.string().min(1).describe("The row's destination: an absolute URL or a merge tag."),
  })
  .describe("One row: its label and destination.");

const DEFAULT_LINKS = [
  { label: "Shop holiday gifts", href: "https://example.com/gifts" },
  { label: "New arrivals", href: "https://example.com/new" },
  { label: "Find a store", href: "https://example.com/stores" },
];

export const linkIndexParamsSchema = z
  .strictObject({
    headline: z.string().min(1).optional().describe("Optional short heading above the rows. Omit for the rows only."),
    links: z
      .array(linkItemSchema)
      .min(3)
      .max(6)
      .default(DEFAULT_LINKS)
      .describe("3–6 rows, top to bottom. Only real destinations."),
  })
  .describe("Link-index content: an optional heading and 3–6 labelled destinations.");

const ARROW = "→";

/*
  Row labels a step above body size, so the rows read as the section's
  content rather than small print.
*/
const LABEL_FONT_SIZE = 18;

export const linkIndexTemplate = defineSectionTemplate({
  id: "link-index",
  name: "Link index",
  category: "content",
  useWhen: "List 3–6 links as ruled rows.",
  paramsSchema: linkIndexParamsSchema,
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "links", minimumCount: 3 }],
    imageCount: 0,
  },
  previewParams: { headline: "Keep exploring" },
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    if (params.headline !== undefined) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([headingNode({ level: 2, content: params.headline })]),
        textAlign: "left",
      });
    }
    for (const link of params.links) {
      composer.addLeaf({ kind: "divider" });
      composer.addColumns([
        {
          widthPercent: 85,
          verticalAlign: "middle",
          leaves: [{ kind: "link", text: link.label, href: link.href, align: "left", fontSize: LABEL_FONT_SIZE }],
        },
        {
          widthPercent: 15,
          verticalAlign: "middle",
          /*
            Plain text, not a second link: an underlined arrow reads as a
            stray mark, and the label already takes the click.
          */
          leaves: [
            {
              kind: "text",
              text: textDocOf([
                paragraphNode([textRun(ARROW, [{ type: "textStyle", attrs: { fontSize: `${LABEL_FONT_SIZE}px` } }])]),
              ]),
              textAlign: "right",
            },
          ],
        },
      ]);
    }
    return composer.finish();
  },
});
