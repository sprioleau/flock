import { describe, expect, it, vi } from "vitest";
import type { McpCaller } from "./caller";

vi.mock("server-only", () => ({}));
vi.mock("@convex/_generated/api", () => {
  const ref = (name: string) => ({ name });
  return {
    api: {
      canvases: { listMyCanvases: ref("canvases:listMyCanvases"), renameCanvas: ref("canvases:renameCanvas"), deleteCanvas: ref("canvases:deleteCanvas") },
      documents: {
        listDocumentsByCanvas: ref("documents:listDocumentsByCanvas"),
        getDocumentByKey: ref("documents:getDocumentByKey"),
        renameDocument: ref("documents:renameDocument"),
        duplicateDocument: ref("documents:duplicateDocument"),
        deleteDocument: ref("documents:deleteDocument"),
      },
    },
  };
});
vi.mock("./tools", () => ({
  buildEditorUrl: ({ origin, documentId }: { origin: string; documentId: string }) => `${origin}/studio?doc=${documentId}`,
  loadOwnedDraft: vi.fn(),
  previewDraft: vi.fn(),
}));

const {
  deleteDraft,
  deleteEmail,
  duplicateDraft,
  listEmails,
  listEmailsOutputSchema,
  registerLibraryTools,
  renameDraft,
  renameEmail,
} = await import("./tools-library");

interface FakeData {
  canvases: Array<{ canvasId: string; title: string; updatedAtMs: number }>;
  drafts: Record<string, Array<{ _id: string; name: string; updatedAtMs: number }>>;
  documents: Record<string, { documentId: string; canvasId: string; name: string }>;
  deleteDocumentResult?: { isOk: true } | { isOk: false; reason: "not_found" | "last_draft" };
}

function createCaller(data: FakeData) {
  const mutations: Array<{ name: string; args: Record<string, unknown> }> = [];
  const convex = {
    query: vi.fn(async (ref: { name: string }, args: Record<string, string>) => {
      if (ref.name.endsWith("listMyCanvases")) return data.canvases;
      if (ref.name.endsWith("listDocumentsByCanvas")) return data.drafts[args.canvasId] ?? [];
      if (ref.name.endsWith("getDocumentByKey")) return data.documents[args.documentKey] ?? null;
      throw new Error(`unexpected query ${ref.name}`);
    }),
    mutation: vi.fn(async (ref: { name: string }, args: Record<string, unknown>) => {
      const name = ref.name.split(":").at(-1) ?? ref.name;
      mutations.push({ name, args });
      if (name === "renameCanvas" || name === "renameDocument") return true;
      if (name === "deleteDocument") return data.deleteDocumentResult ?? { isOk: true };
      if (name === "deleteCanvas") return { isOk: true, deletedDraftCount: 2, isComplete: true };
      if (name === "duplicateDocument") return "doc_copy";
      throw new Error(`unexpected mutation ${name}`);
    }),
  };
  return { caller: { convex } as unknown as McpCaller, mutations };
}

const mine: FakeData = {
  canvases: [
    { canvasId: "c_new", title: "Spring launch", updatedAtMs: 2000 },
    { canvasId: "c_old", title: "Winter sale", updatedAtMs: 1000 },
  ],
  drafts: {
    c_new: [
      { _id: "d1", name: "Bold", updatedAtMs: 2000 },
      { _id: "d2", name: "Quiet", updatedAtMs: 1500 },
    ],
    c_old: [{ _id: "d3", name: "Snowy", updatedAtMs: 1000 }],
  },
  documents: {
    d1: { documentId: "d1", canvasId: "c_new", name: "Bold" },
    d3: { documentId: "d3", canvasId: "c_old", name: "Snowy" },
    /* A draft on a canvas the caller does not own. */
    foreign: { documentId: "foreign", canvasId: "c_theirs", name: "Theirs" },
  },
};

describe("list_emails", () => {
  it("lists each email with its drafts and editor links, limited", async () => {
    const { caller } = createCaller(mine);
    const result = await listEmails({ caller, origin: "https://x.test", search: null, limit: 1 });
    expect(result.totalMatches).toBe(2);
    expect(result.emails).toHaveLength(1);
    expect(result.emails[0]).toMatchObject({ canvasId: "c_new", draftCount: 2 });
    expect(result.emails[0]?.drafts[0]?.editorUrl).toBe("https://x.test/studio?doc=d1");
  });

  it("finds an email by one of its draft names", async () => {
    const { caller } = createCaller(mine);
    const result = await listEmails({ caller, origin: "https://x.test", search: "snowy", limit: 20 });
    expect(result.emails.map((email) => email.canvasId)).toEqual(["c_old"]);
  });
});

