import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import {
  classifyDocumentOwner,
  createEmptyCleanupStats,
  DEFAULT_RETENTION_DAYS,
  deleteDocumentCascade,
  deleteFlowCascade,
  EXPIRED_LINK_RETENTION_DAYS,
  isUnclaimedFlowOwner,
  loadAuthUserIndex,
  MAX_ROW_DELETIONS_PER_RUN,
  MAX_STALE_DOCUMENTS_PER_RUN,
  MS_PER_DAY,
  sweepDeadSessionRows,
  type AuthUserIndex,
} from "./model/cleanup";
import { findLiveBlockRow } from "./model/textBlockSync";

/*
  Phase 6.1 — registered internal functions for the unclaimed-session
  cleanup cron (see model/cleanup.ts for the design; crons.ts schedules
  cleanupStaleDocuments daily). Internal-only: never callable from clients.
*/

/*
  Delay before a continuation run when one mutation's budget was not enough.
*/
const CONTINUATION_DELAY_MS = 10_000;

/*
  Hard cap on documents per run, regardless of the arg.
*/
const MAX_DOCUMENTS_ARG = 25;

/*
  Stale rows READ per run while looking for unclaimed ones. Claimed accounts
  are exempt and never leave the stale index, so the scan pages past them
  with a cursor instead of re-reading the same exempt rows every run.
*/
const STALE_SCAN_PAGE_SIZE = 50;

/*
  Bound on ids per deleteOrphanSyncDocs call (each id fans out component work).
*/
const MAX_ORPHAN_IDS_PER_CALL = 50;

const cleanupStatsValidator = v.object({
  deletedDocuments: v.number(),
  deletedFlows: v.number(),
  deletedCanvases: v.number(),
  deletedBlocks: v.number(),
  deletedOperations: v.number(),
  deletedSnapshots: v.number(),
  deletedSyncDocs: v.number(),
  deletedStorageFiles: v.number(),
  deletedBrandKits: v.number(),
  deletedAssets: v.number(),
  deletedSavedSections: v.number(),
  deletedPersonaCopies: v.number(),
  /*
    True when a continuation run was scheduled (more stale data remains).
  */
  hasScheduledContinuation: v.boolean(),
  /*
    Stale documents left alone because their owner has a claimed account.
  */
  exemptedClaimedDocuments: v.number(),
});

