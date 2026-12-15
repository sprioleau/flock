import { z } from "zod";
import {
  createSectionComposer,
  eyebrowLeaf,
  headingNode,
  imageSrcParamSchema,
  resolveImageSrc,
  textDocOf,
  textRun,
} from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `quote-portrait` — a quote on a tinted brand band with a round photo above
  it: the person who said it, or the thing they are talking about. Between
  `testimonial` (a quiet italic paragraph) and `quote-band` (type only), it
  gives social proof a face.

  The band is the theme's "band" surface, so the color follows the brand and
  the renderer keeps the type readable on it.
*/

const PORTRAIT_WIDTH_PX = 112;
const PORTRAIT_QUOTE_FONT_SIZE = 26;

export const quotePortraitParamsSchema = z
  .strictObject({
    quote: z
      .string()
      .min(1)
      .default("The first bag I've finished in a week. I've already ordered two more.")
      .describe("The quote, without surrounding quotation marks (they are added for you). One or two sentences."),
    attribution: z.string().min(1).default("Sam Rivera").describe("Who said it: a person's name or a named team."),
    role: z
      .string()
      .min(1)
      .optional()
      .describe('Optional role or place shown after the name (e.g. "Customer since 2019").'),
    imageAlt: z
      .string()
      .min(1)
      .default("Portrait")
      .describe("Describes the round photo: the person quoted, or the product they are praising."),
    imageSrc: imageSrcParamSchema,
  })
  .describe("Quote-with-photo content: the quote, who said it and a round photo.");

export const quotePortraitTemplate = defineSectionTemplate({
  id: "quote-portrait",
  name: "Quote with round photo",
  category: "social-proof",
  useWhen: "Give one real quote a round photo on a brand band.",
  paramsSchema: quotePortraitParamsSchema,
  contentRequirements: {
    copyParams: ["quote", "attribution"],
    listParams: [],
    imageCount: 1,
  },
  modelFacingParamsSchema: quotePortraitParamsSchema.omit({ imageSrc: true }),
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.setSurface({ surface: "band", spacing: "roomy" });
    composer.addLeaf({
      kind: "image",
      src: resolveImageSrc({ src: params.imageSrc, width: 400, height: 400 }),
      alt: params.imageAlt,
      width: PORTRAIT_WIDTH_PX,
      align: "center",
      shape: "circle",
    });
    composer.addLeaf({
      kind: "text",
      text: textDocOf([
        headingNode({
          level: 2,
          content: [
            textRun(`“${params.quote}”`, [{ type: "textStyle", attrs: { fontSize: `${PORTRAIT_QUOTE_FONT_SIZE}px` } }]),
          ],
        }),
      ]),
      textAlign: "center",
      lineHeight: 1.25,
      letterSpacing: -0.3,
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
