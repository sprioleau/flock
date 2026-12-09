// @vitest-environment edge-runtime
import { ProsemirrorSync } from "@convex-dev/prosemirror-sync";
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import {
  applyOperations,
  buildClearContentOperations,
  emailDocumentSchema,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, components } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";
import { buildEditorSchema } from "./editorSchema";
import { buildDispatchContext } from "./editor-store";

/*
  The owner-found bug: edit a heading (which gives it a live ProseMirror
  sync doc), Clear content, reopen the heading, and the editor shows the
  pre-clear words; closing it saves them back. A user's text op skips the
  sync-doc write-back because a session commit's text CAME from the sync doc,
  but a clear's text did not. These drive the real Convex functions and read
  the sync doc itself, which is what the editor loads.
*/
const modules = import.meta.glob([
  "../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

function createBackend() {
  const backend = convexTest(schema, modules);
  registerProsemirrorSync(backend);
  return backend;
}

type Backend = ReturnType<typeof createBackend>;

const SESSION_ID = "8a1f0c3e-2b7d-4e59-a6c4-1d9e7f3b5a20";
const CLEAR_BATCH_ID = "clear-content:sync-doc-test";
const USER_CONTEXT = buildDispatchContext({
  sessionAuthorId: SESSION_ID,
  provenance: { caller: "frontend", author: "user", batchId: CLEAR_BATCH_ID },
});

async function readDocument(t: Backend, documentId: Id<"documents">): Promise<EmailDocument> {
  const payload = await t.query(api.documents.getDocument, { documentId });
  return emailDocumentSchema.parse(payload!.doc);
}

/*
  The text the editor would open with: the sync doc's live content.
*/
async function readSyncDocText(
  t: Backend,
  key: { documentId: Id<"documents">; blockId: string },
): Promise<string> {
  return t.run(async (ctx) => {
    const sync = new ProsemirrorSync(components.prosemirrorSync);
    const { doc } = await sync.getDoc(ctx, `${key.documentId}:${key.blockId}`, buildEditorSchema());
    return doc.textContent;
  });
}

/*
  A document whose first text block has been opened in the editor, plus the
  clear planned against it.
*/
async function seedEditedDocument(t: Backend) {
  const { documentId } = await t.mutation(api.documents.createDocument, {
    sessionId: SESSION_ID,
    shouldSeedSample: true,
  });
  const doc = await readDocument(t, documentId);
  const operations = buildClearContentOperations(doc);
  const textOperation = operations.find(
    (operation): operation is Extract<Operation, { name: "updateText" }> =>
      operation.name === "updateText",
  );
  if (textOperation === undefined) {
    throw new Error("The seeded document has no text to clear.");
  }
  const blockId = textOperation.blockId;
  await t.mutation(api.prosemirror.ensureBlockDoc, { documentId, blockId });
  const originalText = await readSyncDocText(t, { documentId, blockId });
  const clearedDoc = applyOperations(doc, operations);
  if (!clearedDoc.isOk) {
    throw new Error("The clear should apply to the seeded document.");
  }
  const clearedBlock = clearedDoc.doc[blockId];
  const clearedText =
    clearedBlock?.type === "text"
      ? buildEditorSchema().nodeFromJSON(clearedBlock.properties.text).textContent
      : "";
  return { documentId, blockId, operations, originalText, clearedText };
}

describe("text written from outside the editor reaches the editor's sync doc", () => {
  it("replaces an open block's sync doc when a clear asks for it", async () => {
    const t = createBackend();
    const seeded = await seedEditedDocument(t);
    expect(seeded.originalText).not.toBe(seeded.clearedText);

    const result = await t.mutation(api.documents.applyOperations, {
      documentId: seeded.documentId,
      ops: seeded.operations,
      context: USER_CONTEXT,
      shouldForceTextSyncDocs: true,
    });

    expect(result.isOk).toBe(true);
    expect(await readSyncDocText(t, seeded)).toBe(seeded.clearedText);
  });

  it("leaves the sync doc alone for a client that does not send the flag", async () => {
    const t = createBackend();
    const seeded = await seedEditedDocument(t);

    /*
      Exactly what the frontend already on production sends: an editing
      session's own commit, whose text came from the sync doc and must not
      overwrite a collaborator's in-flight keystrokes.
    */
    const result = await t.mutation(api.documents.applyOperations, {
      documentId: seeded.documentId,
      ops: seeded.operations,
      context: USER_CONTEXT,
    });

    expect(result.isOk).toBe(true);
    expect(await readSyncDocText(t, seeded)).toBe(seeded.originalText);
  });

  it("puts the sync doc back when the clear is undone", async () => {
    const t = createBackend();
    const seeded = await seedEditedDocument(t);
    await t.mutation(api.documents.applyOperations, {
      documentId: seeded.documentId,
      ops: seeded.operations,
      context: USER_CONTEXT,
      shouldForceTextSyncDocs: true,
    });

    const reverted = await t.mutation(api.history.revertBatch, {
      documentId: seeded.documentId,
      batchId: CLEAR_BATCH_ID,
      authorId: SESSION_ID,
    });

    expect(reverted.isOk).toBe(true);
    expect(await readSyncDocText(t, seeded)).toBe(seeded.originalText);
  });
});
