import { z } from "zod";
import {
  createSectionComposer,
  displayHeadlineLeaf,
  eyebrowLeaf,
  paragraphNode,
  textDocOf,
  textRun,
} from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `offer` — a promotion: an optional caps eyebrow, the offer itself at
  display size, the discount code set large and tracked between two rules,
  the terms in small print and one button. `cta` drives an action; this
  states a deal.

  It sits on the theme's band surface, so the offer reads as the email's
  moment, and the code is plain text so a reader can select and copy it.
*/

/*
  The code's type: larger than body, tracked wide, so it reads as something
  to type in rather than a sentence.
*/
export const OFFER_CODE_FONT_SIZE = 28;
export const OFFER_CODE_LETTER_SPACING = 4;

/*
  Terms are small print, like a footer's.
*/
export const OFFER_TERMS_FONT_SIZE = 12;

export const offerParamsSchema = z
  .strictObject({
    eyebrow: z
      .string()
      .min(1)
      .optional()
      .describe('Optional short label above the offer, shown in tracked capitals ("Members only"). Omit for none.'),
    offer: z
      .string()
      .min(1)
      .default("20% off everything")
      .describe('The offer in a few words, set at display size ("20% off everything", "Free shipping this week").'),
    code: z
      .string()
      .min(1)
      .optional()
      .describe("The discount code exactly as the reader types it at checkout. Omit for an offer with no code."),
    terms: z
      .string()
      .min(1)
      .optional()
      .describe('The offer\'s terms in one short line of small print ("Ends Sunday at midnight. Excludes gift cards.").'),
    ctaLabel: z
      .string()
      .min(1)
      .optional()
      .describe("The button's visible label (plain text). Omit, with ctaHref, for no button."),
    ctaHref: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The button's destination: an absolute URL. There is no default; without one there is no button.",
      ),
  })
  .describe("Offer content: an optional eyebrow, the offer, an optional code and terms, and one button.");

export const offerTemplate = defineSectionTemplate({
  id: "offer",
  name: "Offer with code",
  category: "content",
  useWhen:
    "State one promotion as the email's moment, a big offer line with its discount code set large between two rules and the terms in small print, for sales, welcome discounts and win-back offers.",
  paramsSchema: offerParamsSchema,
  /*
    The offer is the claim: an invented "40% off" is a promise the sender
    never made. The code and terms are only shown when given.
  */
  contentRequirements: {
    copyParams: ["offer"],
    listParams: [],
    imageCount: 0,
  },
  previewParams: {
    eyebrow: "This week only",
    code: "SPRING20",
    terms: "Ends Sunday at midnight. Excludes gift cards.",
    ctaLabel: "Shop the sale",
    ctaHref: "https://example.com/sale",
  },
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.setSurface({ surface: "band", spacing: "roomy" });
    if (params.eyebrow !== undefined) {
      composer.addLeaf(eyebrowLeaf({ content: params.eyebrow, textAlign: "center" }));
    }
    composer.addLeaf(displayHeadlineLeaf({ content: params.offer, textAlign: "center", fontSize: 44 }));
    if (params.code !== undefined) {
      /*
        Rules above and below frame the code the way a coupon's dashed box
        does, in the theme's own divider style.
      */
      composer.addLeaf({ kind: "divider" });
      composer.addLeaf({
        kind: "text",
        text: textDocOf([
          paragraphNode([
            textRun(params.code, [
              { type: "bold" },
              { type: "textStyle", attrs: { fontSize: `${OFFER_CODE_FONT_SIZE}px` } },
            ]),
          ]),
        ]),
        textAlign: "center",
        letterSpacing: OFFER_CODE_LETTER_SPACING,
      });
      composer.addLeaf({ kind: "divider" });
    }
    if (params.terms !== undefined) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([
          paragraphNode([
            textRun(params.terms, [{ type: "textStyle", attrs: { fontSize: `${OFFER_TERMS_FONT_SIZE}px` } }]),
          ]),
        ]),
        textAlign: "center",
      });
    }
    if (params.ctaLabel !== undefined && params.ctaHref !== undefined) {
      composer.addLeaf({ kind: "spacer", height: 8 });
      composer.addLeaf({ kind: "button", label: params.ctaLabel, href: params.ctaHref, align: "center" });
    }
    return composer.finish();
  },
});
