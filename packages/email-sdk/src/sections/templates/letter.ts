import { z } from "zod";
import {
  createSectionComposer,
  eyebrowLeaf,
  imageSrcParamSchema,
  paragraphNode,
  resolveImageSrc,
  textDocOf,
  textRun,
} from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `letter` — a personal note from a named person: a portrait cut to an arch,
  the note in left-aligned body text, then a signature line (name in bold,
  role as tracked caps). No button: a letter that ends in a sales pitch stops
  reading as a letter. An optional sign-off link stays a quiet text link.

  An arch rather than a circle because email cannot crop: a circle on a
  portrait photo renders as an egg, while an arch suits any portrait and
  turns a square into a dome.
*/

export const letterParamsSchema = z
  .strictObject({
    note: z
      .string()
      .min(1)
      .default(
        "When we started, we wanted to make one thing really well.\n\nA lot has changed since then, but that hasn't. Thank you for being here for it.",
      )
      .describe("The personal note in the sender's own voice. Separate paragraphs with a blank line."),
    signatureName: z
      .string()
      .min(1)
      .default("Alex Rivera")
      .describe("The name the note is signed with."),
    signatureRole: z
      .string()
      .min(1)
      .optional()
      .describe('Optional role under the name (e.g. "Founder"). Shown in tracked capitals.'),
    imageAlt: z
      .string()
      .min(1)
      .default("Portrait of the author")
      .describe("Describes the portrait (required for accessibility)."),
    imageSrc: imageSrcParamSchema,
    linkLabel: z
      .string()
      .min(1)
      .optional()
      .describe("Optional quiet text link after the signature (e.g. \"Read the whole story\"). Omit, with linkHref, for none."),
    linkHref: z
      .string()
      .min(1)
      .optional()
      .describe("The text link's destination: an absolute URL, mailto:, or merge tag. Without one there is no link."),
  })
  .describe("Letter content: the note, its signature, the author's portrait and an optional text link.");

/*
  A note's paragraphs: blank-line separated, with stray whitespace trimmed.
*/
function splitNote(note: string): string[] {
  return note
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}

export const letterTemplate = defineSectionTemplate({
  id: "letter",
  name: "Letter",
  category: "content",
  useWhen:
    "Speak personally with a note from a named person: an arch-cut portrait, a few short paragraphs in their voice and a signature, with no button.",
  paramsSchema: letterParamsSchema,
  /*
    A signed note is words attributed to a person, the same risk as a testimonial: both must be real.
  */
  contentRequirements: {
    copyParams: ["note", "signatureName"],
    listParams: [],
    imageCount: 1,
  },
  previewParams: { signatureRole: "Founder" },
  modelFacingParamsSchema: letterParamsSchema.omit({ imageSrc: true }),
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.addLeaf({
      kind: "image",
      src: resolveImageSrc({ src: params.imageSrc, width: 400, height: 400 }),
      alt: params.imageAlt,
      width: 140,
      align: "left",
      shape: "arch-top",
    });
    /*
      One text block per paragraph: paragraphs inside a block carry no
      margin, so the block padding is what separates them.
    */
    for (const paragraph of splitNote(params.note)) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([paragraphNode(paragraph)]),
        textAlign: "left",
        lineHeight: 1.7,
      });
    }
    composer.addLeaf({
      kind: "text",
      text: textDocOf([paragraphNode([textRun(params.signatureName, [{ type: "bold" }])])]),
      textAlign: "left",
    });
    if (params.signatureRole !== undefined) {
      composer.addLeaf(eyebrowLeaf({ content: params.signatureRole, textAlign: "left" }));
    }
    if (params.linkLabel !== undefined && params.linkHref !== undefined) {
      composer.addLeaf({ kind: "link", text: params.linkLabel, href: params.linkHref, align: "left" });
    }
    return composer.finish();
  },
});
