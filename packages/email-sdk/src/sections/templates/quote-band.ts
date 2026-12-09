import { z } from "zod";
import {
  createSectionComposer,
  DISPLAY_QUOTE_FONT_SIZE,
  eyebrowLeaf,
  headingNode,
  textDocOf,
  textRun,
} from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `quote-band` — one pull quote set at display size with tight leading, then
  its attribution in tracked capitals. Unlike `testimonial` (an italic
  paragraph at body size), the quote here IS the section's visual: it breaks
  the pace between image modules the way a magazine pull quote does.

  It sits on the theme's "band" surface with "roomy" spacing: a deliberate
  tinted break the renderer derives from the brand palette, so the template
  still names no color and no padding of its own.
*/

export const quoteBandParamsSchema = z
  .strictObject({
    quote: z
      .string()
      .min(1)
      .default("We'd rather make one thing well than ten things fast.")
      .describe("The quote, without surrounding quotation marks (they are added for you). One or two short sentences."),
    attribution: z
      .string()
      .min(1)
      .default("Jordan Lee")
      .describe("Who said it — a person's name or a named team."),
    role: z
      .string()
      .min(1)
      .optional()
      .describe('Optional role or company shown after the name (e.g. "Head of Design").'),
  })
  .describe("Pull quote content: the quote and who said it.");

export const quoteBandTemplate = defineSectionTemplate({
  id: "quote-band",
  name: "Pull quote",
  category: "social-proof",
  useWhen:
    "Break the pace with one large pull quote at headline size on a tinted brand band, attributed in small tracked capitals.",
  paramsSchema: quoteBandParamsSchema,
  /*
    As `testimonial`: a quote with a name is a claim by a real person, so both must be supplied.
  */
  contentRequirements: {
    copyParams: ["quote", "attribution"],
    listParams: [],
    imageCount: 0,
  },
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.setSurface({ surface: "band", spacing: "roomy" });
    composer.addLeaf({
      kind: "text",
      text: textDocOf([
        headingNode({
          level: 2,
          content: [
            textRun(`“${params.quote}”`, [{ type: "textStyle", attrs: { fontSize: `${DISPLAY_QUOTE_FONT_SIZE}px` } }]),
          ],
        }),
      ]),
      textAlign: "center",
      lineHeight: 1.15,
      letterSpacing: -0.5,
    });
    composer.addLeaf(
      eyebrowLeaf({
        content: params.role !== undefined ? `${params.attribution}, ${params.role}` : params.attribution,
        textAlign: "center",
      }),
    );
    return composer.finish();
  },
});
