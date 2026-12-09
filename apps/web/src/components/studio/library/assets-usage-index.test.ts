// @vitest-environment edge-runtime
import { afterEach, describe, expect, it, vi } from "vitest";
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import { convexTest } from "convex-test";
import { api, internal } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";

/*
  The delete-time in-use check is an index lookup (blocks.by_imageSrc), not a
  table scan, so it works at any table size — and it is only trustworthy once
  the imageSrc backfill has finished. These tests run the REAL mutations
  against convex-test's in-memory backend, mirroring assets-management.test.ts
  (including the array-form glob: the documented extglob matches nothing under
  vitest 4).
*/
const modules = import.meta.glob([
  "../../../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

const SESSION_ID = "session-owner-1";
const OTHER_SESSION_ID = "someone-elses-session";

function createBackend() {
  const backend = convexTest(schema, modules);
  registerProsemirrorSync(backend);
  return backend;
}

type Backend = ReturnType<typeof createBackend>;

async function runBackfillToCompletion(t: Backend): Promise<void> {
  vi.useFakeTimers();
  try {
    await t.mutation(internal.migrations.backfillBlockImageSrc, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  } finally {
    vi.useRealTimers();
  }
}

afterEach(() => {
  vi.useRealTimers();
});

async function registerImage(t: Backend): Promise<{ assetId: Id<"assets">; url: string }> {
  const storageId = await t.run(async (ctx) => {
    return await ctx.storage.store(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }));
  });
  return await t.mutation(api.assets.register, {
    sessionId: SESSION_ID,
    storageId,
    kind: "uploaded",
    name: "hero.png",
  });
}

/*
  A draft created through the real createDocument path (so the writer under
  test is production code), then pointed at `url` through the real operations
  path. The sample document contains an image block.
*/
async function createDraftShowingImage(
  t: Backend,
  args: { sessionId: string; draftName: string; url: string },
): Promise<{ documentId: Id<"documents">; imageBlockId: string }> {
  const { documentId } = await t.mutation(api.documents.createDocument, {
    sessionId: args.sessionId,
    name: args.draftName,
    shouldSeedSample: true,
  });
  const imageBlockId = await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("blocks")
      .withIndex("by_documentId", (q) => q.eq("documentId", documentId))
      .collect();
    return rows.find((row) => row.type === "image")!.blockId;
  });
  await setImageSrc(t, { documentId, imageBlockId, authorId: args.sessionId, url: args.url });
  return { documentId, imageBlockId };
}

async function setImageSrc(
  t: Backend,
  args: { documentId: Id<"documents">; imageBlockId: string; authorId: string; url: string },
): Promise<void> {
  const result = await t.mutation(api.documents.applyOperations, {
    documentId: args.documentId,
    ops: [
      { name: "updateBlockProperties", blockId: args.imageBlockId, properties: { src: args.url } },
    ],
    context: { authorId: args.authorId, author: "user", caller: "frontend" },
  });
  expect(result.isOk).toBe(true);
}

