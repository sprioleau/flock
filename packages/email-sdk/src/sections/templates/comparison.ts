import { z } from "zod";
import {
  createSectionComposer,
  eyebrowLeaf,
  headingNode,
  imageSrcParamSchema,
  paragraphNode,
  resolveImageSrc,
  textDocOf,
  textRun,
  type LeafSpec,
} from "../build-helpers";
import type { ColumnSpec } from "../build-columns";
import { defineSectionTemplate } from "../types";

/*
  `comparison` — two options side by side over 2 to 6 short rows. Each row
  is a label and, for each option, a check, a cross or a short value
  ("12 hrs", "$29"). Optional photos and prices head the two columns, one
  option can carry a small badge ("Best value"), and one button sits under
  the table with an optional text link to a fuller comparison.

  `pricing` presents ONE plan; this is for two plans, two sizes, or "us vs
  the alternative".

  Every row is a 40/30/30 row of columns over a divider, so the labels and
  the marks line up on every row. The cells hold a few characters each,
  so the table stays side by side on phones (render/mobile.ts stacks a row
  only when a column carries running copy), which is the point of it.
*/

/*
  The marks a cell's value turns into. Text glyphs, not pictures: they take
  the theme's ink, so they restyle with every theme and survive blocked
  images.
*/
export const COMPARISON_CHECK_MARK = "✓";
export const COMPARISON_CROSS_MARK = "✕";

const YES_VALUES: ReadonlySet<string> = new Set(["yes", "y", "true", "✓", "✔"]);
const NO_VALUES: ReadonlySet<string> = new Set(["no", "n", "false", "✕", "✗", "x", "-", "—"]);

/*
  A cell's value as it shows: "yes" a check, "no" a cross, anything else
  as written.
*/
export function comparisonCellText(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (YES_VALUES.has(normalized)) {
    return COMPARISON_CHECK_MARK;
  }
  if (NO_VALUES.has(normalized)) {
    return COMPARISON_CROSS_MARK;
  }
  return value.trim();
}

const modelFacingOptionSchema = z
  .strictObject({
    name: z.string().min(1).describe('The option\'s short name, one to three words ("Classic", "Pro").'),
    price: z
      .string()
      .min(1)
      .optional()
      .describe('Optional price under the name, as display text ("$29/mo"). Omit for none.'),
    imageAlt: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Alt text for an optional photo above the name. Give it on both options or on neither: photos show only when both have one.",
      ),
  })
  .describe("One option being compared: its name, an optional price and an optional photo.");

const optionSchema = modelFacingOptionSchema.extend({ imageSrc: imageSrcParamSchema });

const rowSchema = z
  .strictObject({
    label: z.string().min(1).describe('What this row compares, a few words ("Battery life").'),
    first: z
      .string()
      .min(1)
      .describe('The first option\'s value: "yes" for a check, "no" for a cross, or a short value ("12 hrs").'),
    second: z
      .string()
      .min(1)
      .describe('The second option\'s value: "yes" for a check, "no" for a cross, or a short value ("8 hrs").'),
  })
  .describe("One row of the comparison: a label and each option's value.");

const DEFAULT_OPTIONS = [
  { name: "Classic", price: "$29" },
  { name: "Pro", price: "$49" },
];

const DEFAULT_ROWS = [
  { label: "Unlimited projects", first: "yes", second: "yes" },
  { label: "Team workspaces", first: "no", second: "yes" },
  { label: "Priority support", first: "no", second: "yes" },
  { label: "Storage", first: "10 GB", second: "1 TB" },
];

const OPTIONS_DESCRIPTION = "Exactly two options, in the order their columns read left to right.";

const commonParams = {
  heading: z
    .string()
    .min(1)
    .optional()
    .describe("Optional short heading above the table. Omit for the table alone."),
  rows: z
    .array(rowSchema)
    .min(2)
    .max(6)
    .default(DEFAULT_ROWS)
    .describe("2–6 rows, top to bottom. Keep labels and values short: the table stays side by side on phones."),
  badge: z
    .strictObject({
      option: z.enum(["first", "second"]).describe("Which option carries the badge."),
      label: z.string().min(1).describe('The badge, two or three words ("Best value", "Most popular").'),
    })
    .optional()
    .describe("Optional small badge over one option's name. Omit for none."),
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
  linkLabel: z
    .string()
    .min(1)
    .optional()
    .describe('Optional quiet text link under the button ("See the full comparison"). Omit, with linkHref, for none.'),
  linkHref: z
    .string()
    .min(1)
    .optional()
    .describe("The text link's destination: an absolute URL. Without one there is no link."),
};

const COMPARISON_PARAMS_DESCRIPTION =
  "Comparison content: an optional heading, two options, 2–6 rows, an optional badge, one button and an optional text link.";

export const comparisonParamsSchema = z
  .strictObject({
    ...commonParams,
    options: z.array(optionSchema).length(2).default(DEFAULT_OPTIONS).describe(OPTIONS_DESCRIPTION),
  })
  .describe(COMPARISON_PARAMS_DESCRIPTION);

/*
  An option is a LIST item, so its image-source override is dropped by
  declaring the item in both widths (as image-gallery does).
*/
const comparisonModelFacingParamsSchema = z
  .strictObject({
    ...commonParams,
    options: z.array(modelFacingOptionSchema).length(2).default(DEFAULT_OPTIONS).describe(OPTIONS_DESCRIPTION),
  })
  .describe(COMPARISON_PARAMS_DESCRIPTION);

