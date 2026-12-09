import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { McpToolError } from "./errors";
import {
  decodeCursor,
  encodeCursor,
  errorResult,
  pageRows,
  requireConfirmation,
  withIdempotency,
  type RuntimeValueCache,
} from "./tool-kit";

function createMapCache(): RuntimeValueCache & { size(): number } {
  const map = new Map<string, unknown>();
  return {
    async get(key) {
      const value = map.get(key);
      return value === undefined ? null : JSON.parse(JSON.stringify(value));
    },
    async set(key, value) {
      map.set(key, JSON.parse(JSON.stringify(value)));
    },
    async delete(key) {
      map.delete(key);
    },
    size: () => map.size,
  };
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.map((block) => block.text ?? "").join("\n");
}

describe("errorResult", () => {
  it("says the code, the message and what to do next, in text and in structuredContent", () => {
    const result = errorResult(new McpToolError("No draft with id x.", { code: "NOT_FOUND", next: "Call list_emails." }));
    expect(result.isError).toBe(true);
    expect(textOf(result as never)).toBe("Error NOT_FOUND: No draft with id x.\nNext: Call list_emails.");
    expect(result.structuredContent).toMatchObject({
      error: { code: "NOT_FOUND", message: "No draft with id x.", next: "Call list_emails." },
    });
  });

  it("turns an unknown failure into INTERNAL with a next step and hides its details", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = errorResult(new Error("secret stack detail"));
    spy.mockRestore();
    const text = textOf(result as never);
    expect(text).toContain("Error INTERNAL");
    expect(text).toContain("Next:");
    expect(text).not.toContain("secret stack detail");
  });
});

describe("requireConfirmation", () => {
  const caller = { userId: "user_a" };
  const describeIt = vi.fn(async () => ({ description: "Delete the thing." }));

  async function firstCall(cache: RuntimeValueCache, args: Record<string, unknown> = { id: "1", flag: true }) {
    const result = await requireConfirmation({
      caller,
      tool: "delete_thing",
      args,
      confirmationId: undefined,
      describe: describeIt,
      cache,
    });
    const structured = result?.structuredContent as { status: string; confirmationId: string };
    return { result, confirmationId: structured.confirmationId };
  }

  it("without an id returns confirmation_required (not an error) and does the work for nobody", async () => {
    const cache = createMapCache();
    const { result, confirmationId } = await firstCall(cache);
    expect(result?.isError).toBeUndefined();
    expect(result?.structuredContent).toMatchObject({ status: "confirmation_required", description: "Delete the thing." });
    expect(confirmationId).toMatch(/^cnf_/);
    expect(textOf(result as never)).toContain(confirmationId);
  });

  it("lets the same caller, tool and arguments through once, whatever the key order", async () => {
    const cache = createMapCache();
    const { confirmationId } = await firstCall(cache, { id: "1", flag: true });
    const outcome = await requireConfirmation({
      caller,
      tool: "delete_thing",
      args: { flag: true, id: "1", confirmationId },
      confirmationId,
      describe: describeIt,
      cache,
    });
    expect(outcome).toBeNull();
    await expect(
      requireConfirmation({ caller, tool: "delete_thing", args: { id: "1", flag: true }, confirmationId, describe: describeIt, cache }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });
  });

  it("refuses an id for different arguments, another tool or another caller, and keeps it usable", async () => {
    const cache = createMapCache();
    const { confirmationId } = await firstCall(cache);
    const attempt = (override: { args?: Record<string, unknown>; tool?: string; userId?: string }) =>
      requireConfirmation({
        caller: { userId: override.userId ?? "user_a" },
        tool: override.tool ?? "delete_thing",
        args: override.args ?? { id: "1", flag: true },
        confirmationId,
        describe: describeIt,
        cache,
      });
    await expect(attempt({ args: { id: "2", flag: true } })).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });
    await expect(attempt({ tool: "delete_other" })).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });
    await expect(attempt({ userId: "user_b" })).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });
    await expect(attempt({})).resolves.toBeNull();
  });

  it("refuses an id after 15 minutes and one that never existed", async () => {
    const cache = createMapCache();
    let nowMs = 1_000_000;
    const now = () => nowMs;
    const first = await requireConfirmation({
      caller,
      tool: "delete_thing",
      args: { id: "1" },
      confirmationId: undefined,
      describe: describeIt,
      cache,
      now,
    });
    const { confirmationId } = first?.structuredContent as { confirmationId: string };
    nowMs += 15 * 60_000 + 1;
    await expect(
      requireConfirmation({ caller, tool: "delete_thing", args: { id: "1" }, confirmationId, describe: describeIt, cache, now }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });
    await expect(
      requireConfirmation({ caller, tool: "delete_thing", args: { id: "1" }, confirmationId: "cnf_nope", describe: describeIt, cache, now }),
    ).rejects.toThrow(/not valid/);
  });
});

