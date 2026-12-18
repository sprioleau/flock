import { ConvexError, v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { resolveOwnerId, resolveOwnerIdOrNull } from "./authIdentity";
import {
  ENRICHMENT_TEXT_CAPS,
  MAX_SAVED_SECTIONS_LISTED_PER_SESSION,
  seedSavedSectionName,
  truncateEnrichmentText,
  validateSavedSectionSubtree,
} from "./model/savedSections";

/*
  Saved reusable sections (schema.ts `savedSections`): a session's bookmarked
  section subtrees — save from the section action row, re-insert from the
  Blocks palette's Saved group. Session-scoped exactly like `assets` (the
  demoable-identity model): every canvas/draft of the session reads one list.

  The subtree is stored VERBATIM (original ids, restoreBlocks shape, root
  first). Fresh ids are minted client-side at INSERT time — the
  duplicate-block pattern — so a saved section can be inserted into any
  document any number of times without id collisions, and the stored row
  never needs rewriting.

  OWNERSHIP: `sessionId` is a claim, not a credential. Every read and write
  here is keyed by resolveOwnerId (convex/authIdentity.ts), which prefers the
  caller's verified identity and ignores the argument once one exists.
*/

const savedSectionRowValidator = v.object({
  _id: v.id("savedSections"),
  _creationTime: v.number(),
  sessionId: v.string(),
  name: v.string(),
  blocks: v.array(v.any()),
  blockCount: v.number(),
  useWhen: v.optional(v.string()),
  description: v.optional(v.string()),
  useCount: v.optional(v.number()),
  lastUsedAtMs: v.optional(v.number()),
  brandKitId: v.optional(v.id("brandKits")),
  sourceDocumentId: v.optional(v.id("documents")),
  createdAtMs: v.number(),
  updatedAtMs: v.number(),
});

/*
  Load a row and require that the CALLER owns it (shared by all row ops).
  Takes the claimed session id and resolves it — never trust the argument on
  its own.
*/
async function requireOwnedRow(
  ctx: MutationCtx,
  args: { sessionId: string; savedSectionId: Id<"savedSections"> },
): Promise<Doc<"savedSections">> {
  const ownerId = await resolveOwnerId(ctx, { claimedSessionId: args.sessionId });
  const row = await ctx.db.get(args.savedSectionId);
  if (row === null) {
    throw new ConvexError("That saved section no longer exists.");
  }
  if (row.sessionId !== ownerId) {
    throw new ConvexError("That saved section belongs to a different session.");
  }
  return row;
}

/*
  Save one section subtree into the session's list. The blocks payload is
  validated with the email-sdk Zod schemas + a subtree-closure check BEFORE
  the row is written (the v.any() column's runtime guard — house policy).
*/
export const save = mutation({
  args: {
    sessionId: v.string(),
    /*
      Display name; seeded to "Saved section" when absent/blank.
    */
    name: v.optional(v.string()),
    /*
      The section's flat subtree, root first (restoreBlocks shape).
    */
    blocks: v.array(v.any()),
  },
  returns: v.object({ savedSectionId: v.id("savedSections") }),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerId(ctx, { claimedSessionId: args.sessionId });
    const validation = validateSavedSectionSubtree(args.blocks);
    if (!validation.isValid) {
      throw new ConvexError(validation.message);
    }
    const nowMs = Date.now();
    const savedSectionId = await ctx.db.insert("savedSections", {
      sessionId: ownerId,
      name: seedSavedSectionName(args.name),
      blocks: args.blocks,
      blockCount: args.blocks.length,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
    return { savedSectionId };
  },
});

/*
  The session's saved sections, newest first, bounded (see
  MAX_SAVED_SECTIONS_LISTED_PER_SESSION). Rows carry the full blocks payload
  so insert is one local op — no second fetch at click time.
*/
export const listForSession = query({
  args: { sessionId: v.string() },
  returns: v.array(savedSectionRowValidator),
  handler: async (ctx, args) => {
    /*
      Runs on mount for every visitor, so "nobody is signed in" needs a real
      answer rather than an exception — under strict identity that state is
      normal, not a glitch. An empty library is the truthful one; refusing to
      name an owner from the client-supplied session id is the point.
    */
    const ownerId = await resolveOwnerIdOrNull(ctx, { claimedSessionId: args.sessionId });
    if (ownerId === null) {
      return [];
    }
    return await ctx.db
      .query("savedSections")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", ownerId))
      .order("desc")
      .take(MAX_SAVED_SECTIONS_LISTED_PER_SESSION);
  },
});

/*
  One row by id, session-checked (the enrichment route's read). Null when gone.
*/
export const getForSession = query({
  args: { sessionId: v.string(), savedSectionId: v.id("savedSections") },
  returns: v.union(savedSectionRowValidator, v.null()),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerIdOrNull(ctx, { claimedSessionId: args.sessionId });
    const row = ownerId === null ? null : await ctx.db.get(args.savedSectionId);
    if (row === null || row.sessionId !== ownerId) {
      return null;
    }
    return row;
  },
});

/*
  Rename one saved section (manager modal). Blank names reseed the default.
*/
export const rename = mutation({
  args: { sessionId: v.string(), savedSectionId: v.id("savedSections"), name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireOwnedRow(ctx, args);
    await ctx.db.patch(args.savedSectionId, {
      name: seedSavedSectionName(args.name),
      updatedAtMs: Date.now(),
    });
    return null;
  },
});

/*
  Record one insert (palette group, manager modal, or agent scaffold) —
  `useCount`/`lastUsedAtMs` feed the compose context's TIEBREAKER stat.
  Deliberately does NOT touch updatedAtMs: usage is not an edit.
*/
export const recordUse = mutation({
  args: { sessionId: v.string(), savedSectionId: v.id("savedSections") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await requireOwnedRow(ctx, args);
    await ctx.db.patch(args.savedSectionId, {
      useCount: (row.useCount ?? 0) + 1,
      lastUsedAtMs: Date.now(),
    });
    return null;
  },
});

/*
  Patch the async LLM enrichment (useWhen + description) onto a row — the
  fails-soft tail of a save (/api/saved-sections/enrich). Truncation is the
  storage backstop (ENRICHMENT_TEXT_CAPS); length guidance lives in the
  generation prompt.
*/
export const applyEnrichment = mutation({
  args: {
    sessionId: v.string(),
    savedSectionId: v.id("savedSections"),
    useWhen: v.string(),
    description: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireOwnedRow(ctx, args);
    await ctx.db.patch(args.savedSectionId, {
      useWhen: truncateEnrichmentText({ text: args.useWhen, cap: ENRICHMENT_TEXT_CAPS.useWhen }),
      description: truncateEnrichmentText({
        text: args.description,
        cap: ENRICHMENT_TEXT_CAPS.description,
      }),
      updatedAtMs: Date.now(),
    });
    return null;
  },
});

/*
  Delete one saved section. Only the owning session may remove its rows.
*/
export const remove = mutation({
  args: { sessionId: v.string(), savedSectionId: v.id("savedSections") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerId(ctx, { claimedSessionId: args.sessionId });
    const row = await ctx.db.get(args.savedSectionId);
    if (row === null) {
      return null; /* already gone — deletes are idempotent */
    }
    if (row.sessionId !== ownerId) {
      throw new ConvexError("That saved section belongs to a different session.");
    }
    await ctx.db.delete(args.savedSectionId);
    return null;
  },
});

/*
  ---------------------------------------------------------------------------
  Brand components
  ---------------------------------------------------------------------------

  A brand component is a saved section tied to one of the caller's brand
  kits: a module lifted out of the brand's own past emails, which new drafts
  for that brand are composed from (apps/web/src/lib/brand-components). The
  kit must be the caller's; someone else's kit reads as missing.
*/

export const MAX_BRAND_COMPONENTS_PER_KIT = 40;

async function requireOwnedKit(ctx: MutationCtx, ownerId: string, kitId: Id<"brandKits">) {
  const kit = await ctx.db.get(kitId);
  if (kit === null || kit.sessionId !== ownerId) {
    throw new ConvexError("That brand kit isn't in your list any more.");
  }
  return kit;
}

export const saveBrandComponent = mutation({
  args: {
    sessionId: v.string(),
    kitId: v.id("brandKits"),
    name: v.string(),
    useWhen: v.optional(v.string()),
    blocks: v.array(v.any()),
    sourceDocumentId: v.optional(v.id("documents")),
  },
  returns: v.object({ savedSectionId: v.id("savedSections") }),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerId(ctx, { claimedSessionId: args.sessionId });
    await requireOwnedKit(ctx, ownerId, args.kitId);
    const validation = validateSavedSectionSubtree(args.blocks);
    if (!validation.isValid) {
      throw new ConvexError(validation.message);
    }
    const existing = await ctx.db
      .query("savedSections")
      .withIndex("by_brandKitId", (q) => q.eq("brandKitId", args.kitId))
      .take(MAX_BRAND_COMPONENTS_PER_KIT + 1);
    if (existing.length >= MAX_BRAND_COMPONENTS_PER_KIT) {
      throw new ConvexError(`A brand can keep at most ${MAX_BRAND_COMPONENTS_PER_KIT} components. Remove one first.`);
    }
    const nowMs = Date.now();
    const savedSectionId = await ctx.db.insert("savedSections", {
      sessionId: ownerId,
      name: seedSavedSectionName(args.name),
      blocks: args.blocks,
      blockCount: args.blocks.length,
      brandKitId: args.kitId,
      ...(args.sourceDocumentId === undefined ? {} : { sourceDocumentId: args.sourceDocumentId }),
      ...(args.useWhen === undefined || args.useWhen.trim().length === 0
        ? {}
        : { useWhen: truncateEnrichmentText({ text: args.useWhen, cap: ENRICHMENT_TEXT_CAPS.useWhen }) }),
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
    return { savedSectionId };
  },
});

/*
  The kit's components, oldest first (the order the agent saved them, which
  is usually reading order). Empty for a kit that isn't the caller's.
*/
export const listBrandComponents = query({
  args: { sessionId: v.string(), kitId: v.id("brandKits") },
  returns: v.array(savedSectionRowValidator),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerIdOrNull(ctx, { claimedSessionId: args.sessionId });
    if (ownerId === null) {
      return [];
    }
    const kit = await ctx.db.get(args.kitId);
    if (kit === null || kit.sessionId !== ownerId) {
      return [];
    }
    const rows = await ctx.db
      .query("savedSections")
      .withIndex("by_brandKitId", (q) => q.eq("brandKitId", args.kitId))
      .take(MAX_BRAND_COMPONENTS_PER_KIT);
    return rows.filter((row) => row.sessionId === ownerId);
  },
});
