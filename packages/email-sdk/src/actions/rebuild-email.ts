import { z } from "zod";
import { AUTO_DIVIDER_CHOICES } from "../dividers/auto-dividers";
import type { Operation } from "../operations/ops";
import type { RandomFn } from "../schema/ids";
import { ROOT_BLOCK_ID } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import {
  buildComposedDrafts,
  draftSectionPlanSchema,
  MAX_DRAFT_PLAN_SECTIONS,
  type BrandCompositionTreatment,
  type ComposedDraftComposition,
} from "./compose-draft";

/*
  rebuildEmail: redesign the email the user is ON, as ONE call.

  WHY THIS EXISTS. A reported turn: "Completely redesign this email, make it
  more dynamic, with a strong call to action." The agent loaded the layout
  skill, removed the old sections in one call, built ONE section in the next,
  and the turn ended there: no header, no footer, a grey placeholder where
  the product photo had been. Three facts made that the expected outcome,
  not bad luck:

  1. A whole-email rebuild had no single-call form. createDraft composes a
     complete email (header, body, footer, carry-over copy, composition
     rules) but only into a NEW draft. On the draft in view the only route
     was one edit or scaffoldSection call per section, and the small models
     this app runs emit those one response at a time.
  2. Every client-applied call costs a browser round trip, and a turn allowed
     one automatic continuation. Removing + one section used the whole budget.
  3. Section templates take no image from the model, and nothing on the
     agent path filled their placeholders from the user's images.

  This action fixes (1): the model sends the plan it would have sent to
  createDraft, and the browser replaces the draft's sections with the
  composed email in ONE all-or-nothing batch. Copy the plan leaves out is
  carried over from the draft being replaced (read before anything is
  removed), the draft keeps its theme, and the whole rebuild reverts as one
  AI batch. The app fills image placeholders from the user's own images
  before dispatch (see apps/web agent-image-fill).
*/

export const rebuildEmailInputSchema = z
  .strictObject({
    sections: z
      .array(draftSectionPlanSchema)
      .min(1)
      .max(MAX_DRAFT_PLAN_SECTIONS)
      .describe(
        "The redesigned email's sections in reading order: a header, several body sections (a hero, then supporting sections such as product, feature columns, image gallery or mosaic, testimonial or stats, and a closing call to action), and a footer. A missing header, body or footer is added for you. Write each section's copy from the current email's content and the user's request; any copy you leave out is carried over from the current email.",
      ),
    dividers: z
      .enum(AUTO_DIVIDER_CHOICES)
      .optional()
      .describe(
        'Shaped dividers between sections whose backgrounds clearly differ, in ONE style: "slant", "curve", "wave" or "zigzag". "auto" (the default) picks one; "none" keeps plain seams.',
      ),
  })
  .describe("A complete new layout for the email the user is on.");

export type RebuildEmailInput = z.infer<typeof rebuildEmailInputSchema>;

export const rebuildEmailCommandSchema = z
  .strictObject({
    type: z.literal("rebuildEmail").describe("Command discriminator."),
    sections: z.array(draftSectionPlanSchema).min(1).max(MAX_DRAFT_PLAN_SECTIONS).describe("The plan."),
    dividers: z.enum(AUTO_DIVIDER_CHOICES).optional().describe("Divider style choice."),
  })
  .describe("Client command: replace the current draft's sections with a composed email.");

export type RebuildEmailCommand = z.infer<typeof rebuildEmailCommandSchema>;

export function resolveRebuildEmailCommand(input: RebuildEmailInput): RebuildEmailCommand {
  return {
    type: "rebuildEmail",
    sections: input.sections,
    ...(input.dividers === undefined ? {} : { dividers: input.dividers }),
  };
}

export interface BuildEmailRebuildInput {
  doc: EmailDocument;
  command: RebuildEmailCommand;
  brandTreatment?: BrandCompositionTreatment;
  random?: RandomFn;
}

export interface EmailRebuild {
  /*
    removeBlock for every existing section, then one addSection per new
    section (dividers included). No applyTheme: the draft keeps its theme.
  */
  ops: Operation[];
  removedSectionCount: number;
  addedSectionCount: number;
  composition: ComposedDraftComposition;
}

export function buildEmailRebuild({
  doc,
  command,
  brandTreatment,
  random = Math.random,
}: BuildEmailRebuildInput): EmailRebuild {
  const root = doc[ROOT_BLOCK_ID];
  const rootGlobals = root !== undefined && root.type === "root" ? root.properties.globals : undefined;
  /*
    The source doc is read BEFORE any removal, so carry-over copy comes from
    the email being replaced. The current globals are passed as the theme so
    divider colours and brand treatment match, and the applyTheme op that
    produces is dropped: the draft already wears it.
  */
  const [composed] = buildComposedDrafts({
    sourceDoc: doc,
    command: {
      type: "createDraft",
      count: 1,
      drafts: [
        {
          sections: command.sections,
          ...(command.dividers === undefined ? {} : { dividers: command.dividers }),
        },
      ],
      shouldInheritTheme: true,
    },
    shouldCarryOverSourceCopy: true,
    ...(rootGlobals === undefined ? {} : { themeGlobals: rootGlobals }),
    ...(brandTreatment === undefined ? {} : { brandTreatment }),
    random,
  });
  const addOps = (composed?.ops ?? []).filter((op) => op.name !== "applyTheme");
  const existingSectionIds =
    root !== undefined ? [...(root.childrenIds as readonly string[])] : [];
  const removeOps: Operation[] = existingSectionIds.map((blockId) => ({
    name: "removeBlock",
    blockId,
  }));
  return {
    ops: [...removeOps, ...addOps],
    removedSectionCount: existingSectionIds.length,
    addedSectionCount: addOps.filter((op) => op.name === "addSection").length,
    composition: composed?.composition ?? {
      plannedSectionCount: 0,
      carriedOverSectionCount: 0,
      templateDefaultSectionCount: 0,
      substitutedSectionCount: 0,
      droppedSectionCount: 0,
    },
  };
}