describe("withIdempotency", () => {
  const caller = { userId: "user_a" };

  function makeRun() {
    return vi.fn(async () => ({
      content: [
        { type: "text" as const, text: "Made 1 thing." },
        { type: "image" as const, data: "AAAA", mimeType: "image/png" },
      ],
      structuredContent: { summary: "Made 1 thing." },
    }));
  }

  it("runs once and replays the first result, without images, for the same key", async () => {
    const cache = createMapCache();
    const run = makeRun();
    const first = await withIdempotency({ caller, tool: "make", key: "k1", run, cache });
    const second = await withIdempotency({ caller, tool: "make", key: "k1", run, cache });
    expect(run).toHaveBeenCalledTimes(1);
    expect(first.content).toHaveLength(2);
    expect(second.content.some((block) => block.type === "image")).toBe(false);
    expect(textOf(second as never)).toContain("Replayed the earlier result for this idempotencyKey");
    expect((second.structuredContent as { summary: string }).summary).toContain("Replayed the earlier result for this idempotencyKey");
  });

  it("runs again for a different key, a different tool or a different caller", async () => {
    const cache = createMapCache();
    const run = makeRun();
    await withIdempotency({ caller, tool: "make", key: "k1", run, cache });
    await withIdempotency({ caller, tool: "make", key: "k2", run, cache });
    await withIdempotency({ caller, tool: "other", key: "k1", run, cache });
    await withIdempotency({ caller: { userId: "user_b" }, tool: "make", key: "k1", run, cache });
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("does not run twice when the same key arrives while the first call is still running", async () => {
    const cache = createMapCache();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = vi.fn(async () => {
      await gate;
      return { content: [{ type: "text" as const, text: "Done." }], structuredContent: { summary: "Done." } };
    });
    const a = withIdempotency({ caller, tool: "slow", key: "same", run, cache });
    const b = withIdempotency({ caller, tool: "slow", key: "same", run, cache });
    release();
    const [first, second] = await Promise.all([a, b]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(textOf(first as never)).toBe("Done.");
    expect(textOf(second as never)).toContain("Replayed the earlier result");
  });

  it("does not remember a failure, so the same key can be retried", async () => {
    const cache = createMapCache();
    const run = vi
      .fn()
      .mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: "Error UPSTREAM_FAILED: no" }] })
      .mockResolvedValueOnce({ content: [{ type: "text", text: "ok" }], structuredContent: { summary: "ok" } });
    await withIdempotency({ caller, tool: "retry", key: "k", run, cache });
    const second = await withIdempotency({ caller, tool: "retry", key: "k", run, cache });
    expect(run).toHaveBeenCalledTimes(2);
    expect(textOf(second as never)).toBe("ok");
  });

  it("does not store a result too large for the cache, and still returns it", async () => {
    const cache = createMapCache();
    const run = vi.fn(async () => ({ content: [{ type: "text" as const, text: "x".repeat(600_000) }] }));
    await withIdempotency({ caller, tool: "big", key: "k", run, cache });
    expect(cache.size()).toBe(0);
  });

  it("just runs when there is no key", async () => {
    const cache = createMapCache();
    const run = makeRun();
    await withIdempotency({ caller, tool: "make", key: undefined, run, cache });
    await withIdempotency({ caller, tool: "make", key: undefined, run, cache });
    expect(run).toHaveBeenCalledTimes(2);
    expect(cache.size()).toBe(0);
  });
});

describe("paging cursors", () => {
  const rows = ["a", "b", "c", "d", "e"];
  const filters = { search: "x" };

  it("walks every row exactly once across pages and ends with a null cursor", () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 10; guard += 1) {
      const offset = decodeCursor({ tool: "list_x", cursor, filters });
      const { page, nextCursor } = pageRows({ rows, offset, limit: 2, filters });
      seen.push(...page);
      if (nextCursor === null) {
        break;
      }
      cursor = nextCursor;
    }
    expect(seen).toEqual(rows);
  });

  it("refuses a tampered, foreign or mismatched cursor with INVALID_INPUT", () => {
    const valid = encodeCursor({ offset: 2, filters });
    const forged = `cur_${Buffer.from(JSON.stringify({ v: 1, offset: -4, filters }), "utf8").toString("base64url")}`;
    for (const bad of ["abc123", "cur_!!!notbase64", forged, `${valid}zz`, "d4f1e2a3b4c5d6e7f8a9b0c1"]) {
      expect(() => decodeCursor({ tool: "list_x", cursor: bad, filters })).toThrow(McpToolError);
    }
    expect(() => decodeCursor({ tool: "list_x", cursor: valid, filters: { search: "other" } })).toThrow(/different search/);
    expect(decodeCursor({ tool: "list_x", cursor: valid, filters })).toBe(2);
  });
});
