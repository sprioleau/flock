import "server-only";
import { renderToHTML } from "@flock/email-sdk";
import { z } from "zod";
import { applyShapeCropsForDelivery } from "@/lib/image-proxy/shape-crops";
import { api } from "@convex/_generated/api";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { McpCaller } from "./caller";
import { silentProgress, type ToolProgress } from "./progress";
import {
  createProgress,
  decodeCursor,
  errorResult,
  IDEMPOTENCY_KEY_DESCRIPTION,
  idempotencyKeySchema,
  pageRows,
  requireConfirmation,
  screenshotBlocks,
  withIdempotency,
  type ConfirmationPreview,
  type RegisterTools,
} from "./tool-kit";
import { McpToolError } from "./errors";
import { buildEditorUrl, loadOwnedDraft, previewDraft, type DraftPreview } from "./tools";

/*
  Your emails: find, rename, copy, delete and export what the caller already
  has in Flock. An "email" is a canvas and a "draft" is a document on it.

  Several of the Convex functions used here (renameDocument,
  duplicateDocument, deleteDocument, listDocumentsByCanvas) do not check who
  the caller is, because in the editor a document id is a capability. An MCP
  tool must not treat it that way, so every id goes through
  assertOwnedCanvas or assertOwnedDraft first, and someone else's id reads
  as "not found".
*/

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;
const MAX_NAME_LENGTH = 80;

export interface LibraryDraft {
  documentId: string;
  name: string;
  updatedAt: string;
  editorUrl: string;
}

export interface LibraryEmail {
  canvasId: string;
  name: string;
  updatedAt: string;
  draftCount: number;
  drafts: LibraryDraft[];
}

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

function cleanName(name: string, what: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new McpToolError(`The ${what} name cannot be blank.`, { code: "INVALID_INPUT", next: "Pass a name with at least one character." });
  }
  return trimmed.slice(0, MAX_NAME_LENGTH);
}

async function listOwnedCanvases(caller: McpCaller) {
  return caller.convex.query(api.canvases.listMyCanvases, {});
}

/*
  The canvas must be one of the caller's own. Returns its listing entry.
*/
export async function assertOwnedCanvas(caller: McpCaller, canvasKey: string) {
  const canvases = await listOwnedCanvases(caller);
  const canvas = canvases.find((entry) => entry.canvasId === canvasKey);
  if (canvas === undefined) {
    throw new McpToolError(`No email with id ${canvasKey}.`, { code: "NOT_FOUND", next: "Call list_emails for your email ids." });
  }
  return canvas;
}

/*
  The draft's canvas must be one of the caller's own. Lighter than
  loadOwnedDraft (which also parses the document), so a draft that no longer
  parses can still be renamed or deleted.
*/
export async function assertOwnedDraft(caller: McpCaller, documentKey: string) {
  const payload = await caller.convex.query(api.documents.getDocumentByKey, { documentKey });
  if (payload === null) {
    throw new McpToolError(`No draft with id ${documentKey}.`, { code: "NOT_FOUND", next: "Call list_emails for your draft ids." });
  }
  const canvases = await listOwnedCanvases(caller);
  if (!canvases.some((canvas) => canvas.canvasId === payload.canvasId)) {
    throw new McpToolError(`No draft with id ${documentKey}.`, { code: "NOT_FOUND", next: "Call list_emails for your draft ids." });
  }
  return { documentId: payload.documentId, canvasId: payload.canvasId, name: payload.name };
}

