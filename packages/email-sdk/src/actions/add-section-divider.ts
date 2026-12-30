import { z } from "zod";
import { buildSetDividerOperation, DIVIDER_EDGES } from "../dividers/divider-section";
import {
  DIVIDER_COUNT_RANGE,
  DIVIDER_DEPTH_RANGE,
  DIVIDER_DIRECTIONS,
  DIVIDER_LINE_WIDTH_RANGE,
  DIVIDER_ROUNDNESS_RANGE,
  DIVIDER_SHAPES,
} from "../dividers/divider-spec";
import { applyOperation } from "../operations/apply";
import type { Operation } from "../operations/ops";
import { sectionBlockIdSchema } from "../schema/ids";
import { defineEmailAction } from "./define";

/*
  `addSectionDivider`: put a shaped divider (slant, curve, wave, zigzag) on
  the top or bottom edge of a top-level section. Same principle as
  scaffoldSection: the model names the section, the edge and the style, and
  this resolves the seam (skipping any divider sections already in it),
  matches the colors to the two sections on either side and emits ONE
  operation, so one divider is one undo step:

  - an empty seam gets a new zero-padding divider section (addSection);
  - a seam that already has a divider has THAT divider changed in place
    (updateBlockProperties on its image), never a second one stacked.

  Why the edge is explicit: the old input only had `afterSectionId` (the
  seam BELOW a section). Asked for "a slant at the top of the Why You'll
  Love Them band", the model named the band itself, which addressed the
  band's bottom seam, already holding a slant, and the action refused with
  "already a divider next to section" — the owner's divider never landed on
  the top edge they asked for. `sectionId` + `edge` says what people say.
*/

const looseHexSchema = z
  .string()
  .regex(/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/)
  .describe('A hex color such as "#c8102e".');

export const addSectionDividerInputSchema = z
  .strictObject({
    name: z.literal("addSectionDivider").describe("Action discriminator."),
    sectionId: sectionBlockIdSchema
      .optional()
      .describe(
        'The content section whose edge gets the divider, e.g. the band the user named. Use it with `edge`. You may also pass the id of an existing divider section to change that divider.',
      ),
    edge: z
      .enum(DIVIDER_EDGES)
      .optional()
      .describe(
        '"top": the seam between this section and the content section above it. "bottom": the seam between this section and the one below it. Required with sectionId.',
      ),
    afterSectionId: sectionBlockIdSchema
      .optional()
      .describe("Legacy form: the same as sectionId with edge \"bottom\". Prefer sectionId + edge."),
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
    roundness: z
      .number()
      .int()
      .min(DIVIDER_ROUNDNESS_RANGE.min)
      .max(DIVIDER_ROUNDNESS_RANGE.max)
      .optional()
      .describe("Curve only: 0 is a soft arc, 70 to 90 a full rounded dome, 100 a half-ellipse. Omit for the soft arc."),
    cutIntoPhoto: z
      .boolean()
      .optional()
      .describe(
        "When a neighbor has a background photo, the photo itself ends in the shape. This happens on its own; pass false to keep a flat color beside the photo.",
      ),
  })
  .superRefine((input, context) => {
    if (input.sectionId === undefined && input.afterSectionId === undefined) {
      context.addIssue({
        code: "custom",
        path: ["sectionId"],
        message: 'Give sectionId and edge ("top" or "bottom") for the section whose edge gets the divider.',
      });
    }
    if (input.sectionId !== undefined && input.afterSectionId !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["afterSectionId"],
        message: "Give sectionId + edge or afterSectionId, not both.",
      });
    }
    if (input.sectionId !== undefined && input.edge === undefined) {
      context.addIssue({
        code: "custom",
        path: ["edge"],
        message: 'Say which edge of the section: "top" or "bottom".',
      });
    }
  })
  .describe(
    "Put a shaped divider on the top or bottom edge of one top-level section, or change the divider already on that edge.",
  );

export type AddSectionDividerInput = z.infer<typeof addSectionDividerInputSchema>;

export const addSectionDividerAction = defineEmailAction({
  name: "addSectionDivider",
  description:
    'Add or change a shaped divider (slant, curve, wave or zigzag) on the top or bottom edge of a section, drawn as an image that blends the section above into the one below. Name the section the user means and the edge: "a slant at the top of the features band" is sectionId=<the band> edge="top"; "below the hero" is sectionId=<the hero> edge="bottom". A divider is its own small section in the seam (a section holding only an <image divider=...>); if that edge already has one, this call CHANGES it in place (shape, direction, depth) instead of stacking another, so use this same call to restyle an existing divider. Colors match the two sections automatically, and next to a section with a background photo the shape cuts into the photo. Best where neighboring sections have clearly different backgrounds. Keep every divider in one email the same shape and direction unless the user asks otherwise, and use them on a few seams, not all of them.',
  kind: "content",
  schema: addSectionDividerInputSchema,
  readOnly: false,
  parallelSafe: false /* structural: sibling indices shift */,
  needsApproval: false,
  resolveOperation: (doc, input) => {
    const target =
      input.sectionId !== undefined
        ? { sectionId: input.sectionId, edge: input.edge ?? "bottom" }
        : { sectionId: input.afterSectionId!, edge: "bottom" as const };
    const result = buildSetDividerOperation({
      doc,
      ...target,
      style: {
        shape: input.shape,
        direction: input.direction,
        ...(input.depth === undefined ? {} : { depth: input.depth }),
        ...(input.count === undefined ? {} : { count: input.count }),
        ...(input.lineColor === undefined ? {} : { lineColor: input.lineColor }),
        ...(input.lineWidth === undefined ? {} : { lineWidth: input.lineWidth }),
        ...(input.roundness === undefined ? {} : { roundness: input.roundness }),
        ...(input.cutIntoPhoto === undefined ? {} : { shouldCutIntoPhoto: input.cutIntoPhoto }),
      },
      ...(input.topColor === undefined ? {} : { topColor: input.topColor }),
      ...(input.bottomColor === undefined ? {} : { bottomColor: input.bottomColor }),
    });
    if (!result.isOk) {
      return {
        isOk: false,
        errors: [{ code: result.code, message: result.message, blockId: target.sectionId }],
      };
    }
    return { isOk: true, op: result.op };
  },
  /*
    dispatchContentAction calls run with the RESOLVED operation (addSection
    for a new divider, updateBlockProperties for a changed one).
  */
  run: (doc, input) => applyOperation(doc, input as unknown as Operation),
});
