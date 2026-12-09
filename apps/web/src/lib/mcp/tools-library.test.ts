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
  McpToolError: class McpToolError extends Error {},
  buildEditorUrl: ({ origin, documentId }: { origin: string; documentId: string }) => `${origin}/studio?doc=${documentId}`,
  loadOwnedDraft: vi.fn(),
  previewDraft: vi.fn(),
}));

const { deleteDraft, deleteEmail, duplicateDraft, listEmails, renameDraft, renameEmail } = await import("./tools-library");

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
