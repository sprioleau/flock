import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { BLOCK_IMAGE_SRC_MIGRATION } from "./model/assets";
import { getBlockImageSrc } from "./model/blockRows";

/*
  One-off data migrations. Run after deploying a schema that adds the column:

    npx convex run migrations:backfillBlockImageSrc

  Each migration is idempotent, paginated, and self-scheduling, so it is safe
  to start twice or to restart after a failure; progress and completion are
  recorded in the migrationState table.
*/

/*
  Rows examined per mutation: well inside Convex's per-transaction read and
  write limits even when every row is an image that needs a patch.
*/
const BACKFILL_BATCH_SIZE = 200;

/*
  Backfill `blocks.imageSrc` for rows written before the column existed.
  New writes already maintain it (model/blockRows.ts), so this only fills
  gaps and never overwrites a correct value: a row is patched only when the
  derived value differs from the stored one. A row changed by a live writer
  mid-run is simply already right.

  Completion flips migrationState "blockImageSrc" to done, which is what
  releases the asset delete check (findAssetUsage refuses every delete until
  then). Restarting after completion re-walks the table and re-marks done.
*/
export const backfillBlockImageSrc = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const isFirstBatch = args.cursor === undefined || args.cursor === null;
    const stateRow = await ctx.db
      .query("migrationState")
      .withIndex("by_name", (q) => q.eq("name", BLOCK_IMAGE_SRC_MIGRATION))
      .unique();
    /*
      A fresh run starts from "not done" so a re-run after completion
      refuses deletes again until it has re-verified the whole table.
    */
    let stateId = stateRow?._id;
    let processedCount = isFirstBatch ? 0 : (stateRow?.processedCount ?? 0);
    if (stateId === undefined) {
      stateId = await ctx.db.insert("migrationState", {
        name: BLOCK_IMAGE_SRC_MIGRATION,
        isDone: false,
        processedCount: 0,
        updatedAtMs: Date.now(),
      });
    }

    const page = await ctx.db
      .query("blocks")
      .paginate({ cursor: args.cursor ?? null, numItems: BACKFILL_BATCH_SIZE });
    for (const row of page.page) {
      const imageSrc = getBlockImageSrc(row);
      if (imageSrc !== row.imageSrc) {
        await ctx.db.patch(row._id, { imageSrc });
      }
    }
    processedCount += page.page.length;

    await ctx.db.patch(stateId, {
      isDone: page.isDone,
      processedCount,
      updatedAtMs: Date.now(),
    });
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.backfillBlockImageSrc, {
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});

/*
  Documents examined per batch when moving imported HTML. A legacy row can
  hold up to 512 KB of source, so the batch stays small enough that a page of
  worst-case rows fits one transaction's read and write limits.
*/
const HTML_IMPORT_MOVE_BATCH_SIZE = 10;

/*
  Move the sanitized source of drafts imported before 2026-12-17 off the
  documents row into htmlImportSources. Idempotent: a row already moved has
  no inline source and is skipped, and a source row is written only when the
  draft has none yet.

    npx convex run migrations:moveHtmlImportSources
*/
export const moveHtmlImportSources = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("documents")
      .paginate({ cursor: args.cursor ?? null, numItems: HTML_IMPORT_MOVE_BATCH_SIZE });
    for (const row of page.page) {
      const htmlImport = row.htmlImport;
      if (htmlImport?.sanitizedHtml === undefined) {
        continue;
      }
      const existingSource = await ctx.db
        .query("htmlImportSources")
        .withIndex("by_documentId", (q) => q.eq("documentId", row._id))
        .first();
      if (existingSource === null) {
        await ctx.db.insert("htmlImportSources", {
          documentId: row._id,
          sanitizedHtml: htmlImport.sanitizedHtml,
          createdAtMs: htmlImport.createdAtMs,
        });
      }
      await ctx.db.patch(row._id, {
        htmlImport: {
          importerVersion: htmlImport.importerVersion,
          ...(htmlImport.sourceDocumentId === undefined
            ? {}
            : { sourceDocumentId: htmlImport.sourceDocumentId }),
          sourceChecksum: htmlImport.sourceChecksum,
          warnings: htmlImport.warnings,
          unsupportedFeatures: htmlImport.unsupportedFeatures,
          createdAtMs: htmlImport.createdAtMs,
        },
      });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.moveHtmlImportSources, {
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});
