import { z } from "zod";
import { createSectionComposer, displayHeadlineLeaf, eyebrowLeaf, leadLeaf } from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `hero-type` — a lead set in type alone: an optional eyebrow, an oversized
  centred headline, one line and one CTA on the theme's tinted "band" surface,
  with no photo at all. Real launches and letters open this way when the
  words are the news (the 2026-12-15 Email Love audit found it carrying most
  of the image-light emails), and it is the honest lead when there is no
  photo worth leading with: a placeholder is never a design.
*/

const HERO_TYPE_HEADLINE_FONT_SIZE = 60;

export const heroTypeParamsSchema = z
  .strictObject({
    eyebrow: z
      .string()
      .min(1)
      .optional()
      .describe('Optional short label above the headline, in tracked capitals (e.g. "Out today"). Omit for none.'),
    headline: z
      .string()
      .min(1)
      .default("The words are the news")
      .describe("The oversized headline. Keep it short: two to seven words."),
    body: z
      .string()
      .min(1)
      .default("One clear line on what changed and why it matters to the reader.")
      .describe("One or two short sentences under the headline."),
    ctaLabel: z
      .string()
      .min(1)
      .optional()
      .describe("The call-to-action button's visible label (plain text). Omit, with ctaHref, for no button."),
    ctaHref: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The call-to-action button's destination: an absolute URL, mailto:, or merge tag. There is no default; without one there is no button.",
      ),
  })
  .describe("Type-only hero content: optional eyebrow, headline, one line and one CTA.");

export const heroTypeTemplate = defineSectionTemplate({
  id: "hero-type",
  name: "Type-only hero",
  category: "hero",
  useWhen: "Type-only lead, no photo.",
  paramsSchema: heroTypeParamsSchema,
  contentRequirements: {
    copyParams: ["headline", "body"],
    listParams: [],
    imageCount: 0,
  },
  previewParams: { eyebrow: "Out today", ctaLabel: "Read what's new", ctaHref: "https://example.com" },
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.setSurface({ surface: "band", spacing: "roomy" });
    if (params.eyebrow !== undefined) {
      composer.addLeaf(eyebrowLeaf({ content: params.eyebrow, textAlign: "center" }));
    }
    composer.addLeaf(
      displayHeadlineLeaf({ content: params.headline, textAlign: "center", fontSize: HERO_TYPE_HEADLINE_FONT_SIZE }),
    );
    composer.addLeaf(leadLeaf({ content: params.body, textAlign: "center" }));
    if (params.ctaLabel !== undefined && params.ctaHref !== undefined) {
      composer.addLeaf({ kind: "button", label: params.ctaLabel, href: params.ctaHref, align: "center" });
    }
    return composer.finish();
  },
});
