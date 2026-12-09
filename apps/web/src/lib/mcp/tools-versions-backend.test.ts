// @vitest-environment edge-runtime
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import schema from "@convex/schema";

/*
  The history functions the version tools call, run through the real Convex
  code with convex-test, with edits written exactly the way edit_email writes
  them (see editDraft in tools.ts): authorId is the caller's user id,
  undoOwnerId the same id as the session, author "agent", caller "mcp".
*/

const modules = import.meta.glob([
  "../../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

const USER_ID = "user-mcp-1";

const MCP_CONTEXT = {
  authorId: USER_ID,
  undoOwnerId: USER_ID,
  author: "agent" as const,
  caller: "mcp" as const,
  batchId: "batch-1",
};

async function createDraft() {
  const t = convexTest(schema, modules);
  registerProsemirrorSync(t);
  const { documentId } = await t.mutation(api.documents.createDocument, {
    sessionId: USER_ID,
    name: "Test draft",
    shouldSeedSample: true,
  });
  const imageBlockId = await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("blocks")
      .withIndex("by_documentId", (q) => q.eq("documentId", documentId))
      .collect();
    return rows.find((row) => row.type === "image")!.blockId;
  });
  return { t, documentId, imageBlockId };
}

type Draft = Awaited<ReturnType<typeof createDraft>>;

async function setSrc({ t, documentId, imageBlockId: blockId }: Draft, src: string) {
  const result = await t.mutation(api.documents.applyOperations, {
    documentId,
    ops: [{ name: "updateBlockProperties", blockId, properties: { src } }],
    context: MCP_CONTEXT,
  });
  expect(result.isOk).toBe(true);
}

async function readSrc({ t, documentId, imageBlockId: blockId }: Draft) {
  const payload = await t.query(api.documents.getDocument, { documentId });
  return ((payload?.doc as Record<string, { properties: { src?: string } }>)[blockId]?.properties).src;
}

describe("undoing an MCP edit", () => {
  it("reverts the latest edit_email change for the caller and keeps the log append-only", async () => {
    const draft = await createDraft();
    const { t, documentId } = draft;
    const original = await readSrc(draft);
    await setSrc(draft, "https://x.test/one.png");
    await setSrc(draft, "https://x.test/two.png");

    const undone = await t.mutation(api.history.undo, { documentId, authorId: USER_ID });
    expect(undone).toMatchObject({ isOk: true, undoneVersion: 2, newVersion: 3, headVersion: 3 });
    expect(await readSrc(draft)).toBe("https://x.test/one.png");

    const again = await t.mutation(api.history.undo, { documentId, authorId: USER_ID });
    expect(again).toMatchObject({ isOk: true, undoneVersion: 1 });
    expect(await readSrc(draft)).toBe(original);

    const nothing = await t.mutation(api.history.undo, { documentId, authorId: USER_ID });
    expect(nothing).toMatchObject({ isOk: false, reason: "nothing_to_undo" });
  });

  it("does not undo another author's edits", async () => {
    const draft = await createDraft();
    const { t, documentId } = draft;
    await setSrc(draft, "https://x.test/one.png");
    const result = await t.mutation(api.history.undo, { documentId, authorId: "someone-else" });
    expect(result).toMatchObject({ isOk: false, reason: "nothing_to_undo" });
    expect(await readSrc(draft)).toBe("https://x.test/one.png");
  });
});

describe("restoring a version", () => {
  it("adds new versions on top of the head instead of deleting history, and lands on the old state", async () => {
    const draft = await createDraft();
    const { t, documentId, imageBlockId } = draft;
    await setSrc(draft, "https://x.test/one.png");
    await setSrc(draft, "https://x.test/two.png");

    const restored = await t.mutation(api.history.rollbackToVersion, { documentId, version: 1, authorId: USER_ID });
    expect(restored).toMatchObject({ isOk: true, restoredVersion: 1, headVersion: 3 });
    expect(await readSrc(draft)).toBe("https://x.test/one.png");

    /*
      Every earlier version is still readable and the log only grew.
    */
    const atTwo = await t.query(api.documents.getDocumentAtVersion, { documentId, version: 2 });
    expect(((atTwo?.doc as Record<string, { properties: { src?: string } }>)[imageBlockId]?.properties).src).toBe("https://x.test/two.png");
    const log = await t.query(api.documents.getOperations, { documentId });
    expect(log.operations.map((row) => row.version)).toEqual([1, 2, 3]);
    expect(log.operations[2]).toMatchObject({ kind: "undo", batchId: "rollback:1" });
  });
});