describe("ownership", () => {
  it("refuses to rename, duplicate or delete another person's draft, and changes nothing", async () => {
    const { caller, mutations } = createCaller(mine);
    await expect(renameDraft({ caller, documentId: "foreign", name: "Mine now" })).rejects.toThrow("No draft with id foreign");
    await expect(
      duplicateDraft({ caller, origin: "https://x.test", documentId: "foreign", name: null }),
    ).rejects.toThrow("No draft with id foreign");
    await expect(deleteDraft({ caller, documentId: "foreign" })).rejects.toThrow("No draft with id foreign");
    expect(mutations).toEqual([]);
  });

  it("refuses to rename or delete an email the caller does not own", async () => {
    const { caller, mutations } = createCaller(mine);
    await expect(renameEmail({ caller, canvasId: "c_theirs", name: "Mine now" })).rejects.toThrow("No email with id");
    await expect(deleteEmail({ caller, canvasId: "c_theirs" })).rejects.toThrow("No email with id");
    expect(mutations).toEqual([]);
  });
});

describe("renaming", () => {
  it("trims the new name and reports the old one", async () => {
    const { caller, mutations } = createCaller(mine);
    const result = await renameEmail({ caller, canvasId: "c_new", name: "  Summer launch " });
    expect(result).toMatchObject({ name: "Summer launch", previousName: "Spring launch" });
    expect(mutations[0]).toMatchObject({ name: "renameCanvas", args: { title: "Summer launch" } });
  });

  it("rejects a blank name before calling Convex", async () => {
    const { caller, mutations } = createCaller(mine);
    await expect(renameDraft({ caller, documentId: "d1", name: "   " })).rejects.toThrow("cannot be blank");
    expect(mutations).toEqual([]);
  });
});

describe("deleting", () => {
  it("surfaces the last-draft refusal as a clear sentence pointing to delete_email", async () => {
    const { caller } = createCaller({ ...mine, deleteDocumentResult: { isOk: false, reason: "last_draft" } });
    await expect(deleteDraft({ caller, documentId: "d3" })).rejects.toThrow(/only draft.*delete_email/);
  });

  it("deletes an owned email and reports the drafts removed", async () => {
    const { caller, mutations } = createCaller(mine);
    const result = await deleteEmail({ caller, canvasId: "c_old" });
    expect(result).toMatchObject({ name: "Winter sale", deletedDraftCount: 2, isComplete: true });
    expect(mutations[0]).toMatchObject({ name: "deleteCanvas", args: { canvasId: "c_old" } });
  });
});

interface ToolResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
  structuredContent: Record<string, unknown>;
}

function registerTools(data: FakeData) {
  const handlers = new Map<string, (args: unknown, ctx: unknown) => Promise<ToolResult>>();
  const fake = createCaller(data);
  registerLibraryTools({
    server: { registerTool: (...args: unknown[]) => handlers.set(args[0] as string, args[2] as never) } as never,
    caller: { ...fake.caller, userId: "user_a" } as McpCaller,
    origin: "https://x.test",
  });
  const call = (name: string, args: Record<string, unknown>) => handlers.get(name)!(args, { mcpReq: { _meta: {}, notify: vi.fn() } });
  return { call, mutations: fake.mutations };
}

