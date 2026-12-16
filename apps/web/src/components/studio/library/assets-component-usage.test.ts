// @vitest-environment edge-runtime
import { afterEach, describe, expect, it, vi } from "vitest";
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import { convexTest } from "convex-test";
import { getNestingDepth } from "@flock/email-sdk";
import { api, internal } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";

/*
  Component instances keep image addresses inside component data: a
  definition on the root row, an instance's overrides on its section row.
  The asset delete check must count those as in use, and every stored row
  must stay far under Convex's 16-level nesting limit. These run the real
  mutations against convex-test's in-memory backend, like
  assets-usage-index.test.ts.
*/
const modules = import.meta.glob(["../../../../../../convex/**/*.{ts,js}", "!**/*.d.ts", "!**/*.test.ts"]);

const SESSION_ID = "session-owner-1";
const CONTEXT = { authorId: SESSION_ID, author: "user" as const, caller: "frontend" as const };

function createBackend() {
  const backend = convexTest(schema, modules);
  registerProsemirrorSync(backend);
  return backend;
}

type Backend = ReturnType<typeof createBackend>;

afterEach(() => {
  vi.useRealTimers();
});

async function runBackfillToCompletion(t: Backend): Promise<void> {
  vi.useFakeTimers();
  try {
    await t.mutation(internal.migrations.backfillBlockImageSrc, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  } finally {
    vi.useRealTimers();
  }
}

async function registerImage(t: Backend, name: string): Promise<{ assetId: Id<"assets">; url: string }> {
  /*
    Distinct bytes per image: the in-memory backend's storage URLs follow
    the file's content.
  */
  const bytes = new TextEncoder().encode(name);
  const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob([bytes], { type: "image/png" })));
  return await t.mutation(api.assets.register, { sessionId: SESSION_ID, storageId, kind: "uploaded", name });
}

/*
  A sample draft whose image block shows `url`, with the image's section
  made a component: the address then lives only in the root row's
  definition.
*/
async function createComponentDraft(t: Backend, url: string) {
  const { documentId } = await t.mutation(api.documents.createDocument, {
    sessionId: SESSION_ID,
    name: "Spring sale",
    shouldSeedSample: true,
  });
  const { imageBlockId, sectionId } = await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("blocks")
      .withIndex("by_documentId", (q) => q.eq("documentId", documentId))
      .collect();
    const byId = new Map(rows.map((row) => [row.blockId, row]));
    const image = rows.find((row) => row.type === "image")!;
    let current = image;
    while (current.parentId !== "root") current = byId.get(current.parentId!)!;
    return { imageBlockId: image.blockId, sectionId: current.blockId };
  });
  const result = await t.mutation(api.documents.applyOperations, {
    documentId,
    ops: [
      { name: "updateBlockProperties", blockId: imageBlockId, properties: { src: url } },
      { name: "createComponent", sectionId, componentId: "cmp_card", componentName: "Card" },
    ],
    context: CONTEXT,
  });
  expect(result.isOk).toBe(true);
  return { documentId, imageBlockId, sectionId };
}

describe("asset usage inside component data", () => {
  it("refuses to delete an image that only a component definition uses", async () => {
    const t = createBackend();
    await runBackfillToCompletion(t);
    const { assetId, url } = await registerImage(t, "card.png");
    await createComponentDraft(t, url);

    const result = await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId });
    expect(result).toEqual({ isOk: false, reason: "in_use", draftNames: ["Spring sale"], otherDraftCount: 0 });
  });

  it("refuses to delete an image that only an instance override uses, and frees it once the override goes", async () => {
    const t = createBackend();
    await runBackfillToCompletion(t);
    const base = await registerImage(t, "base.png");
    const override = await registerImage(t, "override.png");
    const { documentId, imageBlockId } = await createComponentDraft(t, base.url);
    const placed = await t.mutation(api.documents.applyOperations, {
      documentId,
      ops: [
        {
          name: "placeInstance",
          sectionId: "sec_pl01",
          componentId: "cmp_card",
          index: 0,
          overrides: { [imageBlockId]: { src: override.url } },
        },
      ],
      context: CONTEXT,
    });
    expect(placed.isOk).toBe(true);

    const refused = await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId: override.assetId });
    expect(refused).toMatchObject({ isOk: false, reason: "in_use" });

    const cleared = await t.mutation(api.documents.applyOperations, {
      documentId,
      ops: [{ name: "setInstanceOverride", blockId: "sec_pl01", childId: imageBlockId, properties: { src: null } }],
      context: CONTEXT,
    });
    expect(cleared.isOk).toBe(true);
    expect(await t.mutation(api.assets.remove, { sessionId: SESSION_ID, assetId: override.assetId })).toEqual({ isOk: true });
  });

  it("stores component data far under the nesting limit and reads it back intact", async () => {
    const t = createBackend();
    await runBackfillToCompletion(t);
    const { url } = await registerImage(t, "card.png");
    const { documentId } = await createComponentDraft(t, url);

    const depths = await t.run(async (ctx) => {
      const blocks = await ctx.db
        .query("blocks")
        .withIndex("by_documentId", (q) => q.eq("documentId", documentId))
        .collect();
      const operations = await ctx.db
        .query("operations")
        .withIndex("by_documentId_and_version", (q) => q.eq("documentId", documentId))
        .collect();
      return [...blocks, ...operations].map((row) => getNestingDepth(row));
    });
    expect(Math.max(...depths)).toBeLessThanOrEqual(12);

    const payload = await t.query(api.documents.getDocument, { documentId });
    const root = payload!.doc.root as { properties: { components: Record<string, { name: string }> } };
    expect(root.properties.components.cmp_card!.name).toBe("Card");
  });
});
