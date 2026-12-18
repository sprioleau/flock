// @vitest-environment edge-runtime
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "@convex/_generated/api";
import schema from "@convex/schema";
import { parseHtmlEmailImport } from "./html-email-import";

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

describe("HTML import persistence", () => {
  it("creates a reloadable sibling draft with server-authored provenance and normal history", async () => {
    const backend = createBackend();
    const source = await backend.mutation(api.documents.createDocument, {
      sessionId: "import-owner",
    });
    const preview = parseHtmlEmailImport({
      html: '<body><h1>Imported launch</h1><p>Safe copy</p><script>alert("x")</script></body>',
    });

    const created = await backend.mutation(api.documents.createImportedDocument, {
      sessionId: "import-owner",
      canvasId: source.canvasId,
      sourceDocumentId: source.documentId,
      doc: preview.document,
      sanitizedHtml: preview.sanitizedHtml,
      warnings: preview.report.warnings,
      unsupportedFeatures: preview.report.unsupportedFeatures,
    });
    const imported = await backend.query(api.documents.getDocument, {
      documentId: created.documentId,
    });

    expect(imported?.name).toBe("Imported HTML");
    expect(imported?.doc).toEqual(preview.document);
    expect(imported?.htmlImport).not.toHaveProperty("sanitizedHtml");
    const storedSources = await backend.run((ctx) =>
      ctx.db
        .query("htmlImportSources")
        .withIndex("by_documentId", (q) => q.eq("documentId", created.documentId))
        .collect(),
    );
    expect(storedSources).toHaveLength(1);
    expect(storedSources[0]?.sanitizedHtml).toContain("Imported launch");
    expect(storedSources[0]?.sanitizedHtml).not.toContain("script");
    const storedRow = await backend.run((ctx) => ctx.db.get(created.documentId));
    expect(storedRow?.htmlImport).not.toHaveProperty("sanitizedHtml");
    expect(imported?.htmlImport?.sourceChecksum).toMatch(/^[a-f0-9]{64}$/);
    expect(imported?.htmlImport?.sourceDocumentId).toBe(source.documentId);
    expect(imported?.htmlImport?.warnings).toEqual(preview.report.warnings);

    const edit = await backend.mutation(api.documents.applyOperations, {
      documentId: created.documentId,
      ops: [{ name: "updateDocumentSettings", globals: { contentWidth: 640 } }],
      context: { authorId: "import-owner", author: "user", caller: "frontend" },
    });
    expect(edit.isOk).toBe(true);
    expect(
      await backend.mutation(api.history.undo, {
        documentId: created.documentId,
        authorId: "import-owner",
      }),
    ).toMatchObject({ isOk: true });
  });

  it("rejects a source draft from another canvas", async () => {
    const backend = createBackend();
    const first = await backend.mutation(api.documents.createDocument, { sessionId: "owner" });
    const second = await backend.mutation(api.documents.createDocument, { sessionId: "owner" });
    const preview = parseHtmlEmailImport({ html: "<body><p>Safe</p></body>" });

    await expect(
      backend.mutation(api.documents.createImportedDocument, {
        sessionId: "owner",
        canvasId: first.canvasId,
        sourceDocumentId: second.documentId,
        doc: preview.document,
        sanitizedHtml: preview.sanitizedHtml,
        warnings: [],
        unsupportedFeatures: [],
      }),
    ).rejects.toThrow("does not belong");
  });

  it("keeps the persistence boundary within the import resource caps", async () => {
    const backend = createBackend();
    const source = await backend.mutation(api.documents.createDocument, { sessionId: "owner" });
    const preview = parseHtmlEmailImport({ html: "<body><p>Safe</p></body>" });

    await expect(
      backend.mutation(api.documents.createImportedDocument, {
        sessionId: "owner",
        canvasId: source.canvasId,
        sourceDocumentId: source.documentId,
        doc: preview.document,
        sanitizedHtml: "é".repeat(300_000),
        warnings: [],
        unsupportedFeatures: [],
      }),
    ).rejects.toThrow("larger than 512 KB");
  });

  it("rolls back only the imported sibling and leaves the source draft unchanged", async () => {
    const backend = createBackend();
    const source = await backend.mutation(api.documents.createDocument, { sessionId: "owner" });
    const preview = parseHtmlEmailImport({ html: "<body><h1>Imported</h1></body>" });
    const created = await backend.mutation(api.documents.createImportedDocument, {
      sessionId: "owner",
      canvasId: source.canvasId,
      sourceDocumentId: source.documentId,
      doc: preview.document,
      sanitizedHtml: preview.sanitizedHtml,
      warnings: [],
      unsupportedFeatures: [],
    });
    const sourceBefore = await backend.query(api.documents.getDocument, {
      documentId: source.documentId,
    });

    const rolledBack = await backend.mutation(api.documents.rollbackImportedDocument, {
      documentId: created.documentId,
      canvasId: source.canvasId,
      sourceDocumentId: source.documentId,
    });

    expect(rolledBack).toEqual({ isOk: true, status: "rolled_back" });
    expect(await backend.run((ctx) => ctx.db.query("htmlImportSources").collect())).toEqual([]);
    expect(await backend.query(api.documents.getDocument, { documentId: created.documentId })).toBeNull();
    expect(await backend.query(api.documents.getDocument, { documentId: source.documentId })).toEqual(
      sourceBefore,
    );
  });

  it("is idempotent when the imported sibling was already rolled back", async () => {
    const backend = createBackend();
    const source = await backend.mutation(api.documents.createDocument, { sessionId: "owner" });
    const preview = parseHtmlEmailImport({ html: "<body><p>Imported</p></body>" });
    const created = await backend.mutation(api.documents.createImportedDocument, {
      sessionId: "owner",
      canvasId: source.canvasId,
      sourceDocumentId: source.documentId,
      doc: preview.document,
      sanitizedHtml: preview.sanitizedHtml,
      warnings: [],
      unsupportedFeatures: [],
    });
    await backend.mutation(api.documents.rollbackImportedDocument, {
      documentId: created.documentId,
      canvasId: source.canvasId,
      sourceDocumentId: source.documentId,
    });

    await expect(
      backend.mutation(api.documents.rollbackImportedDocument, {
        documentId: created.documentId,
        canvasId: source.canvasId,
        sourceDocumentId: source.documentId,
      }),
    ).resolves.toEqual({ isOk: true, status: "already_rolled_back" });
  });

  it("rejects a rollback with a mismatched source or canvas before deleting anything", async () => {
    const backend = createBackend();
    const source = await backend.mutation(api.documents.createDocument, { sessionId: "owner" });
    const wrongSource = await backend.mutation(api.documents.createDocument, { sessionId: "owner" });
    const otherCanvas = await backend.mutation(api.documents.createDocument, { sessionId: "owner" });
    const preview = parseHtmlEmailImport({ html: "<body><p>Imported</p></body>" });
    const created = await backend.mutation(api.documents.createImportedDocument, {
      sessionId: "owner",
      canvasId: source.canvasId,
      sourceDocumentId: source.documentId,
      doc: preview.document,
      sanitizedHtml: preview.sanitizedHtml,
      warnings: [],
      unsupportedFeatures: [],
    });

    await expect(
      backend.mutation(api.documents.rollbackImportedDocument, {
        documentId: created.documentId,
        canvasId: source.canvasId,
        sourceDocumentId: wrongSource.documentId,
      }),
    ).rejects.toThrow("source draft");
    await expect(
      backend.mutation(api.documents.rollbackImportedDocument, {
        documentId: created.documentId,
        canvasId: otherCanvas.canvasId,
        sourceDocumentId: source.documentId,
      }),
    ).rejects.toThrow("destination canvas");
    expect(await backend.query(api.documents.getDocument, { documentId: created.documentId })).not.toBeNull();
  });

  it("rejects rollback of an ordinary draft and never removes its source", async () => {
    const backend = createBackend();
    const source = await backend.mutation(api.documents.createDocument, { sessionId: "owner" });
    const ordinary = await backend.mutation(api.documents.createDocument, {
      sessionId: "owner",
      canvasId: source.canvasId,
    });

    await expect(
      backend.mutation(api.documents.rollbackImportedDocument, {
        documentId: ordinary.documentId,
        canvasId: source.canvasId,
        sourceDocumentId: source.documentId,
      }),
    ).rejects.toThrow("HTML import");
    expect(await backend.query(api.documents.getDocument, { documentId: ordinary.documentId })).not.toBeNull();
    expect(await backend.query(api.documents.getDocument, { documentId: source.documentId })).not.toBeNull();
  });

  it("moves legacy inline import sources off the draft row and hides them from reads", async () => {
    vi.useFakeTimers();
    const backend = createBackend();
    const source = await backend.mutation(api.documents.createDocument, { sessionId: "owner" });
    const preview = parseHtmlEmailImport({ html: "<body><h1>Legacy import</h1></body>" });
    const created = await backend.mutation(api.documents.createImportedDocument, {
      sessionId: "owner",
      canvasId: source.canvasId,
      sourceDocumentId: source.documentId,
      doc: preview.document,
      sanitizedHtml: preview.sanitizedHtml,
      warnings: [],
      unsupportedFeatures: [],
    });
    /*
      Recreate a row as it was stored before the move: source inline, no
      source row.
    */
    await backend.run(async (ctx) => {
      const row = await ctx.db.get(created.documentId);
      if (row?.htmlImport === undefined) {
        throw new Error("expected an imported draft");
      }
      await ctx.db.patch(created.documentId, {
        htmlImport: { ...row.htmlImport, sanitizedHtml: preview.sanitizedHtml },
      });
      for (const sourceRow of await ctx.db.query("htmlImportSources").collect()) {
        await ctx.db.delete(sourceRow._id);
      }
    });
    const legacyRead = await backend.query(api.documents.getDocument, {
      documentId: created.documentId,
    });
    expect(legacyRead?.htmlImport).not.toHaveProperty("sanitizedHtml");

    await backend.mutation(internal.migrations.moveHtmlImportSources, {});
    await backend.finishAllScheduledFunctions(vi.runAllTimers);

    const movedRow = await backend.run((ctx) => ctx.db.get(created.documentId));
    expect(movedRow?.htmlImport).not.toHaveProperty("sanitizedHtml");
    expect(movedRow?.htmlImport?.sourceDocumentId).toBe(source.documentId);
    const sources = await backend.run((ctx) => ctx.db.query("htmlImportSources").collect());
    expect(sources.map((row) => row.sanitizedHtml)).toEqual([preview.sanitizedHtml]);

    await backend.mutation(internal.migrations.moveHtmlImportSources, {});
    await backend.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await backend.run((ctx) => ctx.db.query("htmlImportSources").collect())).toHaveLength(1);
    vi.useRealTimers();
  });
});
