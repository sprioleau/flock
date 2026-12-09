import "server-only";
import { emailDocumentSchema, parseBlockId } from "@flock/email-sdk";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { silentProgress, type ToolProgress } from "./progress";
import {
  createProgress,
  decodeCursor,
  errorResult,
  pageRows,
  requireConfirmation,
  screenshotBlocks,
  type ConfirmationPreview,
  type RegisterTools,
} from "./tool-kit";
import { buildEditorUrl, previewDoc, previewDraft } from "./tools";

/*
  Draft history for agents: see what changed, look at an earlier version,
  undo the last change and go back to a version.

  Everything reads and writes through the same Convex functions the editor's
  History panel uses: documents.getOperations (the list),
  documents.getDocumentAtVersion (the preview), history.undo and
  history.rollbackToVersion. History is append-only. Undo and restore never
  delete a version: they apply the stored inverse of each change as a NEW
  version (kind "undo", batch "rollback:<version>"), so a restore adds
  versions on top of the head and can itself be restored away.

  Convex's history functions do not check who is asking (in the editor a
  document id is a capability), so every tool here first proves the caller
  owns the draft's canvas. Someone else's id reads as "not found".
*/

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;

/*
  The label for a version nobody changed: the draft as it was created.
*/
const CREATED_DESCRIPTION = "Draft created";

const confirmationIdSchema = z
  .string()
  .min(1)
  .max(100)
  .optional()
  .describe("From the confirmation_required result of the first call. Leave out on the first call.");

/*
  ---------------------------------------------------------------------------
  Ownership
  ---------------------------------------------------------------------------
*/

interface OwnedHistory {
  documentId: Id<"documents">;
  canvasId: Id<"canvases">;
  name: string;
  headVersion: number;
}

export async function loadOwnedHistory(caller: McpCaller, documentKey: string): Promise<OwnedHistory> {
  const payload = await caller.convex.query(api.documents.getDocumentByKey, { documentKey });
  const canvases = payload === null ? [] : await caller.convex.query(api.canvases.listMyCanvases, {});
  if (payload === null || !canvases.some((canvas) => canvas.canvasId === payload.canvasId)) {
    throw new McpToolError(`No draft with id ${documentKey}.`, {
      code: "NOT_FOUND",
      next: "Call list_emails for your draft ids.",
    });
  }
  return {
    documentId: payload.documentId,
    canvasId: payload.canvasId,
    name: payload.name,
    headVersion: payload.headVersion,
  };
}

/*
  ---------------------------------------------------------------------------
  Reading the log
  ---------------------------------------------------------------------------
*/

interface LogRow {
  version: number;
  op: unknown;
  authorId: string;
  author: string;
  caller: string;
  batchId?: string;
  kind: "edit" | "undo" | "redo";
  undoesVersion?: number;
  redoesVersion?: number;
  isUndone?: boolean;
  createdAtMs: number;
}

/*
  Rows with version > sinceVersion, oldest first, at most limit.
*/
async function readRows({
  caller,
  documentId,
  sinceVersion,
  limit,
}: {
  caller: McpCaller;
  documentId: Id<"documents">;
  sinceVersion: number;
  limit: number;
}): Promise<LogRow[]> {
  const result = await caller.convex.query(api.documents.getOperations, { documentId, sinceVersion, limit });
  return result.operations as LogRow[];
}

const BLOCK_NOUNS: Record<string, string> = {
  root: "document",
  section: "section",
  row: "row",
  column: "column",
  text: "text block",
  button: "button",
  image: "image",
  divider: "divider",
  link: "link",
  code: "code block",
  spacer: "spacer",
};

function nounOf(blockId: unknown): string | null {
  if (typeof blockId !== "string") {
    return null;
  }
  const parsed = parseBlockId(blockId);
  return parsed === null ? null : (BLOCK_NOUNS[parsed.type] ?? null);
}