/*
  The label column and the two option columns, every row alike.
*/
export const COMPARISON_COLUMN_WIDTHS = [40, 30, 30] as const;

type ComparisonOption = z.infer<typeof optionSchema>;

function cellColumn(widthPercent: number, leaves: LeafSpec[]): ColumnSpec {
  return { widthPercent, verticalAlign: "middle", leaves };
}

function headerColumn(widthPercent: number, leaves: LeafSpec[]): ColumnSpec {
  return { widthPercent, verticalAlign: "top", leaves };
}

/*
  A check or a cross is set a size up from body so it reads as a mark, not
  a stray character; a short value stays body size, in bold.
*/
export const COMPARISON_MARK_FONT_SIZE = 20;

function valueLeaf(value: string): LeafSpec {
  const text = comparisonCellText(value);
  const isMark = text === COMPARISON_CHECK_MARK || text === COMPARISON_CROSS_MARK;
  return {
    kind: "text",
    text: textDocOf([
      paragraphNode([
        textRun(text, [
          { type: "bold" },
          ...(isMark ? [{ type: "textStyle" as const, attrs: { fontSize: `${COMPARISON_MARK_FONT_SIZE}px` } }] : []),
        ]),
      ]),
    ]),
    textAlign: "center",
  };
}

function optionHeaderLeaves({
  option,
  badge,
  isShowingPhoto,
}: {
  option: ComparisonOption;
  badge: string | undefined;
  isShowingPhoto: boolean;
}): LeafSpec[] {
  const leaves: LeafSpec[] = [];
  if (isShowingPhoto) {
    leaves.push({
      kind: "image",
      src: resolveImageSrc({ src: option.imageSrc, width: 240, height: 240 }),
      alt: option.imageAlt ?? option.name,
      width: 96,
      aspect: "1:1",
      align: "center",
    });
  }
  leaves.push({
    kind: "text",
    text: textDocOf([
      paragraphNode([textRun(option.name, [{ type: "bold" }])]),
      ...(option.price !== undefined ? [paragraphNode(option.price)] : []),
    ]),
    textAlign: "center",
  });
  /*
    The badge goes last, so the two photos and names stay level whichever
    option carries it.
  */
  if (badge !== undefined) {
    leaves.push(eyebrowLeaf({ content: badge, textAlign: "center" }));
  }
  return leaves;
}

export const comparisonTemplate = defineSectionTemplate({
  id: "comparison",
  name: "Comparison",
  category: "content",
  useWhen:
    "Compare exactly two options side by side over 2–6 short rows of checks, crosses or short values, for two plans, two sizes or a product against the alternative, with one button under the table.",
  paramsSchema: comparisonParamsSchema,
  /*
    Every check and cross is a claim about a real product, and the rows are
    the claim: an invented "✓ Waterproof" is as false as an invented quote.
  */
  contentRequirements: {
    copyParams: [],
    listParams: [
      { param: "options", minimumCount: 2 },
      { param: "rows", minimumCount: 2 },
    ],
    imageCount: 0,
  },
  previewParams: {
    heading: "Find your plan",
    badge: { option: "second", label: "Best value" },
    ctaLabel: "Compare plans",
    ctaHref: "https://example.com/pricing",
  },
  modelFacingParamsSchema: comparisonModelFacingParamsSchema,
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    const [labelWidth, firstWidth, secondWidth] = COMPARISON_COLUMN_WIDTHS;
    const [first, second] = params.options as [ComparisonOption, ComparisonOption];
    if (params.heading !== undefined) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([headingNode({ level: 2, content: params.heading })]),
        textAlign: "center",
      });
    }
    /*
      Photos only when both options have one: a photo over one column only
      would knock the names out of line.
    */
    const isShowingPhotos = first.imageAlt !== undefined && second.imageAlt !== undefined;
    const badgeFor = (option: "first" | "second"): string | undefined =>
      params.badge?.option === option ? params.badge.label : undefined;
    /*
      The label column of the header row holds a no-break space, not
      nothing: an empty column is an editor drop zone that export strips,
      which would pull the option columns out from over their marks.
    */
    composer.addColumns([
      headerColumn(labelWidth, [{ kind: "text", text: textDocOf([paragraphNode("\u00a0")]) }]),
      headerColumn(firstWidth, optionHeaderLeaves({ option: first, badge: badgeFor("first"), isShowingPhoto: isShowingPhotos })),
      headerColumn(secondWidth, optionHeaderLeaves({ option: second, badge: badgeFor("second"), isShowingPhoto: isShowingPhotos })),
    ]);
    for (const row of params.rows) {
      composer.addLeaf({ kind: "divider" });
      composer.addColumns([
        cellColumn(labelWidth, [{ kind: "text", text: textDocOf([paragraphNode(row.label)]), textAlign: "left" }]),
        cellColumn(firstWidth, [valueLeaf(row.first)]),
        cellColumn(secondWidth, [valueLeaf(row.second)]),
      ]);
    }
    composer.addLeaf({ kind: "divider" });
    /*
      A button with nowhere to go is a dead button; leave it out. Likewise the link.
    */
    if (params.ctaLabel !== undefined && params.ctaHref !== undefined) {
      composer.addLeaf({ kind: "spacer", height: 8 });
      composer.addLeaf({ kind: "button", label: params.ctaLabel, href: params.ctaHref, align: "center" });
    }
    if (params.linkLabel !== undefined && params.linkHref !== undefined) {
      composer.addLeaf({ kind: "link", text: params.linkLabel, href: params.linkHref, align: "center" });
    }
    return composer.finish();
  },
});