/*
  Delete every document (and its full constellation) with no activity for
  `retentionDays` (owner decision 2026-12-08: 7 days after the last edit), UNLESS its owner has a
  claimed account — claimed accounts are exempt from the sweep entirely
  (model/cleanup.ts classifyDocumentOwner carries the reasoning and the two
  gaps). Once a swept session owns nothing at all, its session-keyed library
  goes too (sweepDeadSessionRows).

  Bounded: at most `maxDocuments` documents and MAX_ROW_DELETIONS_PER_RUN row
  deletions per run; when either bound is hit, a continuation is scheduled —
  so one daily cron tick eventually drains any backlog without ever exceeding
  Convex mutation limits. Idempotent and resumable (see deleteDocumentCascade).

  `onlyDocumentId` narrows the run to a single document (still gated on the
  cutoff) — for surgical testing with `retentionDays: 0` without sweeping
  the whole deployment, AND as the continuation of a user-invoked draft delete
  (documents.deleteDocument). That second caller is why a targeted run skips
  both the ownership exemption and the session sweep: the human asked for that
  specific delete, so refusing to finish the cascade because they signed up
  would strand a half-deleted document forever.
*/
export const cleanupStaleDocuments = internalMutation({
  args: {
    /*
      Days without activity before a document is stale. Default 7.
    */
    retentionDays: v.optional(v.number()),
    /*
      Stale documents to process this run. Default 5, max 25.
    */
    maxDocuments: v.optional(v.number()),
    /*
      Restrict the run to this document (testing / targeted deletes).
    */
    onlyDocumentId: v.optional(v.id("documents")),
    /*
      Where the previous run of this sweep stopped in the stale index.
    */
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: cleanupStatsValidator,
  handler: async (ctx, args) => {
    const retentionDays = Math.max(args.retentionDays ?? DEFAULT_RETENTION_DAYS, 0);
    const maxDocuments = Math.min(
      Math.max(Math.floor(args.maxDocuments ?? MAX_STALE_DOCUMENTS_PER_RUN), 1),
      MAX_DOCUMENTS_ARG,
    );
    const cutoffMs = Date.now() - retentionDays * MS_PER_DAY;
    const isTargetedRun = args.onlyDocumentId !== undefined;

    let staleDocuments: Doc<"documents">[];
    let nextCursor: string | null = null;
    let isScanDone = true;
    if (args.onlyDocumentId !== undefined) {
      const document = await ctx.db.get(args.onlyDocumentId);
      staleDocuments = document !== null && document.updatedAtMs < cutoffMs ? [document] : [];
    } else {
      const page = await ctx.db
        .query("documents")
        .withIndex("by_updatedAtMs", (q) => q.lt("updatedAtMs", cutoffMs))
        .paginate({ cursor: args.cursor ?? null, numItems: STALE_SCAN_PAGE_SIZE });
      staleDocuments = page.page;
      nextCursor = page.continueCursor;
      isScanDone = page.isDone;
    }

    const budget = { remaining: MAX_ROW_DELETIONS_PER_RUN };
    const stats = createEmptyCleanupStats();

    /*
      The claimed-account exemption. Read once per run rather than per
      document, and BEFORE anything is deleted: when it cannot be built
      completely the run deletes nothing at all, because a partial exemption
      set does not lose a few stale rows, it loses the work of whichever users
      fell off the end of it.
    */
    let authUsers: AuthUserIndex | null = null;
    if (!isTargetedRun && staleDocuments.length > 0) {
      authUsers = await loadAuthUserIndex(ctx);
      if (authUsers === null) {
        return { ...stats, hasScheduledContinuation: false, exemptedClaimedDocuments: 0 };
      }
    }

    const unclaimedOwnerKeys = new Set<string>();
    let hasIncompleteCascade = false;
    let sweptDocumentCount = 0;
    let exemptedClaimedDocuments = 0;
    for (const document of staleDocuments) {
      if (sweptDocumentCount >= maxDocuments) {
        break;
      }
      if (authUsers !== null) {
        const verdict = await classifyDocumentOwner({ ctx, document, authUsers });
        if (verdict.isClaimed) {
          exemptedClaimedDocuments += 1;
          continue;
        }
        for (const ownerKey of verdict.unclaimedOwnerKeys) {
          unclaimedOwnerKeys.add(ownerKey);
        }
      }
      const { isComplete } = await deleteDocumentCascade({
        ctx,
        document,
        budget,
        stats,
        shouldRecordExpiry: !isTargetedRun,
      });
      if (!isComplete) {
        hasIncompleteCascade = true;
        break;
      }
      sweptDocumentCount += 1;
    }

    /*
      The session-keyed library of every session this run emptied. Ordered
      after the cascades because the liveness gate inside is "owns no canvas
      and no document", which only becomes true once they are gone — and which
      is also what makes this safe after a cascade was cut short: that
      session's document still exists, so its library is left alone.
    */
    if (!isTargetedRun) {
      for (const ownerKey of unclaimedOwnerKeys) {
        await sweepDeadSessionRows({ ctx, ownerKey, cutoffMs, budget, stats });
      }
    }

    /*
      Continue when the budget cut a cascade short, or when a full page of
      stale documents suggests more are waiting behind it.
    */
    //
    /*
      `sweptDocumentCount > 0` is what keeps the exemption from becoming an
      infinite reschedule: the stale scan is ordered by updatedAtMs, so a full
      page of documents that were ALL exempt would be re-read verbatim by the
      continuation, every ten seconds, forever. Making no progress means there
      is nothing to continue — the next daily tick will look again.
    */
    /*
      Run again on the SAME page when this one stopped early (budget or the
      per-run cap), since rows it reached are gone and the rest still wait;
      move to the next page when this one was finished and more remain. A
      page of nothing but exempt rows simply moves on, so the scan can never
      stall on claimed accounts.
    */
    const hasStoppedEarly = hasIncompleteCascade || sweptDocumentCount >= maxDocuments;
    const continuationCursor = hasStoppedEarly ? (args.cursor ?? null) : nextCursor;
    const hasScheduledContinuation = !isTargetedRun
      ? hasStoppedEarly || !isScanDone
      : hasIncompleteCascade;
    if (hasScheduledContinuation) {
      await ctx.scheduler.runAfter(CONTINUATION_DELAY_MS, internal.cleanup.cleanupStaleDocuments, {
        ...args,
        cursor: continuationCursor,
      });
    }

    console.log(
      `cleanup: retentionDays=${retentionDays} deleted ` +
        `${stats.deletedDocuments} documents, ${stats.deletedCanvases} canvases, ` +
        `${stats.deletedBlocks} blocks, ${stats.deletedOperations} operations, ` +
        `${stats.deletedSnapshots} snapshots, ${stats.deletedSyncDocs} sync docs, ` +
        `${stats.deletedStorageFiles} storage files, ` +
        `${stats.deletedBrandKits} brand kits, ${stats.deletedAssets} assets, ` +
        `${stats.deletedSavedSections} saved sections, ` +
        `${stats.deletedPersonaCopies} persona copies; ` +
        `${exemptedClaimedDocuments} exempt (claimed)` +
        (hasScheduledContinuation ? " (continuation scheduled)" : ""),
    );
    return { ...stats, hasScheduledContinuation, exemptedClaimedDocuments };
  },
});

/*
  Delete unclaimed flows with no edits for `retentionDays` (default 7), with
  their nodes, edges and runs, and note each id so an old link can say it
  expired. Only flows whose owner is a known anonymous user are swept; see
  isUnclaimedFlowOwner. Same paging and budget shape as the document sweep.
*/
export const cleanupStaleFlows = internalMutation({
  args: {
    retentionDays: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({ deletedFlows: v.number(), hasScheduledContinuation: v.boolean() }),
  handler: async (ctx, args) => {
    const retentionDays = Math.max(args.retentionDays ?? DEFAULT_RETENTION_DAYS, 0);
    const cutoffMs = Date.now() - retentionDays * MS_PER_DAY;
    const page = await ctx.db
      .query("flows")
      .withIndex("by_updatedAtMs", (q) => q.lt("updatedAtMs", cutoffMs))
      .paginate({ cursor: args.cursor ?? null, numItems: STALE_SCAN_PAGE_SIZE });
    if (page.page.length === 0) {
      return { deletedFlows: 0, hasScheduledContinuation: false };
    }
    const authUsers = await loadAuthUserIndex(ctx);
    if (authUsers === null) {
      return { deletedFlows: 0, hasScheduledContinuation: false };
    }
    const budget = { remaining: MAX_ROW_DELETIONS_PER_RUN };
    const stats = createEmptyCleanupStats();
    const unclaimedOwnerKeys = new Set<string>();
    let hasStoppedEarly = false;
    for (const flow of page.page) {
      if (!isUnclaimedFlowOwner(authUsers, flow.sessionId)) {
        continue;
      }
      const { isComplete } = await deleteFlowCascade({ ctx, flow, budget, stats });
      if (!isComplete) {
        hasStoppedEarly = true;
        break;
      }
      unclaimedOwnerKeys.add(flow.sessionId);
    }
    for (const ownerKey of unclaimedOwnerKeys) {
      await sweepDeadSessionRows({ ctx, ownerKey, cutoffMs, budget, stats });
    }
    const hasScheduledContinuation = hasStoppedEarly || !page.isDone;
    if (hasScheduledContinuation) {
      await ctx.scheduler.runAfter(CONTINUATION_DELAY_MS, internal.cleanup.cleanupStaleFlows, {
        ...args,
        cursor: hasStoppedEarly ? (args.cursor ?? null) : page.continueCursor,
      });
    }
    console.log(`cleanup: retentionDays=${retentionDays} deleted ${stats.deletedFlows} flows`);
    return { deletedFlows: stats.deletedFlows, hasScheduledContinuation };
  },
});

/*
  Forget expired links after EXPIRED_LINK_RETENTION_DAYS; past that an old
  link just reads as not found.
*/
export const purgeExpiredLinks = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const cutoffMs = Date.now() - EXPIRED_LINK_RETENTION_DAYS * MS_PER_DAY;
    const rows = await ctx.db
      .query("expiredLinks")
      .withIndex("by_expiredAtMs", (q) => q.lt("expiredAtMs", cutoffMs))
      .take(MAX_ROW_DELETIONS_PER_RUN);
    for (const row of rows) {
      await ctx.db.delete(row._id);
    }
    if (rows.length === MAX_ROW_DELETIONS_PER_RUN) {
      await ctx.scheduler.runAfter(CONTINUATION_DELAY_MS, internal.cleanup.purgeExpiredLinks, {});
    }
    return rows.length;
  },
});

