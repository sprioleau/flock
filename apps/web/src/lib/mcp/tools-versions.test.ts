import { describe, expect, it, vi } from "vitest";
import type { McpCaller } from "./caller";

vi.mock("server-only", () => ({}));
vi.mock("@convex/_generated/api", () => {
  const ref = (name: string) => ({ name });
  return {
    api: {
      canvases: { listMyCanvases: ref("canvases:listMyCanvases") },
      documents: {
        getDocumentByKey: ref("documents:getDocumentByKey"),
        getOperations: ref("documents:getOperations"),
        getDocumentAtVersion: ref("documents:getDocumentAtVersion"),
      },
      history: { undo: ref("history:undo"), rollbackToVersion: ref("history:rollbackToVersion") },
    },
  };
});
vi.mock("./tools", () => ({
  buildEditorUrl: ({ origin, documentId }: { origin: string; documentId: string }) => `${origin}/studio?doc=${documentId}`,
  previewDoc: vi.fn(async () => ({ base64: "AAAA", mimeType: "image/png", isTruncated: false })),
  previewDraft: vi.fn(async ({ documentId }: { documentId: string }) => ({
    documentId,
    name: "Bold",
    editorUrl: `https://x.test/studio?doc=${documentId}`,
    screenshot: { base64: "BBBB", mimeType: "image/png", isTruncated: false },
  })),
}));

const { registerVersionTools, listVersionsOutputSchema } = await import("./tools-versions");
const { createEmptyDocument } = await import("@flock/email-sdk");

const HEAD = 5;

/*
  Five versions: 1-2 by Claude over MCP, 3 by the editor, 4 by the person's
  account, 5 an undo of version 2.
*/
const ROWS = [
  { version: 1, op: { name: "updateText", blockId: "txt_aaaa" }, authorId: "user_a", author: "agent", caller: "mcp", kind: "edit", createdAtMs: 1_000 },
  { version: 2, op: { name: "addSection" }, authorId: "user_a", author: "agent", caller: "mcp", kind: "edit", createdAtMs: 2_000 },
  { version: 3, op: { name: "moveBlock", blockId: "sec_aaaa" }, authorId: "browser-1", author: "user", caller: "frontend", kind: "edit", createdAtMs: 3_000 },
  { version: 4, op: { name: "applyTheme" }, authorId: "user_a", author: "user", caller: "http", kind: "edit", createdAtMs: 4_000 },
  { version: 5, op: { name: "removeBlock", blockId: "sec_aaaa" }, authorId: "user_a", author: "user", caller: "frontend", kind: "undo", undoesVersion: 2, createdAtMs: 5_000 },
];

function setup({ undoResult, rollbackResult }: { undoResult?: unknown; rollbackResult?: unknown } = {}) {
  const mutations: Array<{ name: string; args: Record<string, unknown> }> = [];
  const convex = {
    query: vi.fn(async (ref: { name: string }, args: Record<string, unknown>) => {
      const name = ref.name.split(":")[1];
      if (name === "listMyCanvases") return [{ canvasId: "c_mine" }];
      if (name === "getDocumentByKey") {
        if (args.documentKey === "d_mine") return { documentId: "d_mine", canvasId: "c_mine", name: "Bold", headVersion: HEAD };
        if (args.documentKey === "d_theirs") return { documentId: "d_theirs", canvasId: "c_theirs", name: "Theirs", headVersion: HEAD };
        return null;
      }
      if (name === "getOperations") {
        const since = args.sinceVersion as number;
        const limit = args.limit as number;
        return { operations: ROWS.filter((row) => row.version > since).slice(0, limit), isDone: true, nextSinceVersion: 0 };
      }
      if (name === "getDocumentAtVersion") return { doc: createEmptyDocument(), version: args.version, headVersion: HEAD };
      throw new Error(`unexpected query ${name}`);
    }),
    mutation: vi.fn(async (ref: { name: string }, args: Record<string, unknown>) => {
      const name = ref.name.split(":")[1] ?? ref.name;
      mutations.push({ name, args });
      if (name === "undo") return undoResult ?? { isOk: true, undoneVersion: 2, newVersion: 6, headVersion: 6 };
      if (name === "rollbackToVersion") return rollbackResult ?? { isOk: true, restoredVersion: 1, appliedVersions: [6, 7, 8, 9], headVersion: 9 };
      throw new Error(`unexpected mutation ${name}`);
    }),
  };
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const handlers = new Map<string, (args: unknown, ctx: unknown) => Promise<{ isError?: boolean; content: Array<{ type: string }>; structuredContent: any }>>();
  registerVersionTools({
    server: { registerTool: (...args: unknown[]) => handlers.set(args[0] as string, args[2] as never) } as never,
    caller: { convex, userId: "user_a", sessionId: "user_a" } as unknown as McpCaller,
    origin: "https://x.test",
  });
  const call = (name: string, args: Record<string, unknown>) => handlers.get(name)!(args, { mcpReq: { _meta: {}, notify: vi.fn() } });
  return { call, mutations };
}

describe("ownership", () => {
  it("reads another person's draft as not found for every tool and writes nothing", async () => {
    const { call, mutations } = setup();
    for (const [tool, args] of [
      ["list_versions", { documentId: "d_theirs" }],
      ["preview_version", { documentId: "d_theirs", version: 1 }],
      ["undo_edit", { documentId: "d_theirs" }],
      ["restore_version", { documentId: "d_theirs", version: 1 }],
    ] as const) {
      const result = await call(tool, args);
      expect(result.isError, tool).toBe(true);
      expect(result.structuredContent.error.code, tool).toBe("NOT_FOUND");
    }
    expect(mutations).toEqual([]);
  });
});