describe("delete_email confirmation", () => {
  it("previews first without deleting, then deletes exactly once with the id", async () => {
    const { call, mutations } = registerTools(mine);
    const preview = await call("delete_email", { canvasId: "c_new" });
    expect(preview.isError).toBeUndefined();
    expect(preview.structuredContent).toMatchObject({ status: "confirmation_required" });
    expect(preview.structuredContent.description).toContain("Spring launch");
    expect(preview.structuredContent.description).toContain("2 drafts");
    expect(mutations).toEqual([]);

    const confirmationId = preview.structuredContent.confirmationId as string;
    const done = await call("delete_email", { canvasId: "c_new", confirmationId });
    expect(done.isError).toBeUndefined();
    expect(mutations).toHaveLength(1);
    expect(mutations[0]).toMatchObject({ name: "deleteCanvas", args: { canvasId: "c_new" } });

    const reused = await call("delete_email", { canvasId: "c_new", confirmationId });
    expect(reused.isError).toBe(true);
    expect(reused.structuredContent).toMatchObject({ error: { code: "CONFIRMATION_EXPIRED" } });
    expect(mutations).toHaveLength(1);
  });

  it("refuses an id issued for a different email", async () => {
    const { call, mutations } = registerTools(mine);
    const preview = await call("delete_email", { canvasId: "c_new" });
    const confirmationId = preview.structuredContent.confirmationId as string;
    const result = await call("delete_email", { canvasId: "c_old", confirmationId });
    expect(result.structuredContent).toMatchObject({ error: { code: "CONFIRMATION_EXPIRED" } });
    expect(mutations).toEqual([]);
  });

  it("does not issue a confirmation for someone else's email", async () => {
    const { call } = registerTools(mine);
    const result = await call("delete_email", { canvasId: "c_theirs" });
    expect(result.structuredContent).toMatchObject({ error: { code: "NOT_FOUND" } });
  });
});

describe("delete_draft confirmation", () => {
  it("names the draft and its email in the preview, then deletes once confirmed", async () => {
    const { call, mutations } = registerTools(mine);
    const preview = await call("delete_draft", { documentId: "d1" });
    expect(preview.structuredContent.description).toContain("Bold");
    expect(preview.structuredContent.description).toContain("Spring launch");
    expect(mutations).toEqual([]);
    await call("delete_draft", { documentId: "d1", confirmationId: preview.structuredContent.confirmationId });
    expect(mutations).toEqual([{ name: "deleteDocument", args: { documentId: "d1" } }]);
  });

  it("refuses up front to ask for confirmation on an email's only draft", async () => {
    const { call } = registerTools(mine);
    const result = await call("delete_draft", { documentId: "d3" });
    expect(result.structuredContent).toMatchObject({ error: { code: "CONFLICT" } });
    expect(result.content[0]?.text).toContain("Next: Call delete_email");
  });
});

describe("list_emails paging", () => {
  it("pages through every email with the cursor and ends with null", async () => {
    const { call } = registerTools(mine);
    const first = await call("list_emails", { limit: 1 });
    expect(first.structuredContent.nextCursor).toEqual(expect.any(String));
    const second = await call("list_emails", { limit: 1, cursor: first.structuredContent.nextCursor });
    const names = [first, second].flatMap((page) => (page.structuredContent.emails as Array<{ name: string }>).map((email) => email.name));
    expect(names).toEqual(["Spring launch", "Winter sale"]);
    expect(second.structuredContent.nextCursor).toBeNull();
  });

  it("refuses a tampered cursor and a cursor from a different search", async () => {
    const { call } = registerTools(mine);
    const bad = await call("list_emails", { cursor: "cur_garbage" });
    expect(bad.structuredContent).toMatchObject({ error: { code: "INVALID_INPUT" } });
    const first = await call("list_emails", { limit: 1 });
    const mismatched = await call("list_emails", { limit: 1, search: "winter", cursor: first.structuredContent.nextCursor });
    expect(mismatched.structuredContent).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  it("returns structured content that satisfies its outputSchema", async () => {
    const { call } = registerTools(mine);
    const result = await call("list_emails", { limit: 2 });
    expect(listEmailsOutputSchema.safeParse(result.structuredContent).success).toBe(true);
  });
});

describe("duplicate_draft idempotency", () => {
  it("does not duplicate twice for the same idempotencyKey", async () => {
    const { previewDraft } = await import("./tools");
    vi.mocked(previewDraft).mockResolvedValue({
      documentId: "doc_copy",
      name: "Bold (copy)",
      editorUrl: "https://x.test/studio?doc=doc_copy",
      screenshot: { base64: "AAAA", mimeType: "image/png", isTruncated: false },
    } as never);
    const { call, mutations } = registerTools(mine);
    await call("duplicate_draft", { documentId: "d1", idempotencyKey: "once" });
    const replay = await call("duplicate_draft", { documentId: "d1", idempotencyKey: "once" });
    expect(mutations.filter((mutation) => mutation.name === "duplicateDocument")).toHaveLength(1);
    expect(replay.structuredContent.summary).toContain("Replayed the earlier result");
  });
});
