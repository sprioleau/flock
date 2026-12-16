import "server-only";
import type { FunctionReturnType } from "convex/server";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { toCommentAnchorBlockId, type BlockId } from "@flock/email-sdk";
import { buildCommentAnchorContext } from "@/components/studio/comments/comment-context";
import type { McpCaller } from "./caller";
import { silentProgress, type ToolProgress } from "./progress";
import { McpToolError } from "./errors";
import {
  createProgress,
  decodeCursor,
  errorResult,
  IDEMPOTENCY_KEY_DESCRIPTION,
  idempotencyKeySchema,
  pageRows,
  withIdempotency,
  type RegisterTools,
} from "./tool-kit";
import { loadOwnedDraft } from "./tools";

/*
  Comments: the review threads people leave on a draft. The editor's
  Comments mode pins a thread to a block (or to the draft as a whole); these
  tools let an agent read the open threads, make the change with edit_email
  and close the loop with a short reply and a resolve.

  Convex treats a comment id (like a canvas id) as a capability: anyone
  holding it may read and reply. Here every call is checked against the
  caller's own emails first, and someone else's id reads as "not found".
  The product lets anyone with the canvas link comment; over MCP only the
  owner of the email reaches its comments.

  Authorship. Thread entries carry an authorKind of "user" or "agent". Replies
  from here are written as "agent" entries under the caller's own identity
  with the author name below, so the thread shows they came from Claude. A
  comment opened with add_comment is always a "user" entry (the schema gives
  createComment no kind), so it carries the same name instead. The review
  panel never treats agent entries as part of the reviewer's ask.
*/

const MCP_AUTHOR_NAME = "Claude (via MCP)";
const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;
const MAX_COMMENT_TEXT_CHARS = 2000;
const MAX_LABEL_CHARS = 80;
const SCAN_BATCH_SIZE = 10;
/*
  Where a comment pin sits when the agent places it: the middle of the block
  (or of the draft).
*/
const DEFAULT_ANCHOR_FRACTION = 0.5;

type CanvasComment = FunctionReturnType<typeof api.comments.listCommentsForCanvas>[number];

const commentTextSchema = z.string().min(1).max(MAX_COMMENT_TEXT_CHARS);

const COMMENT_LOOP_NOTE =
  "The intended loop: list_comments, change the email with edit_email, then resolve_comment with a short reply saying what changed.";

/*
  ---------------------------------------------------------------------------
  Ownership
  ---------------------------------------------------------------------------
*/

function notFoundEmail(emailId: string): McpToolError {
  return new McpToolError(`No email with id ${emailId}.`, {
    code: "NOT_FOUND",
    next: "Call list_emails for your email ids.",
  });
}

function notFoundComment(commentId: string): McpToolError {
  return new McpToolError(`No comment with id ${commentId}.`, {
    code: "NOT_FOUND",
    next: "Call list_comments for the comment ids on an email.",
  });
}

async function listOwnedCanvasIds(caller: McpCaller): Promise<string[]> {
  const canvases = await caller.convex.query(api.canvases.listMyCanvases, {});
  return canvases.map((canvas) => canvas.canvasId);
}

/*
  Every comment thread on one of the caller's emails (newest first, open
  first), narrowed to one draft when documentId is given.
*/
export async function loadOwnedComments({
  caller,
  emailId,
  documentId,
}: {
  caller: McpCaller;
  emailId: string | undefined;
  documentId: string | undefined;
}): Promise<{ comments: CanvasComment[]; scope: string }> {
  if ((emailId === undefined) === (documentId === undefined)) {
    throw new McpToolError("Pass either emailId or documentId, not both and not neither.", {
      code: "INVALID_INPUT",
      next: "Pass the email id from list_emails, or a draft id to read one draft's comments.",
    });
  }
  let canvasId: Id<"canvases">;
  let draftFilter: string | null = null;
  let scope: string;
  if (documentId !== undefined) {
    const draft = await loadOwnedDraft(caller, documentId);
    canvasId = draft.canvasId;
    draftFilter = draft.documentId;
    scope = `the draft "${draft.name}"`;
  } else {
    const canvases = await caller.convex.query(api.canvases.listMyCanvases, {});
    const canvas = canvases.find((entry) => entry.canvasId === emailId);
    if (canvas === undefined) {
      throw notFoundEmail(emailId ?? "");
    }
    canvasId = canvas.canvasId;
    scope = `the email "${canvas.title}"`;
  }
  const comments = await caller.convex.query(api.comments.listCommentsForCanvas, { canvasId });
  return {
    comments: draftFilter === null ? comments : comments.filter((comment) => comment.documentId === draftFilter),
    scope,
  };
}

