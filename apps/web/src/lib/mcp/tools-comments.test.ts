import { describe, expect, it, vi } from "vitest";
import type { McpCaller } from "./caller";

vi.mock("server-only", () => ({}));
vi.mock("@convex/_generated/api", () => {
  const ref = (name: string) => ({ name });
  return {
    api: {
      canvases: { listMyCanvases: ref("canvases:listMyCanvases") },
      comments: {
        listCommentsForCanvas: ref("comments:listCommentsForCanvas"),
        createComment: ref("comments:createComment"),
        addThreadEntry: ref("comments:addThreadEntry"),
        resolveComment: ref("comments:resolveComment"),
        dismissComment: ref("comments:dismissComment"),
      },
    },
  };
});
vi.mock("@/components/studio/comments/comment-context", () => ({
  buildCommentAnchorContext: ({ blockId }: { blockId: string }) =>
    blockId === "button_1" ? { breadcrumb: "Section › Button", blockType: "Button", textSnippet: "Shop now" } : null,
}));
const loadOwnedDraft = vi.fn();
vi.mock("./tools", () => ({ loadOwnedDraft: (...args: unknown[]) => loadOwnedDraft(...args) }));

const { addComment, closeComment, listComments, replyToComment } = await import("./tools-comments");

interface FakeComment {
  commentId: string;
  canvasId: string;
  documentId: string;
  anchor: { blockId: string | null; x: number; y: number };
  context: { draftName: string; breadcrumb: string; blockType?: string; textSnippet?: string };
  thread: Array<{ authorKind: "user" | "agent"; authorName: string; text: string; createdAtMs: number }>;
  status: "open" | "resolved" | "dismissed";
  resolvedAtMs?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

function makeComment(overrides: Partial<FakeComment> & Pick<FakeComment, "commentId" | "canvasId">): FakeComment {
  return {
    documentId: "d1",
    anchor: { blockId: "button_1", x: 0.5, y: 0.5 },
    context: { draftName: "Bold", breadcrumb: "Section › Button", blockType: "Button", textSnippet: "Shop now" },
    thread: [{ authorKind: "user", authorName: "Sam", text: `Comment ${overrides.commentId}`, createdAtMs: 1000 }],
    status: "open",
    createdAtMs: 1000,
    updatedAtMs: 1000,
    ...overrides,
  };
}

function createCaller(commentsByCanvas: Record<string, FakeComment[]>) {
  const mutations: Array<{ name: string; args: Record<string, unknown> }> = [];
  const convex = {
    query: vi.fn(async (ref: { name: string }, args: Record<string, string>) => {
      if (ref.name.endsWith("listMyCanvases")) return [{ canvasId: "c_mine", title: "Spring" }, { canvasId: "c_mine2", title: "Winter" }];
      if (ref.name.endsWith("listCommentsForCanvas")) return commentsByCanvas[args.canvasId] ?? [];
      throw new Error(`unexpected query ${ref.name}`);
    }),
    mutation: vi.fn(async (ref: { name: string }, args: Record<string, unknown>) => {
      const name = ref.name.split(":").at(-1) ?? ref.name;
      mutations.push({ name, args });
      return name === "createComment" ? "comment_new" : null;
    }),
  };
  return { caller: { convex, sessionId: "user_1" } as unknown as McpCaller, mutations };
}

const data = {
  c_mine: [
    makeComment({ commentId: "k_open", canvasId: "c_mine" }),
    makeComment({ commentId: "k_page2", canvasId: "c_mine",  documentId: "d2", anchor: { blockId: null, x: 0.5, y: 0.5 }, context: { draftName: "Quiet", breadcrumb: "" } }),
    makeComment({ commentId: "k_done", canvasId: "c_mine",  status: "resolved", resolvedAtMs: 2000 }),
  ],
  /* A canvas the caller does not own: never returned by listMyCanvases. */
  c_theirs: [makeComment({ commentId: "k_foreign", canvasId: "c_theirs" })],
};

describe("list_comments", () => {
  it("returns threads with block labels and the full thread, and defaults to open", async () => {
    const { caller } = createCaller(data);
    const result = await listComments({ caller, emailId: "c_mine", documentId: undefined, status: "open", limit: 10 });
    expect(result.comments.map((comment) => comment.commentId)).toEqual(["k_open", "k_page2"]);
    expect(result.comments[0]).toMatchObject({
      block: { blockId: "button_1", label: 'Button "Shop now"', path: "Section › Button" },
      author: "Sam",
      thread: [{ author: "Sam", isFromAgent: false, text: "Comment k_open" }],
    });
    expect(result.comments[1]?.block.label).toBe("the whole email");
  });

  it("pages with a cursor and filters by closed status", async () => {
    const { caller } = createCaller(data);
    const first = await listComments({ caller, emailId: "c_mine", documentId: undefined, status: "all", limit: 2 });
    expect(first.totalMatches).toBe(3);
    expect(first.nextCursor).not.toBeNull();
    const second = await listComments({ caller, emailId: "c_mine", documentId: undefined, status: "all", limit: 2, offset: 2 });
    expect(second.comments.map((comment) => comment.commentId)).toEqual(["k_done"]);
    expect(second.nextCursor).toBeNull();
    const closed = await listComments({ caller, emailId: "c_mine", documentId: undefined, status: "resolved", limit: 10 });
    expect(closed.comments.map((comment) => comment.status)).toEqual(["resolved"]);
  });

  it("narrows to one draft when given documentId", async () => {
    loadOwnedDraft.mockResolvedValueOnce({ documentId: "d2", canvasId: "c_mine", name: "Quiet" });
    const { caller } = createCaller(data);
    const result = await listComments({ caller, emailId: undefined, documentId: "d2", status: "open", limit: 10 });
    expect(result.comments.map((comment) => comment.commentId)).toEqual(["k_page2"]);
  });

  it("treats someone else's email as not found and never reads its comments", async () => {
    const { caller } = createCaller(data);
    await expect(listComments({ caller, emailId: "c_theirs", documentId: undefined, status: "all", limit: 10 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(caller.convex.query).not.toHaveBeenCalledWith(expect.objectContaining({ name: "comments:listCommentsForCanvas" }), { canvasId: "c_theirs" });
  });

  it("refuses someone else's draft through the draft ownership check", async () => {
    loadOwnedDraft.mockRejectedValueOnce(Object.assign(new Error("No draft"), { code: "NOT_FOUND" }));
    const { caller } = createCaller(data);
    await expect(listComments({ caller, emailId: undefined, documentId: "foreign", status: "open", limit: 10 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("needs exactly one of emailId or documentId", async () => {
    const { caller } = createCaller(data);
    await expect(listComments({ caller, emailId: undefined, documentId: undefined, status: "open", limit: 10 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});

describe("reply_to_comment", () => {
  it("adds an agent entry under the caller's identity marked as Claude via MCP", async () => {
    const { caller, mutations } = createCaller(data);
    const result = await replyToComment({ caller, commentId: "k_open", text: "Done." });
    expect(mutations).toEqual([
      {
        name: "addThreadEntry",
        args: { commentId: "k_open", authorKind: "agent", authorSessionId: "user_1", authorName: "Claude (via MCP)", text: "Done." },
      },
    ]);
    expect(result.entryCount).toBe(2);
  });

  it("reads a comment on someone else's email as not found and writes nothing", async () => {
    const { caller, mutations } = createCaller(data);
    await expect(replyToComment({ caller, commentId: "k_foreign", text: "Hi" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mutations).toEqual([]);
  });

  it("explains a full thread", async () => {
    const { caller } = createCaller(data);
    vi.mocked(caller.convex.mutation).mockRejectedValueOnce(new Error("This thread is full — resolve it and start a new comment."));
    await expect(replyToComment({ caller, commentId: "k_open", text: "Hi" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("add_comment", () => {
  it("anchors to the block with its frozen context and the caller's session", async () => {
    loadOwnedDraft.mockResolvedValueOnce({ documentId: "d1", canvasId: "c_mine", name: "Bold", doc: {}, storedDoc: {} });
    const { caller, mutations } = createCaller(data);
    const result = await addComment({ caller, documentId: "d1", blockId: "button_1", text: "Make it bigger" });
    expect(mutations).toEqual([
      {
        name: "createComment",
        args: {
          documentId: "d1",
          sessionId: "user_1",
          authorName: "Claude (via MCP)",
          anchor: { blockId: "button_1", x: 0.5, y: 0.5 },
          context: { breadcrumb: "Section › Button", blockType: "Button", textSnippet: "Shop now" },
          text: "Make it bigger",
        },
      },
    ]);
    expect(result.commentId).toBe("comment_new");
  });

  it("rejects a block id the draft does not have, and a draft the caller does not own", async () => {
    loadOwnedDraft.mockResolvedValueOnce({ documentId: "d1", canvasId: "c_mine", name: "Bold", doc: {}, storedDoc: {} });
    const { caller, mutations } = createCaller(data);
    await expect(addComment({ caller, documentId: "d1", blockId: "nope", text: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    loadOwnedDraft.mockRejectedValueOnce(Object.assign(new Error("No draft"), { code: "NOT_FOUND" }));
    await expect(addComment({ caller, documentId: "foreign", blockId: undefined, text: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mutations).toEqual([]);
  });
});

describe("resolve_comment", () => {
  it("replies first, then calls the resolve mutation with the caller's session", async () => {
    const { caller, mutations } = createCaller(data);
    const result = await closeComment({ caller, commentId: "k_open", resolution: "resolved", reply: "Made it bigger.", });
    expect(mutations.map((mutation) => mutation.name)).toEqual(["addThreadEntry", "resolveComment"]);
    expect(mutations[1]?.args).toEqual({ commentId: "k_open", sessionId: "user_1" });
    expect(result).toMatchObject({ status: "resolved", wasAlreadyClosed: false, hasReply: true });
  });

  it("dismisses with the dismiss mutation", async () => {
    const { caller, mutations } = createCaller(data);
    await closeComment({ caller, commentId: "k_open", resolution: "dismissed", reply: undefined });
    expect(mutations.map((mutation) => mutation.name)).toEqual(["dismissComment"]);
  });

  it("does not reopen or re-close a closed thread", async () => {
    const { caller, mutations } = createCaller(data);
    const result = await closeComment({ caller, commentId: "k_done", resolution: "dismissed", reply: undefined });
    expect(mutations).toEqual([]);
    expect(result).toMatchObject({ status: "resolved", wasAlreadyClosed: true });
  });

  it("treats someone else's comment as not found without any write", async () => {
    const { caller, mutations } = createCaller(data);
    await expect(closeComment({ caller, commentId: "k_foreign", resolution: "resolved", reply: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mutations).toEqual([]);
  });

  it("closes nothing when the reply fails because the thread is full", async () => {
    const { caller, mutations } = createCaller(data);
    vi.mocked(caller.convex.mutation).mockRejectedValueOnce(new Error("This thread is full — resolve it"));
    await expect(closeComment({ caller, commentId: "k_open", resolution: "resolved", reply: "x" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mutations).toEqual([]);
  });
});
