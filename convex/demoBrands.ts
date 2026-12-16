import { emailDocumentSchema, encodeStoredDocument } from "@flock/email-sdk";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { resolveOwnerIdOrNull } from "./authIdentity";
import { loadActiveOwnerBrandKitRow } from "./brandKits";
import { recordCanvasOwnerFromCaller } from "./canvases";
import { getEffectiveRevision } from "./model/brandKitAssets";
import { insertBlockRow } from "./model/blockRows";
import { createTextBlockSyncDocs } from "./model/textBlockSync";
import { emailDocumentValidator } from "./schema";

/*
  First-visit demo brands.

  A stranger who lands on Flock is dropped into a canvas that already belongs
  to a recognisable brand (Patagonia, Starbucks and so on), with a few finished
  drafts side by side, instead of the generic starter email. The brand kit
  itself is saved through the ordinary `brandKits.saveBrandKit` path, so the
  brand settings, replace-the-brand and every other feature behave exactly as
  they would for a kit the visitor scanned themselves. This module only adds
  what nothing else can do in one step: create a canvas holding several drafts
  with given content.

  The drafts are built in the browser from static fixtures
  (apps/web/src/lib/demo-brands) and re-validated here, because a public
  mutation cannot trust the browser's copy. The same is already true of
  `documents.createImportedDocument`, which accepts arbitrary content too.
*/

const MAX_DEMO_DRAFTS = 4;
const MAX_NAME_LENGTH = 80;

export const provisionDemoBrandCanvas = mutation({
  args: {
    sessionId: v.string(),
    demoBrandSlug: v.string(),
    canvasTitle: v.string(),
    drafts: v.array(v.object({ name: v.string(), doc: emailDocumentValidator })),
  },
  returns: v.object({
    canvasId: v.id("canvases"),
    documentIds: v.array(v.id("documents")),
  }),
  handler: async (ctx, args) => {
    if (args.drafts.length === 0 || args.drafts.length > MAX_DEMO_DRAFTS) {
      throw new Error(`A demo canvas holds between 1 and ${MAX_DEMO_DRAFTS} drafts.`);
    }
    const parsedDrafts = args.drafts.map((draft) => {
      const parsed = emailDocumentSchema.safeParse(draft.doc);
      if (!parsed.success) {
        throw new Error(`The demo draft "${draft.name}" is not a valid email document.`);
      }
      return { name: draft.name.slice(0, MAX_NAME_LENGTH), doc: parsed.data };
    });

    const now = Date.now();
    const canvasId = await ctx.db.insert("canvases", {
      sessionId: args.sessionId,
      title: args.canvasTitle.slice(0, MAX_NAME_LENGTH),
      demoBrandSlug: args.demoBrandSlug.slice(0, MAX_NAME_LENGTH),
      createdAtMs: now,
      updatedAtMs: now,
    });
    /*
      Listing only, exactly as createDocument does: the canvas shows up on the
      visitor's dashboard and survives claiming the account.
    */
    await recordCanvasOwnerFromCaller(ctx, { canvasId, claimedSessionId: args.sessionId });

    const documentIds = [];
    for (const [orderIndex, draft] of parsedDrafts.entries()) {
      const documentId = await ctx.db.insert("documents", {
        canvasId,
        sessionId: args.sessionId,
        name: draft.name,
        orderIndex,
        headVersion: 0,
        createdAtMs: now,
        updatedAtMs: now,
      });
      for (const block of Object.values(draft.doc)) {
        await insertBlockRow(ctx, {
          documentId,
          blockId: block.id,
          type: block.type,
          parentId: block.parentId,
          childrenIds: block.childrenIds as string[],
          properties: block.properties as Record<string, unknown>,
        });
      }
      await ctx.db.insert("snapshots", {
        documentId,
        version: 0,
        doc: encodeStoredDocument(draft.doc) as Record<string, unknown>,
        createdAtMs: now,
      });
      await createTextBlockSyncDocs({
        ctx,
        documentId: documentId,
        blocks: Object.values(draft.doc).map((block) => ({
          blockId: block.id,
          type: block.type,
          properties: block.properties as Record<string, unknown>,
        })),
      });
      documentIds.push(documentId);
    }

    /*
      Bind the visitor's brand kit (saved just before this call) to the
      canvas AND record on every draft that it already wears that kit's first
      theme. Without the per-draft pointer the brand panel treats each draft
      as "never applied" and grows an "Updated brand available" pill on all of
      them, which on a first visit reads as something being wrong.
    */
    const ownerId = await resolveOwnerIdOrNull(ctx, { claimedSessionId: args.sessionId });
    const kitRow =
      ownerId === null
        ? null
        : await loadActiveOwnerBrandKitRow(ctx, ownerId);
    const firstVariation = kitRow?.variations.find((variation) => variation.deletedAtMs === undefined);
    if (kitRow !== null && firstVariation !== undefined) {
      const revision = getEffectiveRevision(kitRow);
      await ctx.db.patch(canvasId, { brandKitId: kitRow._id, brandKitBoundRevision: revision });
      for (const documentId of documentIds) {
        await ctx.db.patch(documentId, {
          brand: {
            kitId: kitRow._id,
            revision,
            variationId: firstVariation.id,
            baselineGlobals: firstVariation.globals as Record<string, unknown>,
          },
        });
      }
    }
    return { canvasId, documentIds };
  },
});

/*
  Which demo brand, if any, a canvas showcases. Null for every ordinary
  canvas, which is how the studio knows not to offer the brand switcher.
*/
export const getCanvasDemoBrand = query({
  args: { canvasId: v.id("canvases") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const canvas = await ctx.db.get(args.canvasId);
    return canvas?.demoBrandSlug ?? null;
  },
});