export async function listEmails({
  caller,
  origin,
  search,
  limit,
  offset = 0,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  search: string | null;
  limit: number;
  offset?: number;
  progress?: ToolProgress;
}): Promise<{ emails: LibraryEmail[]; totalMatches: number; nextCursor: string | null }> {
  await progress.step("library.listing");
  const canvases = await listOwnedCanvases(caller);
  const needle = search?.trim().toLowerCase() ?? "";

  async function loadEmail(canvas: (typeof canvases)[number]): Promise<LibraryEmail> {
    const drafts = await caller.convex.query(api.documents.listDocumentsByCanvas, { canvasId: canvas.canvasId });
    return {
      canvasId: canvas.canvasId,
      name: canvas.title,
      updatedAt: toIso(canvas.updatedAtMs),
      draftCount: drafts.length,
      drafts: drafts.map((draft) => ({
        documentId: draft._id,
        name: draft.name,
        updatedAt: toIso(draft.updatedAtMs),
        editorUrl: buildEditorUrl({ origin, documentId: draft._id }),
      })),
    };
  }

  const filters = { search: search?.trim() ?? null };
  if (needle.length === 0) {
    const { page, nextCursor } = pageRows({ rows: canvases, offset, limit, filters });
    return { emails: await Promise.all(page.map(loadEmail)), totalMatches: canvases.length, nextCursor };
  }
  /*
    A search matches the email's name or any draft's name, so every email's
    drafts are read (at most 200 emails, newest first).
  */
  const all = await Promise.all(canvases.map(loadEmail));
  const matches = all.filter(
    (email) =>
      email.name.toLowerCase().includes(needle) ||
      email.drafts.some((draft) => draft.name.toLowerCase().includes(needle)),
  );
  const { page, nextCursor } = pageRows({ rows: matches, offset, limit, filters });
  return { emails: page, totalMatches: matches.length, nextCursor };
}

export async function renameEmail({
  caller,
  canvasId,
  name,
}: {
  caller: McpCaller;
  canvasId: string;
  name: string;
}): Promise<{ canvasId: string; name: string; previousName: string }> {
  const title = cleanName(name, "email");
  const canvas = await assertOwnedCanvas(caller, canvasId);
  const isRenamed = await caller.convex.mutation(api.canvases.renameCanvas, {
    canvasId: canvas.canvasId,
    title,
  });
  if (!isRenamed) {
    throw new McpToolError("Flock could not rename that email.", { code: "UPSTREAM_FAILED", next: "Call list_emails to check it still exists, then try again." });
  }
  return { canvasId: canvas.canvasId, name: title, previousName: canvas.title };
}

export async function renameDraft({
  caller,
  documentId,
  name,
}: {
  caller: McpCaller;
  documentId: string;
  name: string;
}): Promise<{ documentId: string; name: string; previousName: string }> {
  const cleaned = cleanName(name, "draft");
  const draft = await assertOwnedDraft(caller, documentId);
  const isRenamed = await caller.convex.mutation(api.documents.renameDocument, {
    documentId: draft.documentId,
    name: cleaned,
  });
  if (!isRenamed) {
    throw new McpToolError("Flock could not rename that draft.", { code: "UPSTREAM_FAILED", next: "Call list_emails to check it still exists, then try again." });
  }
  return { documentId: draft.documentId, name: cleaned, previousName: draft.name };
}

export async function duplicateDraft({
  caller,
  origin,
  documentId,
  name,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  documentId: string;
  name: string | null;
  progress?: ToolProgress;
}): Promise<DraftPreview & { sourceDocumentId: string }> {
  const source = await assertOwnedDraft(caller, documentId);
  const cleaned = name === null ? null : cleanName(name, "draft");
  const newDocumentId = await progress.during("library.duplicating", () =>
    caller.convex.mutation(api.documents.duplicateDocument, {
      documentId: source.documentId,
      ...(cleaned === null ? {} : { name: cleaned }),
    }),
  );
  if (newDocumentId === null) {
    throw new McpToolError(`No draft with id ${documentId}.`, { code: "NOT_FOUND", next: "Call list_emails for your draft ids." });
  }
  const preview = await previewDraft({ caller, origin, documentId: newDocumentId, width: "desktop", progress });
  return { ...preview, sourceDocumentId: source.documentId };
}