describe("list_versions", () => {
  it("lists newest first with author labels and a description of each change", async () => {
    const { call } = setup();
    const result = await call("list_versions", { documentId: "d_mine" });
    expect(listVersionsOutputSchema.safeParse(result.structuredContent).success).toBe(true);
    const versions = result.structuredContent.versions as Array<{ version: number; author: string; authorLabel: string; description: string; time: string | null }>;
    expect(versions.map((entry) => entry.version)).toEqual([5, 4, 3, 2, 1, 0]);
    expect(versions[4]).toMatchObject({ author: "claude_mcp", authorLabel: "Claude via MCP", description: "Edited text on a text block" });
    expect(versions[3]).toMatchObject({ author: "claude_mcp", description: "Added a section" });
    expect(versions[2]).toMatchObject({ author: "editor" });
    expect(versions[1]).toMatchObject({ author: "you", description: "Applied a theme" });
    expect(versions[0]?.description).toContain("Undid version 2 (added a section)");
    expect(versions[5]).toMatchObject({ version: 0, time: null, description: "Draft created" });
    expect(versions[4]?.time).toBe(new Date(1_000).toISOString());
  });

  it("pages with the cursor, in order, and ends with null", async () => {
    const { call } = setup();
    const first = await call("list_versions", { documentId: "d_mine", limit: 4 });
    expect(first.structuredContent.versions.map((entry: { version: number }) => entry.version)).toEqual([5, 4, 3, 2]);
    expect(first.structuredContent.nextCursor).toEqual(expect.any(String));
    const second = await call("list_versions", { documentId: "d_mine", limit: 4, cursor: first.structuredContent.nextCursor });
    expect(second.structuredContent.versions.map((entry: { version: number }) => entry.version)).toEqual([1, 0]);
    expect(second.structuredContent.nextCursor).toBeNull();
    const bad = await call("list_versions", { documentId: "d_mine", cursor: "cur_garbage" });
    expect(bad.structuredContent.error.code).toBe("INVALID_INPUT");
  });
});

describe("preview_version", () => {
  it("returns an image of the old version and changes nothing", async () => {
    const { call, mutations } = setup();
    const result = await call("preview_version", { documentId: "d_mine", version: 1 });
    expect(result.isError).toBeUndefined();
    expect(result.content.some((block) => block.type === "image")).toBe(true);
    expect(result.structuredContent).toMatchObject({ version: 1, headVersion: HEAD });
    expect(mutations).toEqual([]);
  });

  it("refuses a version the draft does not have", async () => {
    const { call } = setup();
    const result = await call("preview_version", { documentId: "d_mine", version: 99 });
    expect(result.structuredContent.error.code).toBe("INVALID_INPUT");
  });
});

describe("undo_edit", () => {
  it("undoes as the caller and returns a fresh screenshot", async () => {
    const { call, mutations } = setup();
    const result = await call("undo_edit", { documentId: "d_mine" });
    expect(mutations).toEqual([{ name: "undo", args: { documentId: "d_mine", authorId: "user_a" } }]);
    expect(result.content.some((block) => block.type === "image")).toBe(true);
    expect(result.structuredContent).toMatchObject({ undoneVersion: 2, undoneDescription: "Added a section", headVersion: 6 });
  });

  it("explains when there is nothing of Claude's left to undo", async () => {
    const { call } = setup({ undoResult: { isOk: false, reason: "nothing_to_undo" } });
    const result = await call("undo_edit", { documentId: "d_mine" });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error.next).toContain("restore_version");
  });
});

describe("restore_version", () => {
  it("previews first with the version and its time, then calls rollbackToVersion exactly once", async () => {
    const { call, mutations } = setup();
    const preview = await call("restore_version", { documentId: "d_mine", version: 1 });
    expect(preview.structuredContent.status).toBe("confirmation_required");
    expect(preview.structuredContent.description).toContain("version 1");
    expect(preview.structuredContent.description).toContain(new Date(1_000).toISOString());
    expect(mutations).toEqual([]);

    const confirmationId = preview.structuredContent.confirmationId as string;
    const done = await call("restore_version", { documentId: "d_mine", version: 1, confirmationId });
    expect(done.isError).toBeUndefined();
    expect(mutations).toEqual([{ name: "rollbackToVersion", args: { documentId: "d_mine", version: 1, authorId: "user_a" } }]);
    expect(done.content.some((block) => block.type === "image")).toBe(true);

    const reused = await call("restore_version", { documentId: "d_mine", version: 1, confirmationId });
    expect(reused.structuredContent.error.code).toBe("CONFIRMATION_EXPIRED");
    expect(mutations).toHaveLength(1);
  });

  it("refuses a confirmation issued for a different version", async () => {
    const { call, mutations } = setup();
    const preview = await call("restore_version", { documentId: "d_mine", version: 1 });
    const result = await call("restore_version", { documentId: "d_mine", version: 2, confirmationId: preview.structuredContent.confirmationId });
    expect(result.structuredContent.error.code).toBe("CONFIRMATION_EXPIRED");
    expect(mutations).toEqual([]);
  });
});