describe("asset usage via the imageSrc index", () => {
  it("counts another owner's draft without naming it, and still refuses the delete", async () => {
    const t = createBackend();
    await runBackfillToCompletion(t);
    const { assetId, url } = await registerImage(t);
    await createDraftShowingImage(t, {
      sessionId: OTHER_SESSION_ID,
      draftName: "Their secret campaign",
      url,
    });

    const result = await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId });
    expect(result).toEqual({
      isOk: false,
      reason: "in_use",
      draftNames: [],
      otherDraftCount: 1,
    });
  });

  it("names the caller's own drafts and counts a stranger's alongside them", async () => {
    const t = createBackend();
    await runBackfillToCompletion(t);
    const { assetId, url } = await registerImage(t);
    await createDraftShowingImage(t, { sessionId: SESSION_ID, draftName: "Spring sale", url });
    await createDraftShowingImage(t, { sessionId: OTHER_SESSION_ID, draftName: "Not mine", url });

    const result = await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId });
    expect(result).toEqual({
      isOk: false,
      reason: "in_use",
      draftNames: ["Spring sale"],
      otherDraftCount: 1,
    });
  });

  it("stops reporting the old URL in use once the image block's src changes", async () => {
    const t = createBackend();
    await runBackfillToCompletion(t);
    const { assetId, url } = await registerImage(t);
    const { documentId, imageBlockId } = await createDraftShowingImage(t, {
      sessionId: SESSION_ID,
      draftName: "Spring sale",
      url,
    });
    const refused = await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId });
    expect(refused.isOk).toBe(false);

    await setImageSrc(t, {
      documentId,
      imageBlockId,
      authorId: SESSION_ID,
      url: "https://example.com/other.png",
    });

    expect(await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId })).toEqual({
      isOk: true,
    });
  });

  it("reports the URL in use again when undo restores the image src", async () => {
    const t = createBackend();
    await runBackfillToCompletion(t);
    const { assetId, url } = await registerImage(t);
    const { documentId, imageBlockId } = await createDraftShowingImage(t, {
      sessionId: SESSION_ID,
      draftName: "Spring sale",
      url,
    });
    await setImageSrc(t, {
      documentId,
      imageBlockId,
      authorId: SESSION_ID,
      url: "https://example.com/other.png",
    });
    const undone = await t.mutation(api.history.undo, { documentId, authorId: SESSION_ID });
    expect(undone.isOk).toBe(true);

    const result = await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId });
    expect(result).toMatchObject({ isOk: false, draftNames: ["Spring sale"] });
  });

  it("keeps a forked draft's copy of the image counted", async () => {
    const t = createBackend();
    await runBackfillToCompletion(t);
    const { assetId, url } = await registerImage(t);
    const { documentId, imageBlockId } = await createDraftShowingImage(t, {
      sessionId: SESSION_ID,
      draftName: "Original",
      url,
    });
    await t.mutation(api.documents.duplicateDocument, {
      documentId,
      name: "Copy",
    });
    await setImageSrc(t, {
      documentId,
      imageBlockId,
      authorId: SESSION_ID,
      url: "https://example.com/other.png",
    });

    const result = await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId });
    expect(result).toMatchObject({ isOk: false, draftNames: ["Copy"] });
  });

  it("answers correctly with far more block rows than the old scan bound", async () => {
    const t = createBackend();
    const { assetId, url } = await registerImage(t);
    await createDraftShowingImage(t, { sessionId: SESSION_ID, draftName: "Spring sale", url });
    const unusedStorageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob([new Uint8Array([9])], { type: "image/png" })),
    );
    const unused = await t.mutation(api.assets.register, {
      sessionId: SESSION_ID,
      storageId: unusedStorageId,
      kind: "uploaded",
      name: "unused.png",
    });
    await t.run(async (ctx) => {
      const documentId = (await ctx.db.query("documents").first())!._id;
      for (let index = 0; index < 4200; index += 1) {
        await ctx.db.insert("blocks", {
          documentId,
          blockId: `filler_${index}`,
          type: "divider",
          parentId: null,
          childrenIds: [],
          properties: {},
        });
      }
    });
    await runBackfillToCompletion(t);

    expect(await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId })).toMatchObject({
      isOk: false,
      draftNames: ["Spring sale"],
    });
    expect(
      await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId: unused.assetId }),
    ).toEqual({ isOk: true });
  });
});

describe("imageSrc backfill gates deletes", () => {
  /*
    A row as written before the column existed: image block, no imageSrc.
  */
  async function seedLegacyImageRow(t: Backend, url: string): Promise<void> {
    await t.run(async (ctx) => {
      const nowMs = Date.now();
      const canvasId = await ctx.db.insert("canvases", {
        sessionId: SESSION_ID,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      const documentId = await ctx.db.insert("documents", {
        canvasId,
        sessionId: SESSION_ID,
        name: "Legacy draft",
        orderIndex: 0,
        headVersion: 0,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      await ctx.db.insert("blocks", {
        documentId,
        blockId: "img_legacy",
        type: "image",
        parentId: "sec_a",
        childrenIds: [],
        properties: { src: url, alt: "" },
      });
      for (let index = 0; index < 450; index += 1) {
        await ctx.db.insert("blocks", {
          documentId,
          blockId: `filler_${index}`,
          type: "divider",
          parentId: null,
          childrenIds: [],
          properties: {},
        });
      }
    });
  }

  it("refuses every delete before the backfill has run, even for an unused image", async () => {
    const t = createBackend();
    const { assetId } = await registerImage(t);

    const result = await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId });

    expect(result).toEqual({ isOk: false, reason: "in_use", draftNames: [], otherDraftCount: 0 });
    expect(await t.run(async (ctx) => ctx.db.get(assetId))).not.toBeNull();
  });

  it("finds a legacy row's reference after the multi-batch backfill, and frees unused images", async () => {
    const t = createBackend();
    const { assetId, url } = await registerImage(t);
    await seedLegacyImageRow(t, url);
    const unusedStorageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob([new Uint8Array([7])], { type: "image/png" })),
    );
    const unused = await t.mutation(api.assets.register, {
      sessionId: SESSION_ID,
      storageId: unusedStorageId,
      kind: "uploaded",
      name: "unused.png",
    });

    await runBackfillToCompletion(t);

    expect(await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId })).toMatchObject({
      isOk: false,
      draftNames: ["Legacy draft"],
    });
    expect(
      await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId: unused.assetId }),
    ).toEqual({ isOk: true });
  });

  it("is safe to run twice", async () => {
    const t = createBackend();
    const { assetId, url } = await registerImage(t);
    await seedLegacyImageRow(t, url);

    await runBackfillToCompletion(t);
    await runBackfillToCompletion(t);

    expect(await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId })).toMatchObject({
      isOk: false,
      draftNames: ["Legacy draft"],
    });
  });
});