/*
  A comment id carries no owner, so find it among the threads on the
  caller's own emails. A thread on anyone else's email is never seen, which
  makes it read as "not found".
*/
export async function findOwnedComment({
  caller,
  commentId,
  progress = silentProgress,
}: {
  caller: McpCaller;
  commentId: string;
  progress?: ToolProgress;
}): Promise<CanvasComment> {
  await progress.step("comments.reading");
  const canvasIds = await listOwnedCanvasIds(caller);
  for (let start = 0; start < canvasIds.length; start += SCAN_BATCH_SIZE) {
    const batch = canvasIds.slice(start, start + SCAN_BATCH_SIZE);
    const results = await Promise.all(
      batch.map((canvasId) =>
        caller.convex.query(api.comments.listCommentsForCanvas, { canvasId: canvasId as Id<"canvases"> }),
      ),
    );
    for (const comments of results) {
      const found = comments.find((comment) => comment.commentId === commentId);
      if (found !== undefined) {
        return found;
      }
    }
  }
  throw notFoundComment(commentId);
}

/*
  ---------------------------------------------------------------------------
  Reading
  ---------------------------------------------------------------------------
*/

function clip(text: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars - 1).trimEnd()}…` : flat;
}

/*
  A short label for the block a comment points at: its type and the text it
  had when the comment was placed, or "the whole email" for a draft-level
  comment.
*/
export function describeCommentBlock(comment: CanvasComment): string {
  const { blockType, textSnippet } = comment.context;
  if (comment.anchor.blockId === null) {
    return "the whole email";
  }
  const type = blockType ?? "Block";
  return textSnippet === undefined ? type : `${type} "${clip(textSnippet, MAX_LABEL_CHARS)}"`;
}

const threadEntrySchema = z.object({
  author: z.string(),
  isFromAgent: z.boolean(),
  text: z.string(),
  at: z.string(),
});

const commentSchema = z.object({
  commentId: z.string(),
  documentId: z.string(),
  draftName: z.string(),
  status: z.enum(["open", "resolved", "dismissed"]),
  block: z.object({
    blockId: z.string().nullable(),
    label: z.string(),
    path: z.string(),
  }),
  author: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  resolvedAt: z.string().nullable(),
  thread: z.array(threadEntrySchema),
});

export const listCommentsOutputSchema = z.object({
  summary: z.string(),
  totalMatches: z.number().int(),
  nextCursor: z.string().nullable(),
  comments: z.array(commentSchema),
});

type ListedComment = z.infer<typeof commentSchema>;

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

function toListedComment(comment: CanvasComment): ListedComment {
  return {
    commentId: comment.commentId,
    documentId: comment.documentId,
    draftName: comment.context.draftName,
    status: comment.status,
    block: {
      blockId: comment.anchor.blockId,
      label: describeCommentBlock(comment),
      path: comment.context.breadcrumb,
    },
    author: comment.thread[0]?.authorName ?? "Unknown",
    createdAt: toIso(comment.createdAtMs),
    updatedAt: toIso(comment.updatedAtMs),
    resolvedAt: comment.resolvedAtMs === undefined ? null : toIso(comment.resolvedAtMs),
    thread: comment.thread.map((entry) => ({
      author: entry.authorName,
      isFromAgent: entry.authorKind === "agent",
      text: entry.text,
      at: toIso(entry.createdAtMs),
    })),
  };
}

export type CommentStatusFilter = "open" | "resolved" | "all";

export async function listComments({
  caller,
  emailId,
  documentId,
  status,
  limit,
  offset = 0,
}: {
  caller: McpCaller;
  emailId: string | undefined;
  documentId: string | undefined;
  status: CommentStatusFilter;
  limit: number;
  offset?: number;
}): Promise<{ scope: string; comments: ListedComment[]; totalMatches: number; nextCursor: string | null }> {
  const { comments, scope } = await loadOwnedComments({ caller, emailId, documentId });
  /*
    "resolved" covers dismissed threads too: both are closed.
  */
  const matching = comments.filter((comment) =>
    status === "all" ? true : status === "open" ? comment.status === "open" : comment.status !== "open",
  );
  const { page, nextCursor } = pageRows({
    rows: matching,
    offset,
    limit,
    filters: { emailId: emailId ?? null, documentId: documentId ?? null, status },
  });
  return { scope, comments: page.map(toListedComment), totalMatches: matching.length, nextCursor };
}

/*
  ---------------------------------------------------------------------------
  Writing
  ---------------------------------------------------------------------------
*/

function wrapThreadError(error: unknown): never {
  if (error instanceof McpToolError) {
    throw error;
  }
  if (error instanceof Error && error.message.includes("thread is full")) {
    throw new McpToolError("That thread is full (50 entries).", {
      code: "CONFLICT",
      next: "Resolve the thread, or open a new comment with add_comment.",
    });
  }
  throw error;
}

async function appendAgentReply({
  caller,
  comment,
  text,
}: {
  caller: McpCaller;
  comment: CanvasComment;
  text: string;
}): Promise<void> {
  try {
    await caller.convex.mutation(api.comments.addThreadEntry, {
      commentId: comment.commentId,
      authorKind: "agent",
      authorSessionId: caller.sessionId,
      authorName: MCP_AUTHOR_NAME,
      text,
    });
  } catch (error) {
    wrapThreadError(error);
  }
}

export async function replyToComment({
  caller,
  commentId,
  text,
  progress = silentProgress,
}: {
  caller: McpCaller;
  commentId: string;
  text: string;
  progress?: ToolProgress;
}): Promise<{ commentId: string; status: CanvasComment["status"]; entryCount: number }> {
  const comment = await findOwnedComment({ caller, commentId, progress });
  await appendAgentReply({ caller, comment, text });
  return { commentId: comment.commentId, status: comment.status, entryCount: comment.thread.length + 1 };
}

export async function addComment({
  caller,
  documentId,
  blockId,
  text,
}: {
  caller: McpCaller;
  documentId: string;
  blockId: string | undefined;
  text: string;
}): Promise<{ commentId: string; documentId: string; blockLabel: string }> {
  const draft = await loadOwnedDraft(caller, documentId);
  let context: { breadcrumb: string; blockType?: string; textSnippet?: string } = { breadcrumb: "" };
  if (blockId !== undefined) {
    const blockContext = buildCommentAnchorContext({ doc: draft.doc, blockId: blockId as BlockId });
    if (blockContext === null) {
      throw new McpToolError(`This draft has no block ${blockId}.`, {
        code: "NOT_FOUND",
        next: "Call get_email_outline for the draft's block ids, or leave blockId out to comment on the whole email.",
      });
    }
    context = blockContext;
  }
  const commentId = await caller.convex.mutation(api.comments.createComment, {
    documentId: draft.documentId,
    sessionId: caller.sessionId,
    authorName: MCP_AUTHOR_NAME,
    /*
      A block inside a component instance anchors as "<instance>/<child>",
      so the comment survives a detach.
    */
    anchor: {
      blockId: blockId === undefined ? null : toCommentAnchorBlockId({ storedDoc: draft.storedDoc, blockId: blockId as BlockId }),
      x: DEFAULT_ANCHOR_FRACTION,
      y: DEFAULT_ANCHOR_FRACTION,
    },
    context,
    text,
  });
  const blockLabel =
    blockId === undefined
      ? "the whole email"
      : context.textSnippet === undefined
        ? (context.blockType ?? "Block")
        : `${context.blockType ?? "Block"} "${clip(context.textSnippet, MAX_LABEL_CHARS)}"`;
  return { commentId, documentId: draft.documentId, blockLabel };
}

export async function closeComment({
  caller,
  commentId,
  resolution,
  reply,
  progress = silentProgress,
}: {
  caller: McpCaller;
  commentId: string;
  resolution: "resolved" | "dismissed";
  reply: string | undefined;
  progress?: ToolProgress;
}): Promise<{ commentId: string; status: CanvasComment["status"]; wasAlreadyClosed: boolean; hasReply: boolean }> {
  const comment = await findOwnedComment({ caller, commentId, progress });
  /*
    The reply goes first, so a thread that is full fails before anything
    changes.
  */
  if (reply !== undefined) {
    await appendAgentReply({ caller, comment, text: reply });
  }
  const wasAlreadyClosed = comment.status !== "open";
  if (!wasAlreadyClosed) {
    const mutation = resolution === "resolved" ? api.comments.resolveComment : api.comments.dismissComment;
    await caller.convex.mutation(mutation, { commentId: comment.commentId, sessionId: caller.sessionId });
  }
  return {
    commentId: comment.commentId,
    status: wasAlreadyClosed ? comment.status : resolution,
    wasAlreadyClosed,
    hasReply: reply !== undefined,
  };
}

/*
  ---------------------------------------------------------------------------
  Tools
  ---------------------------------------------------------------------------
*/

function formatThread(comment: ListedComment): string {
  const lines = comment.thread.map((entry) => `    ${entry.author}${entry.isFromAgent ? " [agent]" : ""}: ${entry.text}`);
  return [
    `- ${comment.commentId} [${comment.status}] on ${comment.block.label}${comment.block.blockId === null ? "" : ` (block ${comment.block.blockId})`} in "${comment.draftName}" (draft ${comment.documentId})`,
    ...lines,
  ].join("\n");
}

export const registerCommentTools: RegisterTools = ({ server, caller }) => {
  server.registerTool(
    "list_comments",
    {
      title: "List the comments on an email",
      description: `Read the review comments people left on an email or one of its drafts. Each thread has its id, the block it points at (a block id, a short label and where it sits in the layout), who wrote it, the full back-and-forth and its status. Open threads come first, newest first. Pass emailId for every draft in an email, or documentId for one draft. status is open by default; resolved also covers dismissed threads; all returns everything. A block id can be stale if the block was removed since: call get_email_outline to check. ${COMMENT_LOOP_NOTE} When nextCursor is not null there are more: pass it as cursor.`,
      inputSchema: z.object({
        emailId: z.string().min(1).optional().describe("The email id from list_emails. Use this or documentId."),
        documentId: z.string().min(1).optional().describe("A draft id. Use this or emailId."),
        status: z.enum(["open", "resolved", "all"]).optional().describe("Which threads to return. Default open."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIST_LIMIT)
          .optional()
          .describe(`How many threads to return. Default ${DEFAULT_LIST_LIMIT}, at most ${MAX_LIST_LIMIT}.`),
        cursor: z
          .string()
          .max(500)
          .optional()
          .describe("The nextCursor of the previous page, unchanged, with the same filters. Leave out for the first page."),
      }),
      outputSchema: listCommentsOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ emailId, documentId, status, limit, cursor }) => {
      try {
        const effectiveStatus = status ?? "open";
        const offset = decodeCursor({
          tool: "list_comments",
          cursor,
          filters: { emailId: emailId ?? null, documentId: documentId ?? null, status: effectiveStatus },
        });
        const result = await listComments({
          caller,
          emailId,
          documentId,
          status: effectiveStatus,
          limit: limit ?? DEFAULT_LIST_LIMIT,
          offset,
        });
        const noun = effectiveStatus === "all" ? "" : `${effectiveStatus === "open" ? "open" : "closed"} `;
        const summary =
          result.comments.length === 0
            ? `No ${noun}comments on ${result.scope}.`
            : `Showing ${result.comments.length} of ${result.totalMatches} ${noun}comment${result.totalMatches === 1 ? "" : "s"} on ${result.scope}.`;
        return {
          content: [
            {
              type: "text",
              text: [
                summary,
                ...result.comments.map(formatThread),
                result.nextCursor === null ? "That is the end of the list." : `More: pass cursor "${result.nextCursor}" for the next page.`,
              ].join("\n"),
            },
          ],
          structuredContent: {
            summary,
            totalMatches: result.totalMatches,
            nextCursor: result.nextCursor,
            comments: result.comments,
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "reply_to_comment",
    {
      title: "Reply to a comment",
      description: `Add a reply to a comment thread, written under the signed-in person's name and marked as coming from Claude via MCP. It works on open and closed threads and does not change the status. Use it to ask a question or explain a choice; to close the thread use resolve_comment. ${COMMENT_LOOP_NOTE}`,
      inputSchema: z.object({
        commentId: z.string().min(1).describe("The comment id from list_comments."),
        text: commentTextSchema.describe("The reply. Keep it short."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ commentId, text }, ctx) => {
      try {
        const result = await replyToComment({ caller, commentId, text, progress: createProgress(ctx, 1) });
        const summary = `Replied to comment ${result.commentId} (${result.status}). The thread now has ${result.entryCount} entries.`;
        return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...result } };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "add_comment",
    {
      title: "Add a comment to a draft",
      description:
        "Start a new comment thread on a draft, on one block or on the whole email, written under the signed-in person's name as Claude via MCP. Get block ids from get_email_outline. Leave blockId out to comment on the draft as a whole. Pass an idempotencyKey so a retry does not post the comment twice.",
      inputSchema: z.object({
        documentId: z.string().min(1).describe("The draft id."),
        blockId: z.string().min(1).optional().describe("The block to point at, from get_email_outline. Leave out for a whole-email comment."),
        text: commentTextSchema.describe("The comment."),
        idempotencyKey: idempotencyKeySchema.optional().describe(IDEMPOTENCY_KEY_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ documentId, blockId, text, idempotencyKey }) => {
      try {
        return await withIdempotency({
          caller,
          tool: "add_comment",
          key: idempotencyKey,
          run: async () => {
            const result = await addComment({ caller, documentId, blockId, text });
            const summary = `Added a comment on ${result.blockLabel} (comment ${result.commentId}).`;
            return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...result } };
          },
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "resolve_comment",
    {
      title: "Resolve or dismiss a comment",
      description: `Close a comment thread once its feedback is dealt with. Use resolution "resolved" when you made the change and "dismissed" when no change is needed. An optional reply is added to the thread first: say what changed in a sentence. Closing a thread that is already closed only adds the reply. ${COMMENT_LOOP_NOTE}`,
      inputSchema: z.object({
        commentId: z.string().min(1).describe("The comment id from list_comments."),
        resolution: z.enum(["resolved", "dismissed"]).describe("resolved when the change was made, dismissed when none is needed."),
        reply: commentTextSchema.optional().describe("A short closing note, such as what changed. Added before the thread closes."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ commentId, resolution, reply }, ctx) => {
      try {
        const result = await closeComment({ caller, commentId, resolution, reply, progress: createProgress(ctx, 1) });
        const summary = result.wasAlreadyClosed
          ? `Comment ${result.commentId} was already ${result.status}.${result.hasReply ? " Your reply was added." : ""}`
          : `Marked comment ${result.commentId} ${result.status}${result.hasReply ? " with your reply" : ""}.`;
        return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...result } };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