/*
  What deleting would remove, shown to the person before anything is deleted.
*/
export async function describeDraftDeletion({
  caller,
  documentId,
}: {
  caller: McpCaller;
  documentId: string;
}): Promise<ConfirmationPreview> {
  const draft = await assertOwnedDraft(caller, documentId);
  const canvas = await assertOwnedCanvas(caller, draft.canvasId);
  const siblings = await caller.convex.query(api.documents.listDocumentsByCanvas, { canvasId: draft.canvasId });
  if (siblings.length <= 1) {
    throw new McpToolError(
      `"${draft.name}" is the only draft in its email, and Flock keeps at least one. Delete the whole email with delete_email instead.`,
      { code: "CONFLICT", next: "Call delete_email to remove the whole email instead." },
    );
  }
  return {
    description: `Permanently delete the draft "${draft.name}" and its history from the email "${canvas.title}" (${pluralize(siblings.length, "draft")} now; ${siblings.length - 1} after). This cannot be undone.`,
    details: { documentId: draft.documentId, name: draft.name, emailName: canvas.title, draftCountBefore: siblings.length },
  };
}

export async function describeEmailDeletion({
  caller,
  canvasId,
}: {
  caller: McpCaller;
  canvasId: string;
}): Promise<ConfirmationPreview> {
  const canvas = await assertOwnedCanvas(caller, canvasId);
  const drafts = await caller.convex.query(api.documents.listDocumentsByCanvas, { canvasId: canvas.canvasId });
  return {
    description: `Permanently delete the email "${canvas.title}" with all ${pluralize(drafts.length, "draft")} (${drafts.map((draft) => `"${draft.name}"`).join(", ")}) and their history. This cannot be undone.`,
    details: { canvasId: canvas.canvasId, name: canvas.title, draftCount: drafts.length },
  };
}

export async function deleteDraft({
  caller,
  documentId,
}: {
  caller: McpCaller;
  documentId: string;
}): Promise<{ documentId: string; name: string }> {
  const draft = await assertOwnedDraft(caller, documentId);
  const result = await caller.convex.mutation(api.documents.deleteDocument, { documentId: draft.documentId });
  if (!result.isOk) {
    throw new McpToolError(
      result.reason === "last_draft"
        ? `"${draft.name}" is the only draft in its email, and Flock keeps at least one. Delete the whole email with delete_email instead.`
        : `No draft with id ${documentId}.`,
      result.reason === "last_draft"
        ? { code: "CONFLICT", next: "Call delete_email to remove the whole email instead." }
        : { code: "NOT_FOUND", next: "Call list_emails for your draft ids." },
    );
  }
  return { documentId: draft.documentId, name: draft.name };
}

export async function deleteEmail({
  caller,
  canvasId,
}: {
  caller: McpCaller;
  canvasId: string;
}): Promise<{ canvasId: string; name: string; deletedDraftCount: number; isComplete: boolean }> {
  const canvas = await assertOwnedCanvas(caller, canvasId);
  const result = await caller.convex.mutation(api.canvases.deleteCanvas, { canvasId: canvas.canvasId });
  if (!result.isOk) {
    throw new McpToolError("Flock could not delete that email.", { code: "UPSTREAM_FAILED", next: "Call list_emails to see whether it is still there, then try again." });
  }
  return {
    canvasId: canvas.canvasId,
    name: canvas.title,
    deletedDraftCount: result.deletedDraftCount,
    isComplete: result.isComplete,
  };
}

export async function exportEmailHtml({
  caller,
  origin,
  documentId,
}: {
  caller: McpCaller;
  origin: string;
  documentId: string;
}): Promise<{ documentId: string; name: string; html: string; byteSize: number }> {
  const draft = await loadOwnedDraft(caller, documentId);
  /*
    Exported HTML goes to other email services, so shaped images get their
    automatic crop (lib/image-proxy/shape-crops).
  */
  const html = await renderToHTML(await applyShapeCropsForDelivery({ document: draft.doc, origin }));
  return { documentId: draft.documentId, name: draft.name, html, byteSize: Buffer.byteLength(html, "utf8") };
}

