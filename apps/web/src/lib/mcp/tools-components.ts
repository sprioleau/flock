import "server-only";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { emailDocumentSchema, getSectionTemplate, ROOT_BLOCK_ID, type Block, type Operation } from "@flock/email-sdk";
import { ConvexError } from "convex/values";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { getLiveThemeVariations, type BrandKit } from "@/lib/brand-kit";
import { applyBrandWebFontsToOps } from "@/lib/brand-kit-web-fonts";
import {
  ComponentError,
  describeComponent,
  describeSlots,
  fillComponent,
  liftComponent,
  MAX_COMPONENT_SECTIONS,
  type ComponentSlot,
  type SlotFills,
} from "@/lib/brand-components/brand-component";
import { computeNextDraftName } from "@/components/studio/drafts/draft-naming";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { errorResult, screenshotBlocks, type RegisterTools } from "./tool-kit";
import { buildEditorUrl, createConvexBackend, loadOwnedDraft, previewDoc, type DraftPreview } from "./tools";

/*
  Brand component tools: compose new drafts out of the brand's own modules.

  analyze_campaigns lists the modules the brand's past emails reuse, with
  the draft and section ids of each. save_brand_component lifts one into the
  brand kit; list_brand_components shows what the brand has with every slot
  to fill; create_brand_draft builds a new draft from those components (and
  catalog sections where the brand has nothing better), on any of the
  person's emails, the reference canvas included, so the new draft sits
  beside the campaigns it learned from.
*/

const MAX_BRAND_DRAFT_SECTIONS = 16;

/*
  ---------------------------------------------------------------------------
  Loading
  ---------------------------------------------------------------------------
*/

async function requireKit(caller: McpCaller, brandKitId: string): Promise<BrandKit & { kitId: string }> {
  const kit = await caller.convex
    .query(api.brandKits.getBrandKitById, { sessionId: caller.sessionId, kitId: brandKitId as Id<"brandKits"> })
    .catch(() => null);
  if (kit === null) {
    throw new McpToolError(`No brand kit with id ${brandKitId}.`, { code: "NOT_FOUND", next: "Call list_brands for your brand kit ids." });
  }
  return kit as unknown as BrandKit & { kitId: string };
}

export interface BrandComponentSummary {
  componentId: string;
  name: string;
  useWhen?: string;
  slots: ComponentSlot[];
  blocks: Block[];
}

export async function listComponents(caller: McpCaller, brandKitId: string): Promise<BrandComponentSummary[]> {
  await requireKit(caller, brandKitId);
  const rows = await caller.convex.query(api.savedSections.listBrandComponents, {
    sessionId: caller.sessionId,
    kitId: brandKitId as Id<"brandKits">,
  });
  return rows.map((row) => {
    const blocks = row.blocks as Block[];
    return {
      componentId: row._id,
      name: row.name,
      ...(row.useWhen === undefined ? {} : { useWhen: row.useWhen }),
      slots: describeSlots(blocks),
      blocks,
    };
  });
}

function asToolError(error: unknown, next: string): never {
  if (error instanceof ComponentError) {
    throw new McpToolError(error.message, { code: "INVALID_INPUT", next });
  }
  if (error instanceof ConvexError && typeof error.data === "string") {
    throw new McpToolError(error.data, { code: "INVALID_INPUT", next });
  }
  throw error;
}

/*
  ---------------------------------------------------------------------------
  save_brand_component
  ---------------------------------------------------------------------------
*/

export async function saveComponent({
  caller,
  brandKitId,
  documentId,
  sectionIds,
  name,
  useWhen,
}: {
  caller: McpCaller;
  brandKitId: string;
  documentId: string;
  sectionIds: string[];
  name: string;
  useWhen: string | undefined;
}): Promise<BrandComponentSummary> {
  await requireKit(caller, brandKitId);
  const draft = await loadOwnedDraft(caller, documentId);
  let blocks: Block[];
  try {
    blocks = liftComponent({ doc: draft.doc, sectionIds });
  } catch (error) {
    asToolError(error, "Pass consecutive section ids from analyze_campaigns or get_email_outline.");
  }
  try {
    const { savedSectionId } = await caller.convex.mutation(api.savedSections.saveBrandComponent, {
      sessionId: caller.sessionId,
      kitId: brandKitId as Id<"brandKits">,
      name,
      blocks,
      sourceDocumentId: draft.documentId as Id<"documents">,
      ...(useWhen === undefined ? {} : { useWhen }),
    });
    return { componentId: savedSectionId, name, ...(useWhen === undefined ? {} : { useWhen }), slots: describeSlots(blocks), blocks };
  } catch (error) {
    asToolError(error, "Save a smaller module, or remove a component the brand no longer needs.");
  }
}

