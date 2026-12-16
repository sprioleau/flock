import { z } from "zod";
import { blockSchema } from "../schema/blocks";
import { blockIdSchema, sectionBlockIdSchema } from "../schema/ids";
import {
  componentDefinitionSchema,
  componentIdSchema,
  instanceOverridesSchema,
  storedBlockSchema,
} from "./schema";

/*
  Component operations. Each one returns an exact inverse, like every other
  operation, so undo, redo and the history log need nothing new.

  They are deliberately NOT in OPERATION_NAMES: that list is what becomes
  agent tools, and component edits are taught only to documents that need
  them (components/candidates.ts). Agents reach
  them through the markup edit script only.
*/

export const createComponentOperationSchema = z
  .strictObject({
    name: z.literal("createComponent"),
    sectionId: sectionBlockIdSchema.describe("The ordinary section to turn into a component and its first instance."),
    componentId: componentIdSchema,
    componentName: z.string().min(1).max(80).describe("A short human name for the component."),
    rootId: sectionBlockIdSchema
      .optional()
      .describe("Id for the definition's section. Omit for one derived from the component id."),
  })
  .describe(
    "Makes a component from a section: its subtree becomes the definition (child ids kept as the stable ids overrides use) and the section becomes the first instance, with no overrides.",
  );

export type CreateComponentOperation = z.infer<typeof createComponentOperationSchema>;

export const dissolveComponentOperationSchema = z
  .strictObject({
    name: z.literal("dissolveComponent"),
    componentId: componentIdSchema,
  })
  .describe(
    "The exact inverse of createComponent: the component's only instance (with no overrides) gets the definition's blocks back under their own ids and the definition is removed.",
  );

export type DissolveComponentOperation = z.infer<typeof dissolveComponentOperationSchema>;

export const defineComponentOperationSchema = z
  .strictObject({
    name: z.literal("defineComponent"),
    componentId: componentIdSchema,
    component: componentDefinitionSchema
      .nullable()
      .describe("The new definition, or null to delete one that has no instances."),
  })
  .describe(
    "Sets, replaces or deletes a component definition. A changed base reaches every instance except where an instance overrides it.",
  );

export type DefineComponentOperation = z.infer<typeof defineComponentOperationSchema>;

export const placeInstanceOperationSchema = z
  .strictObject({
    name: z.literal("placeInstance"),
    sectionId: sectionBlockIdSchema.describe("A fresh id for the instance section."),
    componentId: componentIdSchema,
    index: z.number().int().min(0).describe("Position among the email's sections."),
    overrides: instanceOverridesSchema.optional(),
  })
  .describe("Places an instance of a component as a section of the email.");

export type PlaceInstanceOperation = z.infer<typeof placeInstanceOperationSchema>;

export const setInstanceOverrideOperationSchema = z
  .strictObject({
    name: z.literal("setInstanceOverride"),
    blockId: sectionBlockIdSchema.describe("The instance section."),
    childId: blockIdSchema.describe("The component's stable child id (its section id for section-level overrides)."),
    properties: z
      .record(z.string(), z.unknown())
      .describe("Properties to override; null clears an override so the base shows through again."),
  })
  .describe("Sets or clears overrides on one child of an instance.");

export type SetInstanceOverrideOperation = z.infer<typeof setInstanceOverrideOperationSchema>;

export const detachInstanceOperationSchema = z
  .strictObject({
    name: z.literal("detachInstance"),
    blockId: sectionBlockIdSchema.describe("The instance section to turn into ordinary blocks."),
  })
  .describe("Replaces an instance with the ordinary blocks it renders as; later base changes no longer reach it.");

export type DetachInstanceOperation = z.infer<typeof detachInstanceOperationSchema>;

export const replaceSectionOperationSchema = z
  .strictObject({
    name: z.literal("replaceSection"),
    section: storedBlockSchema.describe("The section to put in place of the section with the same id."),
    children: z.array(blockSchema).describe("The new section's whole subtree, root-first."),
  })
  .describe("Swaps a section and its subtree in place (the inverse of detachInstance).");

export type ReplaceSectionOperation = z.infer<typeof replaceSectionOperationSchema>;

export const COMPONENT_OPERATION_NAMES = [
  "createComponent",
  "dissolveComponent",
  "defineComponent",
  "placeInstance",
  "setInstanceOverride",
  "detachInstance",
  "replaceSection",
] as const;

export type ComponentOperationName = (typeof COMPONENT_OPERATION_NAMES)[number];
