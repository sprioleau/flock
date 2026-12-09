// @vitest-environment edge-runtime
import { ProsemirrorSync } from "@convex-dev/prosemirror-sync";
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import {
  createSampleDocument,
  createStarterDocument,
  emailDocumentSchema,
  type Block,
  type EmailDocument,
} from "@flock/email-sdk";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, components } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";
import { buildDispatchContext } from "./editor-store";
import { buildEditorSchema } from "./editorSchema";
import { parseHtmlEmailImport } from "./html-email-import";

/*
  The first double-click on a new draft's headline waited about a second on
  production: the editor's snapshot query came back empty, ensureBlockDoc
  created the block's ProseMirror sync doc, and only then did the real text
  arrive. Every path that creates a draft (or adds text blocks to one) now
  creates those sync docs in the same transaction, so the first query already
  has the text. These read the sync docs straight out of the component.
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

const SESSION_ID = "5c2e9a71-0b4d-4f8e-9a13-7d6b2c8e1f40";

async function readDocument(t: Backend, documentId: Id<"documents">): Promise<EmailDocument> {
  const payload = await t.query(api.documents.getDocument, { documentId });
  return emailDocumentSchema.parse(payload!.doc);
}

/*
  Every text block of the document whose sync doc is missing or holds
  anything other than the block's own text.
*/
async function findTextBlocksWithoutSyncDoc(
  t: Backend,
  documentId: Id<"documents">,
): Promise<string[]> {
  const doc = await readDocument(t, documentId);
  const textBlocks = Object.values(doc).filter((block) => block.type === "text");
  expect(textBlocks.length).toBeGreaterThan(0);
  return t.run(async (ctx) => {
    const sync = new ProsemirrorSync(components.prosemirrorSync);
    const editorSchema = buildEditorSchema();
    const missing: string[] = [];
    for (const block of textBlocks) {
      if (block.type !== "text") {
        continue;
      }
      const id = `${documentId}:${block.id}`;
      const latestVersion = await ctx.runQuery(components.prosemirrorSync.lib.latestVersion, {
        id,
      });
      if (latestVersion === null) {
        missing.push(block.id);
        continue;
      }
      const { doc: syncDoc } = await sync.getDoc(ctx, id, editorSchema);
      if (!syncDoc.eq(editorSchema.nodeFromJSON(block.properties.text))) {
        missing.push(block.id);
      }
    }
    return missing;
  });
}

describe("a new draft's text blocks have their editor sync docs from the start", () => {
  it("the starter draft", async () => {
    const t = createBackend();
    const { documentId } = await t.mutation(api.documents.createDocument, {
      sessionId: SESSION_ID,
    });
    expect(await findTextBlocksWithoutSyncDoc(t, documentId)).toEqual([]);
  });

  it("every draft of a new studio canvas", async () => {
    const t = createBackend();
    const { canvasId } = await t.mutation(api.documents.createDocument, {
      sessionId: SESSION_ID,
      shouldSeedFlockStarters: true,
    });
    const drafts = await t.query(api.documents.listDocumentsByCanvas, { canvasId });
    expect(drafts.length).toBeGreaterThan(1);
    for (const draft of drafts) {
      expect(await findTextBlocksWithoutSyncDoc(t, draft._id)).toEqual([]);
    }
  });

  it("the /demo and sample seeds", async () => {
    const t = createBackend();
    for (const seed of [{ isDemo: true }, { shouldSeedSample: true }]) {
      const { documentId } = await t.mutation(api.documents.createDocument, {
        sessionId: SESSION_ID,
        ...seed,
      });
      expect(await findTextBlocksWithoutSyncDoc(t, documentId)).toEqual([]);
    }
  });

  it("a duplicated draft", async () => {
    const t = createBackend();
    const { documentId } = await t.mutation(api.documents.createDocument, {
      sessionId: SESSION_ID,
    });
    const copyId = await t.mutation(api.documents.duplicateDocument, { documentId });
    expect(copyId).not.toBeNull();
    expect(await findTextBlocksWithoutSyncDoc(t, copyId!)).toEqual([]);
  });

  it("an imported HTML email", async () => {
    const t = createBackend();
    const source = await t.mutation(api.documents.createDocument, { sessionId: SESSION_ID });
    const preview = parseHtmlEmailImport({
      html: "<body><h1>Imported launch</h1><p>Safe copy</p></body>",
    });
    const created = await t.mutation(api.documents.createImportedDocument, {
      sessionId: SESSION_ID,
      canvasId: source.canvasId,
      sourceDocumentId: source.documentId,
      doc: preview.document,
      sanitizedHtml: preview.sanitizedHtml,
      warnings: preview.report.warnings,
      unsupportedFeatures: preview.report.unsupportedFeatures,
    });
    expect(await findTextBlocksWithoutSyncDoc(t, created.documentId)).toEqual([]);
  });

  it("a demo-brand canvas", async () => {
    const t = createBackend();
    const { documentIds } = await t.mutation(api.demoBrands.provisionDemoBrandCanvas, {
      sessionId: SESSION_ID,
      demoBrandSlug: "test-brand",
      canvasTitle: "Test brand",
      drafts: [{ name: "One", doc: createSampleDocument() }],
    });
    expect(await findTextBlocksWithoutSyncDoc(t, documentIds[0]!)).toEqual([]);
  });

  /*
    An agent or MCP draft starts blank and is filled by ops, and a section
    inserted on the canvas adds text blocks the same way.
  */
  it("text blocks a section insert adds", async () => {
    const t = createBackend();
    const { documentId } = await t.mutation(api.documents.createDocument, {
      sessionId: SESSION_ID,
      shouldSeedEmpty: true,
    });
    const starter = createStarterDocument();
    const section = Object.values(starter).find(
      (block) =>
        block.type === "section" &&
        collectDescendants(starter, block.id).some((child) => child.type === "text"),
    );
    if (section === undefined || section.type !== "section") {
      throw new Error("The starter email should have a section with text.");
    }
    const result = await t.mutation(api.documents.applyOperations, {
      documentId,
      ops: [
        {
          name: "addSection",
          section: { ...section, parentId: "root" },
          index: 0,
          children: collectDescendants(starter, section.id),
        },
      ],
      context: buildDispatchContext({
        sessionAuthorId: SESSION_ID,
        provenance: { caller: "mcp", author: "agent" },
      }),
    });
    expect(result.isOk).toBe(true);
    expect(await findTextBlocksWithoutSyncDoc(t, documentId)).toEqual([]);
  });

  /*
    The frontend already on production calls ensureBlockDoc every time a text
    block opens. On a block whose sync doc now exists it must stay a no-op.
  */
  it("keeps ensureBlockDoc a harmless no-op for a block that already has one", async () => {
    const t = createBackend();
    const { documentId } = await t.mutation(api.documents.createDocument, {
      sessionId: SESSION_ID,
    });
    const doc = await readDocument(t, documentId);
    const textBlock = Object.values(doc).find((block) => block.type === "text")!;

    await t.mutation(api.prosemirror.ensureBlockDoc, { documentId, blockId: textBlock.id });
    await t.mutation(api.prosemirror.ensureBlockDoc, { documentId, blockId: textBlock.id });

    expect(await findTextBlocksWithoutSyncDoc(t, documentId)).toEqual([]);
  });
});

function collectDescendants(doc: EmailDocument, blockId: string): Block[] {
  const block = doc[blockId];
  if (block === undefined) {
    return [];
  }
  return (block.childrenIds as string[]).flatMap((childId) => {
    const child = doc[childId];
    return child === undefined ? [] : [child, ...collectDescendants(doc, childId)];
  });
}
