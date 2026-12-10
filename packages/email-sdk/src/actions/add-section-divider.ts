import { z } from "zod";
import { buildInsertDividerOperation } from "../dividers/divider-section";
import {
  DIVIDER_COUNT_RANGE,
  DIVIDER_DEPTH_RANGE,
  DIVIDER_DIRECTIONS,
  DIVIDER_LINE_WIDTH_RANGE,
  DIVIDER_SHAPES,
} from "../dividers/divider-spec";
import { applyOperation } from "../operations/apply";
import type { Operation } from "../operations/ops";
import { sectionBlockIdSchema } from "../schema/ids";
import { defineEmailAction } from "./define";

/*
  `addSectionDivider`: put a shaped divider (slant, curve, wave, zigzag) in
  the seam below a top-level section. Same principle as scaffoldSection: the
  model names the seam and the style, and this resolves the colors from the
  two sections, builds the zero-padding divider section and emits ONE
  addSection operation, so one divider is one undo step.
*/

const looseHexSchema = z
  .string()
  .regex(/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/)
  .describe('A hex color such as "#c8102e".');

export const addSectionDividerInputSchema = z
  .strictObject({
    name: z.literal("addSectionDivider").describe("Action discriminator."),
    afterSectionId: sectionBlockIdSchema.describe(
      "The top-level section the divider goes directly BELOW. The divider takes this section's background as its top color and the next section's as its bottom color.",
    ),
    shape: z
      .enum(DIVIDER_SHAPES)
      .describe(
        '"slant" (diagonal edge), "curve" (one arc), "wave", "zigzag" or "straight". Use ONE shape for every divider in an email.',
      ),
    direction: z
      .enum(DIVIDER_DIRECTIONS)
      .describe(
        '"down": a slant falls left to right and a curve bulges into the section below. "up" mirrors it. Use ONE direction for every divider in an email so the slants run parallel.',
      ),
    depth: z
      .number()
      .int()
      .min(DIVIDER_DEPTH_RANGE.min)
      .max(DIVIDER_DEPTH_RANGE.max)
      .optional()
      .describe("Height in pixels at a 600px email (a slant of 40 is about 4 degrees). Omit for the shape's default."),
    count: z
      .number()
      .int()
      .min(DIVIDER_COUNT_RANGE.min)
      .max(DIVIDER_COUNT_RANGE.max)
      .optional()
      .describe("Waves or teeth across the email (wave and zigzag only). Omit for the default."),
    topColor: looseHexSchema
      .optional()
      .describe("Override the color above the edge. Omit to match the section above."),
    bottomColor: looseHexSchema
      .optional()
      .describe("Override the color below the edge. Omit to match the section below."),
    lineColor: looseHexSchema.optional().describe("An accent line along the edge. Omit for none."),
    lineWidth: z
      .number()
      .int()
      .min(DIVIDER_LINE_WIDTH_RANGE.min)
      .max(DIVIDER_LINE_WIDTH_RANGE.max)
      .optional()
      .describe("Accent line width in pixels (default 2 when lineColor is set)."),
  })
  .describe("Insert a shaped section divider in the seam below one top-level section.");

export type AddSectionDividerInput = z.infer<typeof addSectionDividerInputSchema>;

export const addSectionDividerAction = defineEmailAction({
  name: "addSectionDivider",
  description:
    "Add a shaped divider (slant, curve, wave or zigzag) between two sections, drawn as an image that blends the section above into the one below. Colors match the two sections automatically. Best where neighboring sections have clearly different backgrounds (a colored band next to a white one). Keep every divider in one email the same shape and direction, and use them on a few seams, not all of them. To change a divider, remove its section and add a new one.",
  kind: "content",
  schema: addSectionDividerInputSchema,
  readOnly: false,
  parallelSafe: false /* structural: sibling indices shift */,
  needsApproval: false,
  resolveOperation: (doc, input) => {
    const result = buildInsertDividerOperation({
      doc,
      afterSectionId: input.afterSectionId,
      style: {
        shape: input.shape,
        direction: input.direction,
        ...(input.depth === undefined ? {} : { depth: input.depth }),
        ...(input.count === undefined ? {} : { count: input.count }),
        ...(input.lineColor === undefined ? {} : { lineColor: input.lineColor }),
        ...(input.lineWidth === undefined ? {} : { lineWidth: input.lineWidth }),
      },
      ...(input.topColor === undefined ? {} : { topColor: input.topColor }),
      ...(input.bottomColor === undefined ? {} : { bottomColor: input.bottomColor }),
    });
    if (!result.isOk) {
      return {
        isOk: false,
        errors: [{ code: result.code, message: result.message, blockId: input.afterSectionId }],
      };
    }
    return { isOk: true, op: result.op };
  },
  /*
    dispatchContentAction calls run with the RESOLVED addSection operation.
  */
  run: (doc, input) => applyOperation(doc, input as unknown as Operation),
});