/*
  ---------------------------------------------------------------------------
  create_brand_draft
  ---------------------------------------------------------------------------
*/

const slotFillSchema = z.union([
  z.strictObject({ keep: z.literal(true) }).describe("Keep the reference's content as it is (logos, a sign-off, a fixed strip)."),
  z.strictObject({ remove: z.literal(true) }).describe("Leave this slot out of the new draft."),
  z.strictObject({ text: z.string().min(1).max(2000) }).describe("New copy for a text slot. A blank line starts a new paragraph; a single line break stays a line break."),
  z
    .strictObject({ label: z.string().min(1).max(120), href: z.string().url().optional() })
    .describe("New label (and link) for a button or link slot."),
  z
    .strictObject({ src: z.string().url().startsWith("https://"), alt: z.string().min(1).max(300), href: z.string().url().optional() })
    .describe("A new photo for an image slot: an https image URL (list_images, the brand kit's photos or a generated image) and its alt text."),
]);

const brandDraftSectionSchema = z.union([
  z
    .strictObject({
      componentId: z.string().min(1).describe("A component from list_brand_components."),
      fills: z
        .record(z.string(), slotFillSchema)
        .describe("Every slot of the component by slotId: new copy, a new photo, keep or remove. Logos may be left out."),
    })
    .describe("One of the brand's own components, filled for this campaign."),
  z
    .strictObject({
      templateId: z.string().min(1).describe("A Flock section template (list_section_templates), for a module the brand has no component for."),
      params: z.record(z.string(), z.unknown()).describe("The template's params, written for this campaign."),
    })
    .describe("A Flock catalog section, styled with the brand kit."),
]);

type BrandDraftSection = z.infer<typeof brandDraftSectionSchema>;