/*
  ONE-SHOT legacy sweep (NOT part of the cron): delete component sync docs
  left over from before the composite `${documentId}:${blockId}` rekey.

  The prosemirror-sync component exposes NO listing API (its lib.* surface
  is per-id: submitSnapshot/latestVersion/submitSteps/getSnapshot/getSteps/
  deleteSnapshots/deleteSteps/deleteDocument — verified against the
  component source), so orphan ids must be supplied explicitly; enumerate
  them with `npx convex data --component prosemirrorSync snapshots` (known
  orphans on dev: "txt_r7s8", "spike-doc"). Safe by construction: an id that
  resolves to a live block row in a live document is retained, whatever the
  caller passed.
*/
export const deleteOrphanSyncDocs = internalMutation({
  args: { ids: v.array(v.string()) },
  returns: v.object({
    deletedIds: v.array(v.string()),
    retainedIds: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    if (args.ids.length > MAX_ORPHAN_IDS_PER_CALL) {
      throw new Error(
        `deleteOrphanSyncDocs: ${args.ids.length} ids exceeds the per-call maximum of ${MAX_ORPHAN_IDS_PER_CALL}. Split the batch.`,
      );
    }
    const deletedIds: string[] = [];
    const retainedIds: string[] = [];
    for (const id of args.ids) {
      const liveBlockRow = await findLiveBlockRow(ctx, id);
      if (liveBlockRow !== null) {
        retainedIds.push(id);
        continue;
      }
      /*
        Orphaned (bare pre-rekey id, malformed id, or deleted block/document):
        the component's deleteDocument removes its snapshots now and schedules
        bounded step deletion.
      */
      await ctx.runMutation(components.prosemirrorSync.lib.deleteDocument, { id });
      deletedIds.push(id);
    }
    return { deletedIds, retainedIds };
  },
});