function formatKilobytes(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

const confirmationIdSchema = z
  .string()
  .min(1)
  .max(100)
  .optional()
  .describe("From the confirmation_required result of the first call. Leave out on the first call.");

const libraryDraftSchema = z.object({
  documentId: z.string(),
  name: z.string(),
  updatedAt: z.string(),
  editorUrl: z.string(),
});

export const listEmailsOutputSchema = z.object({
  summary: z.string(),
  totalMatches: z.number().int(),
  nextCursor: z.string().nullable(),
  emails: z.array(
    z.object({
      canvasId: z.string(),
      name: z.string(),
      updatedAt: z.string(),
      draftCount: z.number().int(),
      drafts: z.array(libraryDraftSchema),
    }),
  ),
});

export const registerLibraryTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "list_emails",
    {
      title: "List your emails",
      description:
        "List the signed-in person's existing emails, newest first, each with its drafts: ids, names, last-updated time and an editor link per draft. Use it to find earlier work, then pass a draft id to preview_email, get_email_outline or edit_email. Optionally filter by name (matches the email's or any draft's name). When nextCursor is not null there are more: pass it as cursor to get the next page.",
      inputSchema: z.object({
        search: z.string().max(100).optional().describe("Only emails whose name or a draft's name contains this text."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIST_LIMIT)
          .optional()
          .describe(`How many emails to return. Default ${DEFAULT_LIST_LIMIT}, at most ${MAX_LIST_LIMIT}.`),
        cursor: z
          .string()
          .max(500)
          .optional()
          .describe("The nextCursor of the previous page, unchanged, with the same search. Leave out for the first page."),
      }),
      outputSchema: listEmailsOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ search, limit, cursor }, ctx) => {
      try {
        const offset = decodeCursor({ tool: "list_emails", cursor, filters: { search: search?.trim() ?? null } });
        const result = await listEmails({
          caller,
          origin,
          search: search ?? null,
          limit: limit ?? DEFAULT_LIST_LIMIT,
          offset,
          progress: createProgress(ctx, 1),
        });
        const summary =
          result.emails.length === 0
            ? search === undefined
              ? "You have no emails yet."
              : `No emails match "${search}".`
            : `Showing ${result.emails.length} of ${pluralize(result.totalMatches, "email")}${search === undefined ? "" : ` matching "${search}"`}${offset > 0 ? ` from number ${offset + 1}` : ""}.`;
        const lines = result.emails.map(
          (email) =>
            `${email.name} (email ${email.canvasId}, updated ${email.updatedAt})\n${email.drafts
              .map((draft) => `  - ${draft.name} (draft ${draft.documentId}) ${draft.editorUrl}`)
              .join("\n")}`,
        );
        return {
          content: [
            {
              type: "text",
              text: [
                summary,
                ...lines,
                result.nextCursor === null ? "That is the end of the list." : `More: pass cursor "${result.nextCursor}" for the next page.`,
              ].join("\n"),
            },
          ],
          structuredContent: {
            summary,
            totalMatches: result.totalMatches,
            nextCursor: result.nextCursor,
            emails: result.emails,
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "rename_email",
    {
      title: "Rename an email",
      description: "Rename an email (the canvas that holds its drafts). Get the email id from list_emails.",
      inputSchema: z.object({
        emailId: z.string().min(1).describe("The email id from list_emails or create_email_drafts."),
        name: z.string().min(1).max(MAX_NAME_LENGTH),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ emailId, name }) => {
      try {
        const result = await renameEmail({ caller, canvasId: emailId, name });
        const summary = `Renamed the email "${result.previousName}" to "${result.name}".`;
        return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...result } };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "rename_draft",
    {
      title: "Rename a draft",
      description: "Rename one draft. Get the draft id from list_emails or create_email_drafts.",
      inputSchema: z.object({
        documentId: z.string().min(1).describe("The draft id."),
        name: z.string().min(1).max(MAX_NAME_LENGTH),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ documentId, name }) => {
      try {
        const result = await renameDraft({ caller, documentId, name });
        const summary = `Renamed the draft "${result.previousName}" to "${result.name}".`;
        return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...result } };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "duplicate_draft",
    {
      title: "Duplicate a draft",
      description:
        "Copy a draft inside its email, so you can try a change without losing the original. The copy is named \"<name> (copy)\" unless you give a name. Returns the new draft's id, editor link and a screenshot.",
      inputSchema: z.object({
        documentId: z.string().min(1).describe("The draft to copy."),
        name: z.string().min(1).max(MAX_NAME_LENGTH).optional().describe("Name for the copy."),
        idempotencyKey: idempotencyKeySchema.optional().describe(IDEMPOTENCY_KEY_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ documentId, name, idempotencyKey }, ctx) =>
      withIdempotency({
        caller,
        tool: "duplicate_draft",
        key: idempotencyKey,
        run: async () => {
          try {
            const copy = await duplicateDraft({
              caller,
              origin,
              documentId,
              name: name ?? null,
              progress: createProgress(ctx, 2),
            });
            const summary = `Copied the draft to "${copy.name}" (id ${copy.documentId}).`;
            const content: CallToolResult["content"] = [{ type: "text", text: summary }, ...screenshotBlocks(copy)];
            return {
              content,
              structuredContent: {
                summary,
                documentId: copy.documentId,
                name: copy.name,
                editorUrl: copy.editorUrl,
                sourceDocumentId: copy.sourceDocumentId,
              },
            };
          } catch (error) {
            return errorResult(error);
          }
        },
      }),
  );

  server.registerTool(
    "delete_draft",
    {
      title: "Delete a draft",
      description:
        "Permanently delete one draft and its history. This cannot be undone. An email's last remaining draft cannot be deleted; use delete_email for that. Two steps: the first call deletes nothing and returns confirmation_required with a preview and a confirmationId; show it to the person, then call again with the same arguments and that confirmationId.",
      inputSchema: z.object({
        documentId: z.string().min(1).describe("The draft to delete."),
        confirmationId: confirmationIdSchema,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ documentId, confirmationId }) => {
      try {
        const pending = await requireConfirmation({
          caller,
          tool: "delete_draft",
          args: { documentId },
          confirmationId,
          describe: () => describeDraftDeletion({ caller, documentId }),
        });
        if (pending !== null) {
          return pending;
        }
        const result = await deleteDraft({ caller, documentId });
        const summary = `Deleted the draft "${result.name}".`;
        return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...result } };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "delete_email",
    {
      title: "Delete an email",
      description:
        "Permanently delete an email with all of its drafts and history. This cannot be undone. Two steps: the first call deletes nothing and returns confirmation_required with a preview and a confirmationId; show it to the person, then call again with the same arguments and that confirmationId.",
      inputSchema: z.object({
        emailId: z.string().min(1).describe("The email id from list_emails or create_email_drafts."),
        confirmationId: confirmationIdSchema,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ emailId, confirmationId }) => {
      try {
        const pending = await requireConfirmation({
          caller,
          tool: "delete_email",
          args: { emailId },
          confirmationId,
          describe: () => describeEmailDeletion({ caller, canvasId: emailId }),
        });
        if (pending !== null) {
          return pending;
        }
        const result = await deleteEmail({ caller, canvasId: emailId });
        const summary = result.isComplete
          ? `Deleted the email "${result.name}" and ${pluralize(result.deletedDraftCount, "draft")}.`
          : `Deleting the email "${result.name}" is under way: ${pluralize(result.deletedDraftCount, "draft")} removed so far and Flock is finishing the rest.`;
        return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...result } };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "export_email_html",
    {
      title: "Export a draft as HTML",
      description:
        "The draft's email-ready HTML (inline styles, table layout) as text, to paste into an email service. The whole HTML is returned however large; its size is in the summary.",
      inputSchema: z.object({ documentId: z.string().min(1).describe("The draft id.") }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ documentId }) => {
      try {
        const result = await exportEmailHtml({ caller, origin, documentId });
        const summary = `HTML for "${result.name}": ${result.byteSize} bytes (${formatKilobytes(result.byteSize)}).${
          result.byteSize > 102_400 ? " Gmail clips emails over 102 KB." : ""
        }`;
        return {
          content: [
            { type: "text", text: summary },
            { type: "text", text: result.html },
          ],
          structuredContent: {
            summary,
            documentId: result.documentId,
            name: result.name,
            byteSize: result.byteSize,
            html: result.html,
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