export async function createBrandDraft({
  caller,
  origin,
  brandKitId,
  emailId,
  emailName,
  draftName,
  sections,
}: {
  caller: McpCaller;
  origin: string;
  brandKitId: string;
  emailId: string | undefined;
  emailName: string | undefined;
  draftName: string;
  sections: BrandDraftSection[];
}): Promise<DraftPreview & { emailId: string }> {
  const kit = await requireKit(caller, brandKitId);
  const components = new Map((await listComponents(caller, brandKitId)).map((component) => [component.componentId, component]));

  const ops: Operation[] = [];
  const liveTheme = getLiveThemeVariations(kit.variations)[0];
  if (liveTheme !== undefined) {
    ops.push({ name: "applyTheme", globals: liveTheme.globals } as Operation);
  }
  const usedIds = new Set<string>([ROOT_BLOCK_ID]);
  const problems: string[] = [];
  sections.forEach((section, index) => {
    const label = `Section ${index + 1}`;
    if ("componentId" in section) {
      const component = components.get(section.componentId);
      if (component === undefined) {
        problems.push(`${label}: no component ${section.componentId} on this brand. Call list_brand_components.`);
        return;
      }
      try {
        const filled = fillComponent({ blocks: component.blocks, fills: section.fills as SlotFills, usedIds });
        for (const block of [filled.section, ...filled.children]) {
          usedIds.add(block.id);
        }
        ops.push({ name: "addSection", section: filled.section, index: ops.filter((op) => op.name === "addSection").length, children: filled.children });
      } catch (error) {
        problems.push(`${label} (${component.name}): ${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    }
    const template = getSectionTemplate(section.templateId);
    if (template === undefined) {
      problems.push(`${label}: no section template "${section.templateId}". Call list_section_templates.`);
      return;
    }
    const parsed = template.paramsSchema.safeParse(section.params);
    if (!parsed.success) {
      problems.push(`${label} (${section.templateId}): ${z.prettifyError(parsed.error).replaceAll("\n", " ")}`);
      return;
    }
    let built = template.build({ params: parsed.data });
    while ([built.section, ...built.children].some((block) => usedIds.has(block.id))) {
      built = template.build({ params: parsed.data });
    }
    for (const block of [built.section, ...built.children]) {
      usedIds.add(block.id);
    }
    ops.push({ name: "addSection", section: built.section, index: ops.filter((op) => op.name === "addSection").length, children: built.children });
  });
  if (problems.length > 0) {
    throw new McpToolError(`Nothing was created. Fix these sections and call create_brand_draft again:\n${problems.join("\n")}`, {
      code: "INVALID_INPUT",
      next: "Call list_brand_components for slot ids, then pass a fill (or keep or remove) for every slot.",
    });
  }

  let canvasId: string;
  let documentId: Id<"documents">;
  let name = draftName;
  if (emailId !== undefined) {
    const canvases = await caller.convex.query(api.canvases.listMyCanvases, {});
    if (!canvases.some((canvas) => canvas.canvasId === emailId)) {
      throw new McpToolError(`No email with id ${emailId}.`, { code: "NOT_FOUND", next: "Call list_emails for your email ids." });
    }
    const existing = await caller.convex.query(api.documents.listDocumentsByCanvas, { canvasId: emailId as Id<"canvases"> });
    name = computeNextDraftName({ existingNames: existing.map((draft) => draft.name), preferredName: draftName });
    const created = await caller.convex.mutation(api.documents.createDocument, {
      sessionId: caller.sessionId,
      canvasId: emailId as Id<"canvases">,
      name,
      shouldSeedEmpty: true,
    });
    canvasId = emailId;
    documentId = created.documentId;
  } else {
    const created = await caller.convex.mutation(api.documents.createDocument, {
      sessionId: caller.sessionId,
      canvasTitle: emailName ?? draftName,
      name,
      shouldSeedEmpty: true,
    });
    canvasId = created.canvasId;
    documentId = created.documentId;
    await caller.convex.mutation(api.brandKits.bindKitToCanvas, {
      canvasId: canvasId as Id<"canvases">,
      sessionId: caller.sessionId,
      kitId: brandKitId as Id<"brandKits">,
    });
  }

  /*
    The kit's web fonts: loaded on the root, first in the theme's stacks,
    and in place of the backup stack on runs and buttons the brand's own
    emails set inline (lib/brand-kit-web-fonts.ts). Unchanged without them.
  */
  const fontedOps = applyBrandWebFontsToOps({ ops, fonts: kit.fonts, webFonts: kit.webFonts });
  const applied = await createConvexBackend(caller).applyOperations({
    documentId,
    ops: fontedOps,
    context: { authorId: caller.userId, undoOwnerId: caller.sessionId, author: "agent", caller: "mcp", batchId: crypto.randomUUID() },
  });
  if (!applied.isOk) {
    throw new McpToolError(`The draft "${name}" was created but its sections could not be added.`, {
      code: "UPSTREAM_FAILED",
      next: "Open the draft to check it, or call create_brand_draft again.",
    });
  }
  const payload = await caller.convex.query(api.documents.getDocument, { documentId: documentId as Id<"documents"> });
  const doc = emailDocumentSchema.parse(payload?.doc);
  return {
    emailId: canvasId,
    documentId,
    name,
    editorUrl: buildEditorUrl({ origin, documentId }),
    screenshot: await previewDoc({ doc, width: "desktop" }),
  };
}

/*
  ---------------------------------------------------------------------------
  Registration
  ---------------------------------------------------------------------------
*/

export const registerComponentTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "save_brand_component",
    {
      title: "Save a brand component",
      description: `Lift one module out of one of the brand's own emails (an imported past campaign) and keep it on the brand kit as a component, so new drafts can be built from the brand's own modules instead of Flock's stock sections. Pass the draft's documentId and the module's 1 to ${MAX_COMPONENT_SECTIONS} consecutive sectionIds (analyze_campaigns lists the recurring modules with both; get_email_outline has every section id). Sections on the same background are merged into one. Name it for what it is ("Color band: photo pair, two lines, pill") and say when to use it. Returns the component's slots: the text, buttons, links and photos a new draft fills.`,
      inputSchema: z.object({
        brandKitId: z.string().min(1).describe("A brand kit id from list_brands."),
        documentId: z.string().min(1).describe("The imported draft that holds the module."),
        sectionIds: z.array(z.string().min(1)).min(1).max(MAX_COMPONENT_SECTIONS).describe("The module's sections, consecutive and in reading order."),
        name: z.string().min(1).max(80).describe("A short name a designer would recognize."),
        useWhen: z.string().max(240).optional().describe("One sentence on when to reach for it."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ brandKitId, documentId, sectionIds, name, useWhen }) => {
      try {
        const component = await saveComponent({ caller, brandKitId, documentId, sectionIds, name, useWhen });
        const text = `Saved the component. Fill these slots in create_brand_draft:\n${describeComponent(component)}`;
        return {
          content: [{ type: "text", text }],
          structuredContent: { summary: text, componentId: component.componentId, name: component.name, slots: component.slots },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "list_brand_components",
    {
      title: "List a brand's components",
      description:
        "Every component saved on a brand kit (modules lifted from the brand's own emails), with when to use each and its slots: slotId, kind (text, button, link, image), role, the reference's own content and its length. Read it before create_brand_draft and write copy of about the same length as each sample.",
      inputSchema: z.object({ brandKitId: z.string().min(1).describe("A brand kit id from list_brands.") }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ brandKitId }) => {
      try {
        const components = await listComponents(caller, brandKitId);
        const text =
          components.length === 0
            ? "This brand has no components yet. Import its past emails, call analyze_campaigns and save the recurring modules with save_brand_component."
            : `${components.length} component${components.length === 1 ? "" : "s"}:\n${components.map(describeComponent).join("\n")}`;
        return {
          content: [{ type: "text", text }],
          structuredContent: {
            summary: text,
            components: components.map(({ componentId, name, useWhen, slots }) => ({ componentId, name, ...(useWhen === undefined ? {} : { useWhen }), slots })),
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "create_brand_draft",
    {
      title: "Create a draft from brand components",
      description: [
        "Build one new draft for a brand out of its own components (list_brand_components), so it looks like the emails the brand already sends. Use it whenever the brand has components; fall back to a catalog section (templateId and params) only for a module the brand has none for.",
        "Fill every slot of every component: write new copy for this campaign at about the reference's length and in its voice, and give each photo slot a new https photo with alt text that suits the band it sits on. keep is for logos and fixed strips, remove drops a slot. Reuse a component as often as the brand does, with different photos each time.",
        "An image slot that holds lettering or drawn art (a hand-lettered headline, doodles) carries the old words: make new art for this campaign with generate_images, passing the slot's current image (its URL in list_brand_components) as referenceImageUrls and asking for the new words in the same hand on a flat background of the band's color. Check every letter is spelled right, then call match_image_background with the band's color so it sits in the band with no box, and fill the slot with that image.",
        "Pass emailId to put the draft on an email the person already has (the canvas with the imported references, so they sit side by side), or emailName for a new email. Nothing is created if any section is wrong; the error says what to fix. Returns the draft's screenshot and editor link.",
      ].join("\n"),
      inputSchema: z.object({
        brandKitId: z.string().min(1).describe("A brand kit id from list_brands."),
        emailId: z.string().min(1).optional().describe("Add the draft to this email (from list_emails or import_email)."),
        emailName: z.string().min(1).max(80).optional().describe("Name for a new email. Not used with emailId."),
        draftName: z.string().min(1).max(60).describe("The draft's name, e.g. \"New: chili crisp\"."),
        sections: z.array(brandDraftSectionSchema).min(1).max(MAX_BRAND_DRAFT_SECTIONS).describe("The draft's sections in reading order."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ brandKitId, emailId, emailName, draftName, sections }) => {
      try {
        const created = await createBrandDraft({ caller, origin, brandKitId, emailId, emailName, draftName, sections });
        const content: CallToolResult["content"] = [
          { type: "text", text: `Created "${created.name}" on email ${created.emailId}.` },
          ...screenshotBlocks(created),
        ];
        return {
          content,
          structuredContent: { emailId: created.emailId, documentId: created.documentId, name: created.name, editorUrl: created.editorUrl },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
