import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { filterAssets, registerStudioTools } from "./tools-studio";

function row(id: string, fields: Record<string, unknown> = {}) {
  return { _id: id, kind: "uploaded", name: id, url: `https://x/${id}`, createdAtMs: 1, ...fields } as never;
}

describe("filterAssets", () => {
  const rows = [
    row("a", { kind: "uploaded", name: "Beach photo" }),
    row("b", { kind: "generated", prompt: "sunny beach at dawn" }),
    row("c", { kind: "logo", alt: "Acme mark" }),
  ];
  it("searches name, alt and prompt and honors kind and limit", () => {
    expect(filterAssets(rows, { kind: null, search: "beach", limit: 10 }).map((r) => r._id)).toEqual(["a", "b"]);
    expect(filterAssets(rows, { kind: null, search: "acme", limit: 10 }).map((r) => r._id)).toEqual(["c"]);
    expect(filterAssets(rows, { kind: "generated", search: null, limit: 10 }).map((r) => r._id)).toEqual(["b"]);
    expect(filterAssets(rows, { kind: null, search: null, limit: 1 })).toHaveLength(1);
  });
});

interface ToolResult {
  isError?: boolean;
  structuredContent: { summary: string; isDeleted: boolean };
}

function setup(remove: unknown) {
  const tools = new Map<string, (args: unknown, ctx: unknown) => Promise<ToolResult>>();
  const mutation = vi.fn(async (_ref: unknown, args: { name?: string }) => (args.name === undefined ? remove : null));
  const query = vi.fn(async () => [row("mine")]);
  registerStudioTools({
    server: { registerTool: (...args: unknown[]) => tools.set(args[0] as string, args[2] as never) } as never,
    caller: { convex: { query, mutation }, sessionId: "s" } as never,
    origin: "http://x",
  });
  return { tools, mutation };
}

describe("delete_image", () => {
  it("does nothing without confirm", async () => {
    const { tools, mutation } = setup({ isOk: true });
    const result = await tools.get("delete_image")!({ imageId: "mine", confirm: false }, {});
    expect(result.isError).toBe(true);
    expect(mutation).not.toHaveBeenCalled();
  });
  it("treats an id outside the caller's library as not found", async () => {
    const { tools, mutation } = setup({ isOk: true });
    const result = await tools.get("delete_image")!({ imageId: "theirs", confirm: true }, {});
    expect(result.isError).toBe(true);
    expect(mutation).not.toHaveBeenCalled();
  });
  it("reports the drafts that block a delete", async () => {
    const { tools } = setup({ isOk: false, reason: "in_use", draftNames: ["Spring sale"], otherDraftCount: 1 });
    const result = await tools.get("delete_image")!({ imageId: "mine", confirm: true }, {});
    expect(result.structuredContent.isDeleted).toBe(false);
    expect(result.structuredContent.summary).toContain("Spring sale");
  });
});

describe("rename_image", () => {
  it("refuses someone else's image", async () => {
    const { tools, mutation } = setup(null);
    const result = await tools.get("rename_image")!({ imageId: "theirs", name: "x" }, {});
    expect(result.isError).toBe(true);
    expect(mutation).not.toHaveBeenCalled();
  });
});