function withArticle(noun: string): string {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`;
}

/*
  A short plain sentence for one stored op. Mirrors the History panel's
  wording (components/studio/history/op-author.ts) without importing it:
  that module pulls in client-only presence code.
*/
export function describeOp(rawOp: unknown): string {
  const op = (rawOp ?? {}) as { name?: string; blockId?: string; parentId?: string; block?: { type?: string }; properties?: Record<string, unknown> };
  const noun = nounOf(op.blockId);
  const where = noun === null ? "" : ` on ${withArticle(noun)}`;
  switch (op.name) {
    case "updateBlockProperties":
    case "replaceBlockProperties": {
      const keys = Object.keys(op.properties ?? {});
      return keys.length === 0 || keys.length > 3
        ? `Updated styles${where}`
        : `Updated ${keys.join(", ").replace(/, ([^,]*)$/, " and $1")}${where}`;
    }
    case "updateText":
      return `Edited text${where}`;
    case "updateDocumentSettings":
      return "Changed email styles";
    case "applyTheme":
      return "Applied a theme";
    case "addSection":
      return "Added a section";
    case "addBlock": {
      const added = op.block?.type === undefined ? null : (BLOCK_NOUNS[op.block.type] ?? null);
      return added === null ? "Added a block" : `Added ${withArticle(added)}`;
    }
    case "removeBlock":
      return `Removed ${withArticle(noun ?? "block")}`;
    case "moveBlock":
      return `Moved ${withArticle(noun ?? "block")}`;
    case "reorderChildren":
      return "Reordered blocks";
    case "restoreBlocks":
      return "Restored blocks";
    case "placeBlockBeside":
      return "Placed a block beside another";
    case "unplaceBlockBeside":
      return "Took a block out of its column";
    default:
      return "Made an edit";
  }
}

/*
  Who made the change. Claude's MCP edits are stamped caller "mcp"; the
  in-app agent is author "agent". The editor stamps a browser session id
  that is not the account id, so an editor edit cannot be told apart from a
  collaborator's and reads as "editor".
*/
export type VersionAuthor = "you" | "claude_mcp" | "flock_agent" | "editor";

export function labelAuthor({ row, userId }: { row: Pick<LogRow, "author" | "authorId" | "caller">; userId: string }): {
  author: VersionAuthor;
  authorLabel: string;
} {
  if (row.caller === "mcp") {
    return { author: "claude_mcp", authorLabel: "Claude via MCP" };
  }
  if (row.author === "agent") {
    return { author: "flock_agent", authorLabel: "Flock's agent" };
  }
  if (row.authorId === userId) {
    return { author: "you", authorLabel: "you" };
  }
  return { author: "editor", authorLabel: "you or a collaborator in the editor" };
}

function describeRow({ row, targets }: { row: LogRow; targets: Map<number, LogRow> }): string {
  const isRollbackStep = row.batchId?.startsWith("rollback:") === true;
  if (row.kind === "undo") {
    const target = row.undoesVersion === undefined ? undefined : targets.get(row.undoesVersion);
    const inner = target === undefined ? "a change" : target.kind === "edit" ? describeOp(target.op).toLowerCase() : "an earlier undo";
    const undid = `Undid ${row.undoesVersion === undefined ? "a change" : `version ${row.undoesVersion}`} (${inner})`;
    return isRollbackStep ? `${undid} while restoring version ${row.batchId?.slice("rollback:".length)}` : undid;
  }
  if (row.kind === "redo") {
    return "Redid a change";
  }
  return describeOp(row.op);
}

export interface VersionEntry {
  version: number;
  time: string | null;
  author: VersionAuthor;
  authorLabel: string;
  kind: "created" | "edit" | "undo" | "redo";
  description: string;
  isUndone: boolean;
}

export async function listVersions({
  caller,
  documentId,
  limit,
  offset,
  progress = silentProgress,
}: {
  caller: McpCaller;
  documentId: string;
  limit: number;
  offset: number;
  progress?: ToolProgress;
}): Promise<{ name: string; headVersion: number; totalVersions: number; versions: VersionEntry[]; nextCursor: string | null }> {
  const draft = await loadOwnedHistory(caller, documentId);
  /*
    Versions run 0 (as created) to head. Newest first, so a page is the
    window of versions ending offset below the head.
  */
  const totalVersions = draft.headVersion + 1;
  const { page: pageVersions, nextCursor } = pageRows({
    rows: Array.from({ length: totalVersions }, (_, index) => draft.headVersion - index),
    offset,
    limit,
    filters: { documentId: draft.documentId },
  });
  const lowest = Math.max(1, pageVersions.at(-1) ?? 1);
  const highest = pageVersions[0] ?? 0;
  const rows =
    highest >= 1
      ? await progress.during("versions.reading", () =>
          readRows({ caller, documentId: draft.documentId, sinceVersion: lowest - 1, limit: highest - lowest + 1 }),
        )
      : [];
  const byVersion = new Map(rows.map((row) => [row.version, row]));
  /*
    An undo row names the version it reversed; read those rows that fall
    outside the page so the description can say what was undone.
  */
  const missingTargets = [
    ...new Set(rows.flatMap((row) => (row.undoesVersion !== undefined && !byVersion.has(row.undoesVersion) ? [row.undoesVersion] : []))),
  ];
  const extraRows = await Promise.all(
    missingTargets.map((version) => readRows({ caller, documentId: draft.documentId, sinceVersion: version - 1, limit: 1 })),
  );
  const targets = new Map(byVersion);
  for (const row of extraRows.flat()) {
    targets.set(row.version, row);
  }
  const versions: VersionEntry[] = pageVersions.map((version) => {
    const row = byVersion.get(version);
    if (row === undefined) {
      return {
        version,
        time: null,
        author: "you" as const,
        authorLabel: "you",
        kind: "created" as const,
        description: CREATED_DESCRIPTION,
        isUndone: false,
      };
    }
    return {
      version,
      time: new Date(row.createdAtMs).toISOString(),
      ...labelAuthor({ row, userId: caller.userId }),
      kind: row.kind,
      description: describeRow({ row, targets }),
      isUndone: row.isUndone === true,
    };
  });
  return { name: draft.name, headVersion: draft.headVersion, totalVersions, versions, nextCursor };
}

export const listVersionsOutputSchema = z.object({
  summary: z.string(),
  documentId: z.string(),
  name: z.string(),
  headVersion: z.number().int(),
  totalVersions: z.number().int(),
  nextCursor: z.string().nullable(),
  versions: z.array(
    z.object({
      version: z.number().int(),
      time: z.string().nullable(),
      author: z.enum(["you", "claude_mcp", "flock_agent", "editor"]),
      authorLabel: z.string(),
      kind: z.enum(["created", "edit", "undo", "redo"]),
      description: z.string(),
      isUndone: z.boolean(),
    }),
  ),
});

/*
  ---------------------------------------------------------------------------
  Preview, undo and restore
  ---------------------------------------------------------------------------
*/

async function versionTime({ caller, documentId, version }: { caller: McpCaller; documentId: Id<"documents">; version: number }): Promise<string | null> {
  if (version === 0) {
    return null;
  }
  const [row] = await readRows({ caller, documentId, sinceVersion: version - 1, limit: 1 });
  return row === undefined ? null : new Date(row.createdAtMs).toISOString();
}

function assertVersionInRange(draft: OwnedHistory, version: number): void {
  if (version < 0 || version > draft.headVersion) {
    throw new McpToolError(`Version ${version} does not exist. This draft has versions 0 to ${draft.headVersion}.`, {
      code: "INVALID_INPUT",
      next: "Call list_versions for the version numbers.",
    });
  }
}

export async function previewVersion({
  caller,
  documentId,
  version,
  progress = silentProgress,
}: {
  caller: McpCaller;
  documentId: string;
  version: number;
  progress?: ToolProgress;
}) {
  const draft = await loadOwnedHistory(caller, documentId);
  assertVersionInRange(draft, version);
  const snapshot = await caller.convex.query(api.documents.getDocumentAtVersion, { documentId: draft.documentId, version });
  const parsed = emailDocumentSchema.safeParse(snapshot?.doc);
  if (!parsed.success) {
    throw new McpToolError(`Version ${version} could not be read.`, { code: "UPSTREAM_FAILED", next: "Call list_versions and try another version." });
  }
  const screenshot = await progress.during({ step: "versions.rendering", values: { version } }, () =>
    previewDoc({ doc: parsed.data, width: "desktop" }),
  );
  return {
    documentId: draft.documentId,
    name: draft.name,
    version,
    headVersion: draft.headVersion,
    time: await versionTime({ caller, documentId: draft.documentId, version }),
    screenshot,
  };
}

const HISTORY_FAILURES: Record<string, { message: string; code: "NOT_FOUND" | "CONFLICT" | "INVALID_INPUT"; next: string }> = {
  nothing_to_undo: {
    message: "There is nothing left to undo: no changes made through Claude remain on this draft.",
    code: "CONFLICT",
    next: "Call list_versions to see the history, or restore_version to go back to an earlier version.",
  },
  conflict: {
    message: "That change cannot be undone because a newer change depends on it.",
    code: "CONFLICT",
    next: "Call restore_version with an earlier version instead.",
  },
  document_not_found: { message: "This draft no longer exists.", code: "NOT_FOUND", next: "Call list_emails for your draft ids." },
  invalid_version: { message: "That version does not exist.", code: "INVALID_INPUT", next: "Call list_versions for the version numbers." },
  nothing_to_restore: {
    message: "The draft is already at that version.",
    code: "CONFLICT",
    next: "Call list_versions to pick a different version.",
  },
  too_many_operations: {
    message: "There are too many changes since that version to restore in one step.",
    code: "CONFLICT",
    next: "Restore a more recent version first, then go back further.",
  },
};

function historyFailure(reason: string): McpToolError {
  const known = HISTORY_FAILURES[reason];
  return new McpToolError(known?.message ?? `The history change could not be applied (${reason}).`, {
    code: known?.code ?? "CONFLICT",
    next: known?.next ?? "Call list_versions to check the draft's history.",
  });
}

/*
  Undo the most recent change made through Claude (every edit_email batch is
  recorded with the caller's id as author, which is what history.undo looks
  for). Edits typed in the editor belong to the browser session and are not
  reachable from here.
*/
export async function undoEdit({
  caller,
  origin,
  documentId,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  documentId: string;
  progress?: ToolProgress;
}) {
  const draft = await loadOwnedHistory(caller, documentId);
  const result = await progress.during("versions.undoing", () =>
    caller.convex.mutation(api.history.undo, { documentId: draft.documentId, authorId: caller.userId }),
  );
  if (!result.isOk) {
    throw historyFailure(result.reason);
  }
  const [undone] = await readRows({ caller, documentId: draft.documentId, sinceVersion: result.undoneVersion - 1, limit: 1 });
  const preview = await previewDraft({ caller, origin, documentId: draft.documentId, width: "desktop", progress });
  return {
    undoneVersion: result.undoneVersion,
    undoneDescription: undone === undefined ? "a change" : describeOp(undone.op),
    newVersion: result.newVersion,
    headVersion: result.headVersion,
    preview,
  };
}

async function describeRestore({ caller, documentId, version }: { caller: McpCaller; documentId: string; version: number }): Promise<ConfirmationPreview> {
  const preview = await previewVersion({ caller, documentId, version });
  const when = preview.time === null ? "as it was created" : `from ${preview.time}`;
  return {
    description: `Restore "${preview.name}" to version ${version} (${when}). The ${preview.headVersion - version} newer change${preview.headVersion - version === 1 ? "" : "s"} are taken off the draft but kept in its history, so the restore can itself be reversed.`,
    content: [{ type: "image", data: preview.screenshot.base64, mimeType: preview.screenshot.mimeType }],
    details: { documentId: preview.documentId, version, time: preview.time, headVersion: preview.headVersion },
  };
}

export async function restoreVersion({
  caller,
  origin,
  documentId,
  version,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  documentId: string;
  version: number;
  progress?: ToolProgress;
}) {
  const draft = await loadOwnedHistory(caller, documentId);
  assertVersionInRange(draft, version);
  const result = await progress.during({ step: "versions.restoring", values: { version } }, () =>
    caller.convex.mutation(api.history.rollbackToVersion, { documentId: draft.documentId, version, authorId: caller.userId }),
  );
  if (!result.isOk) {
    throw historyFailure(result.reason);
  }
  const preview = await previewDraft({ caller, origin, documentId: draft.documentId, width: "desktop", progress });
  return {
    restoredVersion: result.restoredVersion,
    newVersionCount: result.appliedVersions.length,
    headVersion: result.headVersion,
    preview,
  };
}

/*
  ---------------------------------------------------------------------------
  Registration
  ---------------------------------------------------------------------------
*/

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export const registerVersionTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "list_versions",
    {
      title: "List a draft's versions",
      description:
        "A draft's history, newest first: version number, time, who made the change (you, Claude via MCP, Flock's agent or the editor) and a one-line description. Use it to find the version to pass to preview_version or restore_version. Version 0 is the draft as created. When nextCursor is not null there are older versions: pass it as cursor.",
      inputSchema: z.object({
        documentId: z.string().min(1).describe("The draft id."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIST_LIMIT)
          .optional()
          .describe(`How many versions to return. Default ${DEFAULT_LIST_LIMIT}, at most ${MAX_LIST_LIMIT}.`),
        cursor: z.string().max(500).optional().describe("The nextCursor of the previous page, unchanged. Leave out for the newest versions."),
      }),
      outputSchema: listVersionsOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ documentId, limit, cursor }, ctx) => {
      try {
        const loaded = await loadOwnedHistory(caller, documentId);
        const offset = decodeCursor({ tool: "list_versions", cursor, filters: { documentId: loaded.documentId } });
        const result = await listVersions({
          caller,
          documentId,
          limit: limit ?? DEFAULT_LIST_LIMIT,
          offset,
          progress: createProgress(ctx, 1),
        });
        const summary = `"${result.name}" is at version ${result.headVersion}. Showing ${pluralize(result.versions.length, "version")} of ${result.totalVersions}.`;
        const lines = result.versions.map(
          (entry) => `v${entry.version}${entry.time === null ? "" : ` ${entry.time}`} by ${entry.authorLabel}: ${entry.description}${entry.isUndone ? " (undone)" : ""}`,
        );
        return {
          content: [
            {
              type: "text",
              text: [
                summary,
                ...lines,
                result.nextCursor === null ? "That is the start of the history." : `Older: pass cursor "${result.nextCursor}".`,
              ].join("\n"),
            },
          ],
          structuredContent: { summary, documentId: loaded.documentId, ...result },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "preview_version",
    {
      title: "Preview an earlier version",
      description:
        "A screenshot of the draft as it was at an earlier version (from list_versions). Read-only: the draft itself is not changed.",
      inputSchema: z.object({
        documentId: z.string().min(1).describe("The draft id."),
        version: z.number().int().min(0).describe("The version number from list_versions. 0 is the draft as created."),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ documentId, version }, ctx) => {
      try {
        const result = await previewVersion({ caller, documentId, version, progress: createProgress(ctx, 2) });
        const summary = `"${result.name}" at version ${version}${result.time === null ? " (as created)" : ` (${result.time})`}. The draft is now at version ${result.headVersion}; nothing was changed.`;
        return {
          content: [
            { type: "text", text: `${summary} Open it in Flock: ${buildEditorUrl({ origin, documentId: result.documentId })}` },
            { type: "image", data: result.screenshot.base64, mimeType: result.screenshot.mimeType },
          ],
          structuredContent: {
            summary,
            documentId: result.documentId,
            version,
            headVersion: result.headVersion,
            time: result.time,
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "undo_edit",
    {
      title: "Undo the last edit",
      description:
        "Undo the most recent change Claude made to the draft with edit_email (one change per call; call it again to step further back). Returns a fresh screenshot. Changes typed in the editor are not touched. To go back further in one move use restore_version.",
      inputSchema: z.object({ documentId: z.string().min(1).describe("The draft id.") }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ documentId }, ctx) => {
      try {
        const result = await undoEdit({ caller, origin, documentId, progress: createProgress(ctx, 3) });
        const summary = `Undid version ${result.undoneVersion} (${result.undoneDescription.toLowerCase()}). The draft is now at version ${result.headVersion}.`;
        return {
          content: [{ type: "text", text: summary }, ...screenshotBlocks(result.preview)],
          structuredContent: {
            summary,
            documentId: result.preview.documentId,
            undoneVersion: result.undoneVersion,
            undoneDescription: result.undoneDescription,
            newVersion: result.newVersion,
            headVersion: result.headVersion,
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "restore_version",
    {
      title: "Restore an earlier version",
      description:
        "Put the draft back to how it was at an earlier version. History is kept: the restore is added as new versions on top, so nothing is lost and the restore can itself be reversed by restoring the version you came from. Two steps: the first call changes nothing and returns confirmation_required with a screenshot of that version and its time; show it to the person, then call again with the same arguments and that confirmationId. Returns a fresh screenshot.",
      inputSchema: z.object({
        documentId: z.string().min(1).describe("The draft id."),
        version: z.number().int().min(0).describe("The version to go back to, from list_versions."),
        confirmationId: confirmationIdSchema,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ documentId, version, confirmationId }, ctx) => {
      try {
        const pending = await requireConfirmation({
          caller,
          tool: "restore_version",
          args: { documentId, version },
          confirmationId,
          describe: () => describeRestore({ caller, documentId, version }),
        });
        if (pending !== null) {
          return pending;
        }
        const result = await restoreVersion({ caller, origin, documentId, version, progress: createProgress(ctx, 3) });
        const summary = `Restored the draft to version ${result.restoredVersion}. It is now at version ${result.headVersion}; the earlier history is kept.`;
        return {
          content: [{ type: "text", text: summary }, ...screenshotBlocks(result.preview)],
          structuredContent: {
            summary,
            documentId: result.preview.documentId,
            restoredVersion: result.restoredVersion,
            headVersion: result.headVersion,
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
